import { NextResponse } from "next/server";
import type {
  PaymentGatewayLegStatus,
  PaymentOverallStatus,
  PaymentWalletLegStatus,
  Prisma,
} from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  addUniqueString,
  appendPaymentTimeline,
  mapRefundRequestToDto,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import {
  disburseLegacyWalletRefund,
  disburseTripRefund,
} from "@/lib/payments/refundDisbursement";
import { reconcileRequestSummary } from "@/lib/payments/requestReconciliation";

interface TripAdminRefundJson {
  status?: string;
  refundAmountEgp?: number;
  compensationAmountEgp?: number;
  retryAllowed?: boolean;
}

function asAdminRefund(val: Prisma.JsonValue | null): TripAdminRefundJson | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as unknown as TripAdminRefundJson;
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Invalid refund request ID." },
      { status: 400 },
    );
  }

  const refundRequest = await prisma.refundRequest.findUnique({
    where: { id },
  });
  if (!refundRequest) {
    return NextResponse.json(
      { error: "Refund request not found or has already been reviewed." },
      { status: 409 },
    );
  }

  const tripRow = await prisma.trip.findUnique({
    where: { id: refundRequest.tripId },
    select: {
      id: true,
      userId: true,
      requestId: true,
      priceMinor: true,
      status: true,
      paymentStatus: true,
      adminRefund: true,
      cancellation: true,
    },
  });
  if (!tripRow) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  const tripPriceEgp = fromMinor(tripRow.priceMinor);
  const tripAdminRefund = asAdminRefund(tripRow.adminRefund);
  const bookingId = tripRow.requestId ?? tripRow.id;

  const payment = await prisma.payment.findFirst({
    where: {
      bookingId,
      overallStatus: { in: ["paid", "partially_refunded"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!payment) {
    const parentRequest = tripRow.requestId
      ? await prisma.request.findUnique({
          where: { id: tripRow.requestId },
          select: { status: true, paymentStatus: true, amountMinor: true },
        })
      : null;
    const legacyPaid =
      tripRow.paymentStatus === "paid" ||
      parentRequest?.paymentStatus === "paid" ||
      parentRequest?.paymentStatus === "partially_refunded";

    if (!legacyPaid || refundRequest.status !== "pending") {
      return NextResponse.json(
        {
          error:
            "A settled Payment record or a paid legacy Request is required.",
        },
        { status: 409 },
      );
    }

    const amountEgp = fromMinor(refundRequest.refundMinor);
    if (
      !Number.isSafeInteger(amountEgp) ||
      amountEgp < 0 ||
      amountEgp > tripPriceEgp
    ) {
      return NextResponse.json(
        { error: "Refund exceeds the remaining Trip amount." },
        { status: 409 },
      );
    }

    const now = new Date();
    const claimed = await prisma.refundRequest.updateMany({
      where: { id, status: "pending" },
      data: {
        status: "approved",
        reviewedAt: now,
        reviewedById: session.userId,
      },
    });
    if (claimed.count !== 1) {
      return NextResponse.json(
        { error: "Refund request not found or has already been reviewed." },
        { status: 409 },
      );
    }
    const claimedLegacyRow = await prisma.refundRequest.findUniqueOrThrow({
      where: { id },
    });

    const operationId = `legacy:${bookingId}:${tripRow.id}`;
    let legacyRefund;
    try {
      legacyRefund = await disburseLegacyWalletRefund({
        operationId,
        userId: claimedLegacyRow.passengerId,
        bookingId,
        tripId: tripRow.id,
        amountEgp,
        reason: `Passenger cancellation (${claimedLegacyRow.tier})`,
      });
    } catch (error) {
      await prisma.refundRequest.updateMany({
        where: { id, status: "approved", reviewedById: session.userId },
        data: {
          status: "pending",
          reviewedAt: null,
          reviewedById: null,
        },
      });
      throw error;
    }

    await prisma.trip.update({
      where: { id: tripRow.id },
      data: {
        cancellation: mergeJsonRecord(tripRow.cancellation, {
          refundStatus: "approved",
        }),
        ...(legacyRefund.amountEgp >= tripPriceEgp
          ? { paymentStatus: "refunded" }
          : {}),
      },
    });

    if (tripRow.requestId && parentRequest) {
      const requestRefunds = await prisma.walletTransaction.aggregate({
        where: {
          bookingId: tripRow.requestId,
          type: "refund",
          status: "completed",
        },
        _sum: { amountMinor: true },
      });
      const totalRefundedMinor = requestRefunds._sum.amountMinor ?? BigInt(0);
      await prisma.request.update({
        where: { id: tripRow.requestId },
        data: {
          paymentStatus:
            totalRefundedMinor >= parentRequest.amountMinor
              ? "refunded"
              : "partially_refunded",
        },
      });
      await reconcileRequestSummary(tripRow.requestId);
    }

    await prisma.auditLog.create({
      data: {
        id: newEntityId(),
        tripId: tripRow.id,
        userId: claimedLegacyRow.passengerId,
        status: "approved",
        action: "refund_request_approved",
        description: `Legacy refund request ${claimedLegacyRow.id} approved.`,
        actorType: "admin",
        actorId: session.userId,
        metadata: {
          refundRequestId: claimedLegacyRow.id,
          tripId: tripRow.id,
          passengerId: claimedLegacyRow.passengerId,
          refundAmount: amountEgp,
          tier: claimedLegacyRow.tier,
          legacyWalletRefund: true,
        },
      },
    });

    return NextResponse.json({
      success: true,
      message: `Legacy refund approved. ${legacyRefund.amountEgp} EGP credited to the passenger wallet.`,
      refundRequest: mapRefundRequestToDto(claimedLegacyRow),
    });
  }

  const isRetry =
    refundRequest.status === "approved" &&
    tripAdminRefund?.status === "failed" &&
    tripAdminRefund.retryAllowed === true;
  if (refundRequest.status !== "pending" && !isRetry) {
    return NextResponse.json(
      { error: "This refund is not pending or safely retryable." },
      { status: 409 },
    );
  }

  const now = new Date();
  const refundLockToken = newEntityId();
  const staleLockCutoff = new Date(now.getTime() - 5 * 60_000);
  const cooldownCutoff = new Date(now.getTime() - 60_000);

  const locked = await prisma.payment.updateMany({
    where: {
      id: payment.id,
      AND: [
        {
          OR: [
            { refundLockToken: null },
            { refundLockAcquiredAt: null },
            { refundLockAcquiredAt: { lte: staleLockCutoff } },
          ],
        },
        {
          OR: [
            { lastRefundAttemptAt: null },
            { lastRefundAttemptAt: { lte: cooldownCutoff } },
          ],
        },
      ],
    },
    data: {
      refundLockToken,
      refundLockAcquiredAt: now,
      lastRefundAttemptAt: now,
    },
  });
  if (locked.count !== 1) {
    return NextResponse.json(
      { error: "A refund is already being processed for this Payment." },
      { status: 409 },
    );
  }

  try {
    let claimedRow = refundRequest;
    if (!isRetry) {
      const claimed = await prisma.refundRequest.updateMany({
        where: { id, status: "pending" },
        data: {
          status: "approved",
          reviewedAt: now,
          reviewedById: session.userId,
        },
      });
      if (claimed.count !== 1) {
        return NextResponse.json(
          { error: "Refund request not found or has already been reviewed." },
          { status: 409 },
        );
      }
      claimedRow = await prisma.refundRequest.findUniqueOrThrow({
        where: { id },
      });
    }

    const paymentTotalEgp = fromMinor(payment.totalMinor);
    const alreadyRefunded = fromMinor(payment.refundedMinor);
    const tripRefunded = tripAdminRefund?.refundAmountEgp ?? 0;
    const requestedRefundEgp = fromMinor(claimedRow.refundMinor);
    const amountEgp = requestedRefundEgp - tripRefunded;

    if (
      !Number.isSafeInteger(amountEgp) ||
      amountEgp < 0 ||
      amountEgp > paymentTotalEgp - alreadyRefunded ||
      amountEgp > tripPriceEgp - tripRefunded
    ) {
      if (!isRetry) {
        await prisma.refundRequest.updateMany({
          where: { id, status: "approved", reviewedById: session.userId },
          data: {
            status: "pending",
            reviewedAt: null,
            reviewedById: null,
          },
        });
      }
      return NextResponse.json(
        {
          error:
            "Refund exceeds the remaining refundable Payment or Trip amount.",
        },
        { status: 409 },
      );
    }

    const operationId = `${payment.id}:${tripRow.id}:${tripRefunded}`;
    const previousCompensation =
      tripAdminRefund?.compensationAmountEgp ?? 0;
    const processingAdminRefund = {
      status: "processing",
      paymentId: payment.id,
      refundOperationId: operationId,
      refundedBy: session.userId,
      refundAmountEgp: tripRefunded,
      gatewayRefundAmountEgp: 0,
      compensationPercent: 0,
      compensationAmountEgp: previousCompensation,
      totalReturnEgp: tripRefunded + previousCompensation,
      reason: `Passenger cancellation: ${claimedRow.tier}`,
      retryAllowed: false,
    };

    await prisma.trip.update({
      where: { id: tripRow.id },
      data: {
        adminRefund: processingAdminRefund as Prisma.InputJsonValue,
        cancellation: mergeJsonRecord(tripRow.cancellation, {
          refundStatus: "pending",
        }),
      },
    });

    const disbursement = await disburseTripRefund({
      operationId,
      payment,
      tripId: tripRow.id,
      amountEgp,
      reason: `Passenger cancellation (${claimedRow.tier})`,
    });
    const confirmedRefundEgp =
      disbursement.walletRefundEgp + disbursement.confirmedGatewayRefundEgp;

    const [walletRefundAgg, gatewayRefundAgg, tripRefundAgg] =
      await Promise.all([
        prisma.walletTransaction.aggregate({
          where: {
            paymentId: payment.id,
            status: "completed",
            type: "refund",
          },
          _sum: { amountMinor: true },
        }),
        prisma.walletTransaction.aggregate({
          where: {
            paymentId: payment.id,
            status: "completed",
            type: "payment_refund_partial",
          },
          _sum: { amountMinor: true },
        }),
        prisma.walletTransaction.aggregate({
          where: {
            paymentId: payment.id,
            tripId: tripRow.id,
            status: "completed",
            type: { in: ["refund", "payment_refund_partial"] },
          },
          _sum: { amountMinor: true },
        }),
      ]);

    const walletRefundedTotal = fromMinor(
      walletRefundAgg._sum.amountMinor ?? BigInt(0),
    );
    const gatewayRefundedTotal = fromMinor(
      gatewayRefundAgg._sum.amountMinor ?? BigInt(0),
    );
    const refundedAmountEgp = Math.min(
      paymentTotalEgp,
      walletRefundedTotal + gatewayRefundedTotal || alreadyRefunded,
    );
    const paymentFullyRefunded = refundedAmountEgp >= paymentTotalEgp;
    const tripRefundedTotal =
      tripRefundAgg._sum.amountMinor != null
        ? fromMinor(tripRefundAgg._sum.amountMinor)
        : tripRefunded;
    const tripFullyRefunded = tripRefundedTotal >= tripPriceEgp;

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        ...(confirmedRefundEgp > 0
          ? {
              refundedAt: now,
              refundedMinor: toMinor(refundedAmountEgp),
              overallStatus: (paymentFullyRefunded
                ? "refunded"
                : "partially_refunded") as PaymentOverallStatus,
            }
          : {}),
        ...(disbursement.walletCapturedEgp > 0 &&
        walletRefundedTotal >= disbursement.walletCapturedEgp
          ? { walletStatus: "refunded" as PaymentWalletLegStatus }
          : {}),
        ...(payment.gatewayAmountMinor > BigInt(0) &&
        gatewayRefundedTotal >= fromMinor(payment.gatewayAmountMinor)
          ? { gatewayStatus: "refunded" as PaymentGatewayLegStatus }
          : {}),
        ...(disbursement.walletRefundTxId
          ? {
              walletRefundTxIds: addUniqueString(
                payment.walletRefundTxIds,
                disbursement.walletRefundTxId,
              ),
            }
          : {}),
        ...(disbursement.kashierRefundId
          ? {
              kashierRefundIds: addUniqueString(
                payment.kashierRefundIds,
                disbursement.kashierRefundId,
              ),
            }
          : {}),
      },
    });
    await appendPaymentTimeline(prisma, payment.id, [
      ...disbursement.timelineEvents,
      {
        event: "passenger_cancellation_refund_approved",
        detail: `${confirmedRefundEgp} EGP confirmed for Trip ${tripRow.id}`,
        actor: "admin",
      },
    ]);

    const finalAdminRefund = mergeJsonRecord(processingAdminRefund, {
      status: disbursement.gatewayRefundPending
        ? "processing"
        : disbursement.gatewayRefundFailed
          ? "failed"
          : "completed",
      refundAmountEgp: tripRefundedTotal,
      gatewayRefundAmountEgp: disbursement.gatewayRefundEgp,
      totalReturnEgp: tripRefundedTotal + previousCompensation,
      retryAllowed: disbursement.gatewayRefundRetrySafe,
      ...(disbursement.attemptedKashierRefundId
        ? { kashierRefundId: disbursement.attemptedKashierRefundId }
        : {}),
      ...(disbursement.gatewayRefundFailed
        ? { failureReason: "Kashier refund failed; retry is safe" }
        : disbursement.gatewayRefundPending
          ? {
              failureReason:
                "Kashier refund outcome requires reconciliation",
            }
          : {}),
    });

    await prisma.trip.update({
      where: { id: tripRow.id },
      data: {
        adminRefund: finalAdminRefund,
        cancellation: mergeJsonRecord(tripRow.cancellation, {
          refundStatus:
            disbursement.gatewayRefundPending ||
            disbursement.gatewayRefundFailed
              ? "pending"
              : "approved",
        }),
        ...(tripFullyRefunded && !disbursement.gatewayRefundPending
          ? { paymentStatus: "refunded" }
          : {}),
      },
    });

    if (tripRow.requestId) {
      await reconcileRequestSummary(tripRow.requestId);
    }

    await prisma.auditLog.create({
      data: {
        id: newEntityId(),
        tripId: tripRow.id,
        userId: claimedRow.passengerId,
        status: "approved",
        action: "refund_request_approved",
        description: `Refund request ${claimedRow.id} approved.`,
        actorType: "admin",
        actorId: session.userId,
        metadata: {
          refundRequestId: claimedRow.id,
          tripId: tripRow.id,
          passengerId: claimedRow.passengerId,
          refundAmount: amountEgp,
          confirmedRefundEgp,
          tier: claimedRow.tier,
        },
      },
    });

    return NextResponse.json({
      success: true,
      message: disbursement.gatewayRefundPending
        ? "Refund approved; Kashier confirmation is pending."
        : disbursement.gatewayRefundFailed
          ? "Refund approved; the Kashier portion needs reconciliation."
          : `Refund approved. ${confirmedRefundEgp} EGP returned through the original payment sources.`,
      refundRequest: mapRefundRequestToDto(claimedRow),
      walletRefundEgp: disbursement.walletRefundEgp,
      gatewayRefundEgp: disbursement.confirmedGatewayRefundEgp,
      paymentStatus: paymentFullyRefunded
        ? "refunded"
        : confirmedRefundEgp > 0
          ? "partially_refunded"
          : payment.overallStatus,
    });
  } catch (error) {
    console.error("Error approving refund request:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Internal server error",
      },
      { status: 500 },
    );
  } finally {
    await prisma.payment.updateMany({
      where: { id: payment.id, refundLockToken },
      data: { refundLockToken: null, refundLockAcquiredAt: null },
    });
  }
}
