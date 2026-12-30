import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { toMinor } from "@/lib/db/money";
import { mergeJsonRecord } from "@/lib/repositories/booking.repo";
import { releasePromoCodeUsageForTrip } from "@/lib/promoCode";
import { privateRideOfferExpiresAt } from "@/lib/privateRideOffer";
import { expirePrivateRideOffer } from "@/lib/services/privateRideOfferExpiry";

const PRIVATE_RIDE_OFFER_CONFLICT = "PRIVATE_RIDE_OFFER_CONFLICT";
const PRIVATE_RIDE_RESPONSE_EXPIRED = "PRIVATE_RIDE_RESPONSE_EXPIRED";

type PrivateRideOfferJson = {
  vehicleType: "private_car" | "taxi_private";
  priceEgp: number;
  offeredBy?: string | null;
  offeredAt: Date | string;
  expiresAt?: Date | string | null;
  [key: string]: unknown;
};

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (session.role === "admin") {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid trip id." }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const action =
    body && typeof body === "object" && "action" in body
      ? (body as { action?: unknown }).action
      : undefined;
  if (action !== "accept" && action !== "cancel") {
    return NextResponse.json(
      { error: "action must be accept or cancel." },
      { status: 400 },
    );
  }

  const userId = session.userId;
  const receivedAt = new Date();
  if (await expirePrivateRideOffer(id, receivedAt, userId)) {
    return NextResponse.json(
      {
        errorCode: PRIVATE_RIDE_RESPONSE_EXPIRED,
        error: "This offer expired and the trip was automatically cancelled.",
      },
      { status: 409 },
    );
  }

  let result: { status: string; requestId: string | null } | null = null;

  try {
    await withTx(async (tx) => {
      const trip = await tx.trip.findFirst({
        where: {
          id,
          userId,
          status: "private_ride_offered",
        },
        select: {
          id: true,
          userId: true,
          requestId: true,
          date: true,
          priceMinor: true,
          status: true,
          privateRideOffer: true,
        },
      });

      const offer =
        trip?.privateRideOffer &&
        typeof trip.privateRideOffer === "object" &&
        !Array.isArray(trip.privateRideOffer)
          ? (trip.privateRideOffer as PrivateRideOfferJson)
          : null;

      if (!trip || !offer) {
        throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
      }

      const now = new Date();
      const expiresAt = offer.expiresAt
        ? new Date(offer.expiresAt)
        : privateRideOfferExpiresAt(offer.offeredAt);
      if (now >= expiresAt) {
        throw new Error(PRIVATE_RIDE_RESPONSE_EXPIRED);
      }

      const requestId = trip.requestId ?? null;
      const parentRequest = requestId
        ? await tx.request.findFirst({
            where: {
              id: requestId,
              userId,
              status: "waiting_list",
              paymentStatus: { in: ["pending", "failed"] },
            },
            select: {
              id: true,
              status: true,
              paymentStatus: true,
              regionCode: true,
              cityCode: true,
              currencyCode: true,
              note: true,
              organizationId: true,
              employeeProfileId: true,
              billingSource: true,
            },
          })
        : null;

      if (requestId && !parentRequest) {
        throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
      }

      const remainingTrips = requestId
        ? await tx.trip.findMany({
            where: {
              requestId,
              userId,
              id: { not: id },
              status: { not: "cancelled" },
            },
            select: { id: true, date: true, priceMinor: true },
          })
        : [];

      if (action === "accept") {
        await releasePromoCodeUsageForTrip(id, tx);

        let resolvedRequestId = requestId;
        let tripStatus = "approved";
        const offerPriceMinor = toMinor(Number(offer.priceEgp));
        const offeredById =
          typeof offer.offeredBy === "string" && isValidEntityId(offer.offeredBy)
            ? offer.offeredBy
            : null;

        if (requestId && parentRequest && remainingTrips.length > 0) {
          const remainingAmountMinor = remainingTrips.reduce(
            (sum, sibling) => sum + sibling.priceMinor,
            BigInt(0),
          );
          const updatedParent = await tx.request.updateMany({
            where: { id: requestId, userId, status: "waiting_list" },
            data: {
              amountMinor: remainingAmountMinor,
              dates: Array.from(new Set(remainingTrips.map((item) => item.date))),
            },
          });
          if (updatedParent.count !== 1) {
            throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
          }

          const newRequest = await tx.request.create({
            data: {
              id: newEntityId(),
              userId,
              organizationId: parentRequest.organizationId,
              employeeProfileId: parentRequest.employeeProfileId,
              billingSource: parentRequest.billingSource,
              regionCode: parentRequest.regionCode,
              cityCode: parentRequest.cityCode,
              currencyCode: parentRequest.currencyCode,
              dates: [trip.date],
              amountMinor: offerPriceMinor,
              note: parentRequest.note ?? "",
              reviewedById: offeredById,
              reviewedAt: now,
              paymentStatus: "pending",
              status: "approved",
            },
          });
          resolvedRequestId = newRequest.id;
          tripStatus = "pending_payment";
        } else if (requestId) {
          const approvedParent = await tx.request.updateMany({
            where: { id: requestId, userId, status: "waiting_list" },
            data: {
              amountMinor: offerPriceMinor,
              dates: [trip.date],
              status: "approved",
              reviewedById: offeredById,
              reviewedAt: now,
            },
          });
          if (approvedParent.count !== 1) {
            throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
          }
          tripStatus = "pending_payment";
        }

        const updatedTrip = await tx.trip.updateMany({
          where: { id, userId, status: "private_ride_offered" },
          data: {
            ...(resolvedRequestId ? { requestId: resolvedRequestId } : {}),
            vehicleType: offer.vehicleType,
            rideType: "private",
            priceMinor: offerPriceMinor,
            basePriceMinor: offerPriceMinor,
            status: tripStatus,
            privateRideOffer: mergeJsonRecord(trip.privateRideOffer, {
              decision: "accepted",
              respondedAt: now.toISOString(),
            }),
            appliedPromoCodeId: null,
            promoDiscountType: null,
            promoDiscountValue: null,
            promoDiscountMinor: null,
          },
        });

        if (updatedTrip.count !== 1) {
          throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
        }
        result = {
          status: tripStatus,
          requestId: resolvedRequestId,
        };
        return;
      }

      await releasePromoCodeUsageForTrip(id, tx);
      const cancellationReason =
        "Passenger declined the private-ride offer and cancelled this trip.";
      const cancelledTrip = await tx.trip.updateMany({
        where: { id, userId, status: "private_ride_offered" },
        data: {
          status: "cancelled",
          cancelledBy: "passenger",
          cancelReason: cancellationReason,
          cancellation: {
            cancelledAt: now.toISOString(),
            tierLabel: "passenger_cancellation",
            refundPercent: 0,
            penaltyPercent: 0,
            refundAmount: 0,
            retainedAmount: 0,
            refundStatus: "none",
            reason: cancellationReason,
          },
          privateRideOffer: mergeJsonRecord(trip.privateRideOffer, {
            decision: "cancelled",
            respondedAt: now.toISOString(),
          }),
        },
      });
      if (cancelledTrip.count !== 1) {
        throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
      }

      if (requestId && parentRequest) {
        const remainingAmountMinor = remainingTrips.reduce(
          (sum, sibling) => sum + sibling.priceMinor,
          BigInt(0),
        );
        const updatedParent = await tx.request.updateMany({
          where: { id: requestId, userId, status: "waiting_list" },
          data: {
            amountMinor: remainingAmountMinor,
            dates: remainingTrips.length
              ? Array.from(new Set(remainingTrips.map((item) => item.date)))
              : [trip.date],
            ...(remainingTrips.length === 0 ? { status: "cancelled" } : {}),
          },
        });
        if (updatedParent.count !== 1) {
          throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
        }
      }

      result = {
        status: "cancelled",
        requestId,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === PRIVATE_RIDE_RESPONSE_EXPIRED
    ) {
      await expirePrivateRideOffer(id, new Date(), userId);
      return NextResponse.json(
        {
          errorCode: PRIVATE_RIDE_RESPONSE_EXPIRED,
          error: "This offer expired and the trip was automatically cancelled.",
        },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === PRIVATE_RIDE_OFFER_CONFLICT) {
      return NextResponse.json(
        {
          errorCode: "PRIVATE_RIDE_RESPONSE_CONFLICT",
          error: "This private-ride offer is no longer available.",
        },
        { status: 409 },
      );
    }
    console.error(`[Private ride offer] Failed to ${action} trip ${id}:`, error);
    return NextResponse.json(
      { error: "Could not update this trip." },
      { status: 500 },
    );
  }

  if (!result) {
    return NextResponse.json(
      { error: "The trip was not updated." },
      { status: 500 },
    );
  }

  return NextResponse.json({ data: result });
}
