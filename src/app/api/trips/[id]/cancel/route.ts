import { NextResponse } from "next/server";
import type { PaymentGatewayLegStatus, PaymentOverallStatus, PaymentWalletLegStatus, Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { appendPaymentTimeline } from "@/lib/repositories/ledger.repo";
import { mapTripToDto, tripInclude } from "@/lib/repositories/booking.repo";
import {
  countRidePassengers,
  decrementRidePassengerCount,
} from "@/lib/ridePassengerCount";
import { getTripPassengerCount } from "@/lib/rideCapacity";
import { evaluateTripCancellation } from "@/lib/passengerCancellationPolicy";
import { wasMoneyTaken } from "@/lib/requestPaymentState";
import {
  getStandaloneTripCancellationMode,
  isStandaloneTripForCancellation,
  runStandaloneTripCancellation,
} from "@/lib/standaloneTripCancellation";
import { cancelStandaloneTripPayments } from "@/lib/services/standaloneTripExpiry";
import {
  releasePromoCodeUsageForTrip,
  releasePromoForRequest,
} from "@/lib/promoCode";
import { releaseReservation } from "@/lib/wallet/wallet";
import {
  cancelRequestDay,
  RequestGroupCancellationError,
} from "@/lib/requestGroupCancellation";
import { logMultiDayEvent } from "@/lib/logging/multiday";
import { reconcileRequestSummary } from "@/lib/payments/requestReconciliation";

const REQUEST_NOT_CANCELLABLE = "REQUEST_NOT_CANCELLABLE";
const ACTIVE_PAYMENT_STATUSES: PaymentOverallStatus[] = [
  "created",
  "wallet_reserved",
  "kashier_pending",
];

async function getParentCancellationConflict(requestId: string) {
  const request = await prisma.request.findUnique({
    where: { id: requestId },
    select: { status: true, paymentStatus: true },
  });
  if (request?.status === "waiting_list" || request?.status === "rejected") {
    return NextResponse.json(
      {
        errorCode: REQUEST_NOT_CANCELLABLE,
        error:
          "Trips in waiting or rejected requests cannot be cancelled individually.",
      },
      { status: 409 },
    );
  }
  if (!wasMoneyTaken(request?.paymentStatus)) {
    return NextResponse.json(
      {
        errorCode: "TRIP_NOT_PAID",
        error: "This trip has not been paid for, so it cannot be cancelled.",
      },
      { status: 409 },
    );
  }
  return null;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!isValidEntityId(id)) {
      return NextResponse.json({ error: "Trip not found" }, { status: 404 });
    }

    const trip = await prisma.trip.findFirst({
      where: { id, userId: session.userId },
    });

    if (!trip) {
      return NextResponse.json({ error: "Trip not found" }, { status: 404 });
    }

    if (trip.status === "no_show") {
      return NextResponse.json(
        {
          errorCode: "TRIP_NO_SHOW",
          error: "Trips marked as not present cannot be cancelled.",
        },
        { status: 409 },
      );
    }

    const priceEgp = fromMinor(trip.priceMinor);

    if (isStandaloneTripForCancellation(trip)) {
      const mode = getStandaloneTripCancellationMode({
        id: trip.id,
        status: trip.status,
        paymentStatus: trip.paymentStatus,
      });
      if (mode.kind === "blocked") {
        return NextResponse.json(
          { errorCode: mode.errorCode, error: mode.error },
          { status: mode.httpStatus },
        );
      }

      const policyEvaluation = await evaluateTripCancellation(
        trip.date,
        priceEgp,
      );
      const evaluation =
        mode.kind === "unpaid"
          ? {
              ...policyEvaluation,
              allowed: true,
              refundPercent: 0,
              penaltyPercent: 0,
              refundAmount: 0,
              retainedAmount: 0,
            }
          : policyEvaluation;

      return NextResponse.json({
        success: true,
        tripId: trip.id,
        tripNumber: trip.tripNumber,
        date: trip.date,
        priceEgp,
        status: trip.status,
        evaluation,
      });
    }

    if (trip.requestId) {
      const parentConflict = await getParentCancellationConflict(trip.requestId);
      if (parentConflict) return parentConflict;
    }

    const evaluation = await evaluateTripCancellation(trip.date, priceEgp);

    return NextResponse.json({
      success: true,
      tripId: trip.id,
      tripNumber: trip.tripNumber,
      date: trip.date,
      priceEgp,
      status: trip.status,
      evaluation,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Internal server error",
      },
      { status: 500 },
    );
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!isValidEntityId(id)) {
      return NextResponse.json({ error: "Trip not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const reason = body.reason || "Passenger requested cancellation";

    const trip = await prisma.trip.findFirst({
      where: { id, userId: session.userId },
      include: tripInclude,
    });

    if (!trip) {
      return NextResponse.json({ error: "Trip not found" }, { status: 404 });
    }

    const tripPriceEgp = fromMinor(trip.priceMinor);

    if (body.action === "request_no_show_review") {
      if (trip.status !== "no_show") {
        return NextResponse.json(
          {
            errorCode: "TRIP_NOT_NO_SHOW",
            error: "Review requests are only available for no-show trips.",
          },
          { status: 409 },
        );
      }
      if (trip.paymentStatus !== "paid") {
        return NextResponse.json(
          {
            errorCode: "TRIP_NOT_PAID",
            error: "Only paid trips can be submitted for review.",
          },
          { status: 409 },
        );
      }

      const existingRequest = await prisma.refundRequest.findFirst({
        where: { tripId: trip.id, passengerId: session.userId },
        orderBy: { requestedAt: "desc" },
      });
      if (existingRequest) {
        return NextResponse.json({
          success: true,
          alreadyRequested: true,
          requestStatus: existingRequest.status,
        });
      }

      const requestTime = new Date();
      if (!Number.isFinite(tripPriceEgp) || tripPriceEgp < 0) {
        return NextResponse.json(
          {
            errorCode: "INVALID_TRIP_AMOUNT",
            error: "The trip amount is unavailable for review.",
          },
          { status: 409 },
        );
      }

      let createdReviewRequest = false;
      await withTx(async (tx) => {
        const claimed = await tx.trip.updateMany({
          where: {
            id: trip.id,
            userId: session.userId,
            status: "no_show",
            paymentStatus: "paid",
            noShowReviewRequestedAt: null,
          },
          data: { noShowReviewRequestedAt: requestTime },
        });
        if (claimed.count !== 1) return;
        await tx.refundRequest.create({
          data: {
            id: newEntityId(),
            tripId: trip.id,
            passengerId: session.userId,
            requestedAt: requestTime,
            refundMinor: toMinor(tripPriceEgp),
            retainedMinor: BigInt(0),
            tier: "no_show_review",
            status: "pending",
          },
        });
        createdReviewRequest = true;
      });

      const submittedRequest = await prisma.refundRequest.findFirst({
        where: { tripId: trip.id, passengerId: session.userId },
        orderBy: { requestedAt: "desc" },
      });
      if (!submittedRequest) {
        return NextResponse.json(
          {
            errorCode: "REVIEW_ALREADY_REQUESTED",
            error: "A review request has already been submitted for this trip.",
          },
          { status: 409 },
        );
      }
      return NextResponse.json({
        success: true,
        alreadyRequested: !createdReviewRequest,
        requestStatus: submittedRequest.status,
      });
    }

    if (trip.status === "no_show") {
      return NextResponse.json(
        {
          errorCode: "TRIP_NO_SHOW",
          error: "Trips marked as not present cannot be cancelled.",
        },
        { status: 409 },
      );
    }

    if (trip.requestId) {
      const parent = await prisma.request.findUnique({
        where: { id: trip.requestId },
        select: { paymentStatus: true },
      });
      if (parent?.paymentStatus === "pending") {
        try {
          const result = await cancelRequestDay({
            requestId: trip.requestId,
            tripId: trip.id,
            userId: session.userId,
            reason,
          });
          logMultiDayEvent({
            event: "day_cancelled",
            requestId: trip.requestId,
            userId: session.userId,
            counts: {
              cancelledTrips: 1,
              remainingTrips: result.remainingTrips.length,
            },
          });
          return NextResponse.json({ success: true, ...result });
        } catch (error) {
          if (error instanceof RequestGroupCancellationError) {
            logMultiDayEvent({
              event: "cancel_blocked",
              requestId: trip.requestId,
              userId: session.userId,
              counts: { trips: 1 },
              reason: error.code,
            });
            return NextResponse.json(
              { errorCode: error.code, error: error.message },
              { status: error.code === "REQUEST_NOT_FOUND" ? 404 : 409 },
            );
          }
          throw error;
        }
      }
    }

    let evaluation: Awaited<ReturnType<typeof evaluateTripCancellation>>;
    let refundAmount: number;
    let retainedAmount: number;
    let refundStatus: "pending" | "none";
    const cancelledAt = new Date();
    const standaloneCancellation = isStandaloneTripForCancellation(trip);
    let finalCancellation: Record<string, unknown>;

    if (standaloneCancellation) {
      const standaloneTrip = {
        id: trip.id,
        status: trip.status,
        paymentStatus: trip.paymentStatus,
      };
      const mode = getStandaloneTripCancellationMode(standaloneTrip);
      if (mode.kind === "blocked") {
        return NextResponse.json(
          { errorCode: mode.errorCode, error: mode.error },
          { status: mode.httpStatus },
        );
      }

      const policyEvaluation = await evaluateTripCancellation(
        trip.date,
        tripPriceEgp,
      );
      if (mode.kind === "paid" && !policyEvaluation.allowed) {
        return NextResponse.json(
          {
            error:
              policyEvaluation.message ||
              "Cancellation is not allowed for this trip at the current time",
            evaluation: policyEvaluation,
          },
          { status: 400 },
        );
      }
      evaluation =
        mode.kind === "unpaid"
          ? {
              ...policyEvaluation,
              allowed: true,
              refundPercent: 0,
              penaltyPercent: 0,
              refundAmount: 0,
              retainedAmount: 0,
            }
          : policyEvaluation;
      refundAmount = evaluation.refundAmount;
      retainedAmount = evaluation.retainedAmount;
      refundStatus = refundAmount > 0 ? "pending" : "none";
      const cancellation = {
        cancelledAt: cancelledAt.toISOString(),
        tierLabel: evaluation.tierLabel,
        refundPercent: evaluation.refundPercent,
        penaltyPercent: evaluation.penaltyPercent,
        refundAmount,
        retainedAmount,
        refundStatus,
        reason,
      };
      finalCancellation = cancellation;

      const cancellationResult = await runStandaloneTripCancellation({
        trip: standaloneTrip,
        reason,
        evaluation,
        store: {
          async cancelUnpaidTrip(expectedTrip) {
            return withTx(async (tx) => {
              const updated = await tx.trip.updateMany({
                where: {
                  id: trip.id,
                  userId: session.userId,
                  requestId: null,
                  status: expectedTrip.status,
                  paymentStatus: expectedTrip.paymentStatus,
                },
                data: {
                  status: "cancelled",
                  cancelledBy: "passenger",
                  cancelReason: reason,
                  cancellation: cancellation as Prisma.InputJsonValue,
                },
              });
              if (updated.count !== 1) return null;

              const activePayments = await tx.payment.findMany({
                where: {
                  bookingId: trip.id,
                  overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
                },
                select: {
                  id: true,
                  walletStatus: true,
                  walletReservationTxId: true,
                  gatewayStatus: true,
                },
              });
              for (const payment of activePayments) {
                let walletStatus: PaymentWalletLegStatus = payment.walletStatus;
                if (walletStatus === "reserved") {
                  const reservationId = payment.walletReservationTxId
                    ? payment.walletReservationTxId
                    : (
                        await tx.walletTransaction.findFirst({
                          where: {
                            paymentId: payment.id,
                            type: "payment_reserved",
                            status: "pending",
                          },
                          select: { id: true },
                        })
                      )?.id ?? null;
                  if (reservationId) {
                    await releaseReservation(reservationId, {
                      description: `Released — trip ${trip.id} cancelled before payment.`,
                      paymentId: payment.id,
                      bookingId: trip.id,
                      tx,
                    });
                    walletStatus = "released";
                  } else {
                    walletStatus = "none";
                  }
                }
                const cancelledPay = await tx.payment.updateMany({
                  where: {
                    id: payment.id,
                    overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
                  },
                  data: {
                    overallStatus: "cancelled",
                    walletStatus,
                    ...(payment.gatewayStatus === "pending"
                      ? { gatewayStatus: "cancelled" as PaymentGatewayLegStatus }
                      : {}),
                  },
                });
                if (cancelledPay.count === 1) {
                  await appendPaymentTimeline(tx, payment.id, {
                    event: "trip_cancelled",
                    detail:
                      "Standalone trip cancelled before payment completed.",
                    actor: "system",
                  });
                }
              }
              await releasePromoCodeUsageForTrip(trip.id, tx);
              return tx.trip.findUnique({ where: { id: trip.id } });
            });
          },
          async cancelPaidTrip(expectedTrip, _reason, paidEvaluation) {
            return withTx(async (tx) => {
              const updated = await tx.trip.updateMany({
                where: {
                  id: trip.id,
                  userId: session.userId,
                  requestId: null,
                  status: expectedTrip.status,
                  paymentStatus: "paid",
                },
                data: {
                  status: "cancelled",
                  cancelledBy: "passenger",
                  cancelReason: reason,
                  cancellation: cancellation as Prisma.InputJsonValue,
                },
              });
              if (updated.count !== 1) return null;
              if (paidEvaluation.refundAmount > 0) {
                await tx.refundRequest.create({
                  data: {
                    id: newEntityId(),
                    tripId: trip.id,
                    passengerId: session.userId,
                    requestedAt: cancelledAt,
                    refundMinor: toMinor(paidEvaluation.refundAmount),
                    retainedMinor: toMinor(paidEvaluation.retainedAmount),
                    tier: paidEvaluation.tierLabel,
                    status: "pending",
                  },
                });
              }
              return tx.trip.findUnique({ where: { id: trip.id } });
            });
          },
        },
        async cancelPayments(tripId) {
          await cancelStandaloneTripPayments(tripId);
        },
      });
      if (!cancellationResult.ok) {
        return NextResponse.json(
          {
            errorCode: cancellationResult.errorCode,
            error: cancellationResult.error,
          },
          { status: cancellationResult.httpStatus },
        );
      }
    } else {
      if (trip.requestId) {
        const parentConflict = await getParentCancellationConflict(
          trip.requestId,
        );
        if (parentConflict) return parentConflict;
      }

      if (trip.status === "cancelled") {
        return NextResponse.json(
          { error: "This trip is already cancelled" },
          { status: 400 },
        );
      }

      if (trip.status === "completed") {
        return NextResponse.json(
          { error: "Completed trips cannot be cancelled" },
          { status: 400 },
        );
      }

      evaluation = await evaluateTripCancellation(trip.date, tripPriceEgp);
      if (!evaluation.allowed) {
        return NextResponse.json(
          {
            error:
              evaluation.message ||
              "Cancellation is not allowed for this trip at the current time",
            evaluation,
          },
          { status: 400 },
        );
      }

      refundAmount = evaluation.refundAmount;
      retainedAmount = evaluation.retainedAmount;
      refundStatus = refundAmount > 0 ? "pending" : "none";
      finalCancellation = {
        cancelledAt: cancelledAt.toISOString(),
        tierLabel: evaluation.tierLabel,
        refundPercent: evaluation.refundPercent,
        penaltyPercent: evaluation.penaltyPercent,
        refundAmount,
        retainedAmount,
        refundStatus,
        reason,
      };

      await withTx(async (tx) => {
        await tx.trip.update({
          where: { id: trip.id },
          data: {
            status: "cancelled",
            cancelledBy: "passenger",
            cancelReason: reason,
            cancellation: finalCancellation as Prisma.InputJsonValue,
          },
        });
        if (refundAmount > 0) {
          await tx.refundRequest.create({
            data: {
              id: newEntityId(),
              tripId: trip.id,
              passengerId: session.userId,
              requestedAt: cancelledAt,
              refundMinor: toMinor(refundAmount),
              retainedMinor: toMinor(retainedAmount),
              tier: evaluation.tierLabel,
              status: "pending",
            },
          });
        }
        if (trip.requestId) {
          await releasePromoForRequest(trip.requestId, { tx });
        }
      });
    }

    // Unassign from Ride if matched.
    if (trip.rideId) {
      await withTx(async (tx) => {
        const ride = await tx.ride.findUnique({
          where: { id: trip.rideId! },
          include: { passengers: true },
        });
        if (!ride) return;
        const currentCount =
          typeof ride.passengersCount === "number"
            ? ride.passengersCount
            : countRidePassengers(
                ride.passengers.map((p) => p.numberOfPassengers),
              );
        const nextCount = decrementRidePassengerCount(
          currentCount,
          getTripPassengerCount(
            trip.vehicleType,
            trip.numberOfPassengers,
            trip.extraPassengers,
          ),
        );
        await tx.ridePassenger.deleteMany({
          where: {
            rideId: ride.id,
            tripId: trip.id,
            userId: session.userId,
          },
        });
        await tx.ride.update({
          where: { id: ride.id },
          data: { passengersCount: nextCount },
        });
      });
    }

    if (trip.requestId) {
      await reconcileRequestSummary(trip.requestId);
    }

    try {
      await prisma.auditLog.create({
        data: {
          id: newEntityId(),
          tripId: trip.id,
          userId: session.userId,
          status: "cancelled",
          action: "trip_cancelled",
          description: reason,
          actorType: "user",
          actorId: session.userId,
          metadata: {
            tripNumber: trip.tripNumber,
            date: trip.date,
            refundPercent: evaluation.refundPercent,
            penaltyPercent: evaluation.penaltyPercent,
            refundAmount,
            retainedAmount,
            refundStatus,
            tierLabel: evaluation.tierLabel,
            reason,
          },
        },
      });
    } catch {}

    const freshTrip = await prisma.trip.findUnique({
      where: { id: trip.id },
      include: tripInclude,
    });

    return NextResponse.json({
      success: true,
      message:
        refundAmount > 0
          ? `Trip cancelled. Your refund of ${refundAmount} EGP (${evaluation.refundPercent}%) has been submitted for admin approval.`
          : `Trip cancelled.`,
      cancellation: finalCancellation,
      trip: freshTrip ? mapTripToDto(freshTrip) : null,
    });
  } catch (error: unknown) {
    console.error("Error processing trip cancellation:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to cancel trip",
      },
      { status: 500 },
    );
  }
}
