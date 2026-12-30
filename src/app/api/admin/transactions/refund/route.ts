import { NextRequest, NextResponse } from "next/server";
import type {
  PaymentGatewayLegStatus,
  PaymentOverallStatus,
  PaymentWalletLegStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  addUniqueString,
  appendPaymentTimeline,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import { creditWallet as creditWalletForCompensation } from "@/lib/wallet/wallet";
import { createNotification } from "@/lib/notifications/createNotification";
import { resolveKashierRefundOrderId } from "@/lib/payments/kashier";
import { disburseTripRefund } from "@/lib/payments/refundDisbursement";
import { reconcileRequestSummary } from "@/lib/payments/requestReconciliation";
import { resolvePayableBooking } from "@/lib/payments/resolveBooking";
import { fullyRefundedTripUpdate } from "@/lib/payments/tripSettlement";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const REFUND_COOLDOWN_MS = 60_000;
const REFUND_LOCK_STALE_MS = 5 * 60_000;

function asObj(val: Prisma.JsonValue | null | undefined): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

/**
 * Issue a refund against a paid Payment. Wallet portion is refunded first
 * (creating a NEW `refund` ledger row), then Kashier is called for the remainder.
 */
export async function POST(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_REFUND);
  if (!auth.authorized) return auth.response;

  let paymentId: string;
  let tripId: string;
  let compensationPercent: number;
  let reason: string | undefined;
  try {
    const body = await req.json();
    paymentId = body.paymentId;
    tripId = body.tripId;
    compensationPercent = Number(body.compensationPercent ?? 0);
    reason = typeof body.reason === "string" ? body.reason : undefined;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (!paymentId || !isValidEntityId(paymentId))
    return NextResponse.json({ error: "Invalid paymentId" }, { status: 400 });
  if (!tripId || !isValidEntityId(tripId))
    return NextResponse.json({ error: "Invalid tripId" }, { status: 400 });
  if (![0, 15, 25, 35, 50, 75].includes(compensationPercent))
    return NextResponse.json(
      { error: "Invalid compensation percentage" },
      { status: 400 },
    );

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment)
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  if (
    payment.overallStatus !== "paid" &&
    payment.overallStatus !== "partially_refunded"
  ) {
    return NextResponse.json(
      { error: `Cannot refund a payment with status ${payment.overallStatus}` },
      { status: 400 },
    );
  }

  const payableBooking = await resolvePayableBooking(payment.bookingId);
  if (!payableBooking)
    return NextResponse.json(
      { error: "Payment booking not found" },
      { status: 404 },
    );
  if (payableBooking.kind === "trip" && payableBooking.doc.id !== tripId) {
    return NextResponse.json(
      { error: "Trip does not belong to this payment" },
      { status: 409 },
    );
  }

  const scopedTrips = await prisma.trip.findMany({
    where:
      payableBooking.kind === "trip"
        ? { id: payment.bookingId, requestId: null }
        : { requestId: payment.bookingId },
    select: {
      id: true,
      userId: true,
      tripNumber: true,
      date: true,
      pickupAddress: true,
      dropoffAddress: true,
      status: true,
      priceMinor: true,
      adminRefund: true,
      cancellation: true,
    },
  });

  const unresolvedGatewayRefund = scopedTrips.some((tr) => {
    const ar = asObj(tr.adminRefund);
    if (!ar || String(ar.paymentId ?? "") !== payment.id) return false;
    const isProc =
      ar.status === "processing" && Number(ar.gatewayRefundAmountEgp ?? 0) > 0;
    const isUnconf = /existing refund reference|outcome is unconfirmed/i.test(
      String(ar.failureReason ?? ""),
    );
    return isProc || isUnconf;
  });
  if (unresolvedGatewayRefund) {
    return NextResponse.json(
      {
        error:
          "A Kashier refund is awaiting reconciliation. Reconcile the recorded Kashier result before issuing another refund for this payment.",
      },
      { status: 409 },
    );
  }

  const completedGatewayRefunds = await prisma.walletTransaction.findMany({
    where: {
      paymentId: payment.id,
      type: "payment_refund_partial",
      status: "completed",
    },
    select: { kashierTransactionIds: true, amountMinor: true },
  });
  const seenRefundIds = new Set<string>();
  const hasUnreconciledRefundLedger = completedGatewayRefunds.some((entry) => {
    const ids = entry.kashierTransactionIds ?? [];
    if (ids.length !== 1 || seenRefundIds.has(ids[0])) return true;
    seenRefundIds.add(ids[0]);
    return false;
  });
  if (hasUnreconciledRefundLedger) {
    return NextResponse.json(
      {
        error:
          "Existing Kashier refund records contain missing or repeated transaction IDs. Reconcile this payment against Kashier before issuing another refund.",
      },
      { status: 409 },
    );
  }

  const eligibleStatuses = new Set([
    "submitted",
    "matched",
    "nomatch",
    "confirmed",
  ]);
  const existingTrip = scopedTrips.find((tr) => {
    if (tr.id !== tripId || !eligibleStatuses.has(tr.status)) return false;
    const ar = asObj(tr.adminRefund);
    const arOk =
      !ar || (ar.status === "failed" && ar.retryAllowed === true);
    const canc = asObj(tr.cancellation);
    const cancOk = !["pending", "approved"].includes(
      String(canc?.refundStatus ?? ""),
    );
    return arOk && cancOk;
  });

  if (!existingTrip) {
    return NextResponse.json(
      {
        error:
          "Trip is not refundable. It must be submitted, matched, nomatch, or confirmed, and not already refunded successfully.",
      },
      { status: 409 },
    );
  }

  const now = new Date();
  const lastRefundAttemptAt = payment.lastRefundAttemptAt?.getTime();
  if (
    lastRefundAttemptAt &&
    now.getTime() - lastRefundAttemptAt < REFUND_COOLDOWN_MS
  ) {
    const retryAfterSeconds = Math.ceil(
      (REFUND_COOLDOWN_MS - (now.getTime() - lastRefundAttemptAt)) / 1000,
    );
    return NextResponse.json(
      {
        error: `Please wait ${retryAfterSeconds} seconds before refunding another trip on this payment.`,
        retryAfterSeconds,
      },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }

  const refundLockToken = newEntityId();
  const cooldownCutoff = new Date(now.getTime() - REFUND_COOLDOWN_MS);
  const staleLockCutoff = new Date(now.getTime() - REFUND_LOCK_STALE_MS);

  const acquiredLock = await prisma.payment.updateMany({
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
  if (acquiredLock.count !== 1) {
    return NextResponse.json(
      {
        error:
          "Another refund was just started for this payment. Please wait before retrying.",
      },
      { status: 409 },
    );
  }

  const previousAdminRefund = asObj(existingTrip.adminRefund);
  const retryRefundBaseEgp =
    previousAdminRefund?.status === "failed"
      ? Number(previousAdminRefund.refundAmountEgp ?? 0)
      : 0;
  const previousCompensationEgp =
    previousAdminRefund?.status === "failed"
      ? Number(previousAdminRefund.compensationAmountEgp ?? 0)
      : 0;
  const refundOperationId = `${payment.id}:${tripId}:${retryRefundBaseEgp}`;

  const processingAdminRefund = {
    status: "processing",
    paymentId: payment.id,
    refundOperationId,
    refundedBy: auth.userId,
    refundAmountEgp: 0,
    compensationPercent,
    compensationAmountEgp: 0,
    totalReturnEgp: 0,
    reason,
    retryAllowed: false,
  };

  await prisma.trip.update({
    where: { id: existingTrip.id },
    data: {
      adminRefund: processingAdminRefund as Prisma.InputJsonValue,
    },
  });

  const tripPriceEgp = fromMinor(existingTrip.priceMinor);
  const isBaseRefundEligible = eligibleStatuses.has(existingTrip.status);
  const amountEgp = isBaseRefundEligible
    ? Math.max(0, tripPriceEgp - retryRefundBaseEgp)
    : 0;
  const targetCompensationAmountEgp = Math.round(
    (tripPriceEgp * compensationPercent) / 100,
  );
  const compensationAmountEgp = Math.max(
    0,
    targetCompensationAmountEgp - previousCompensationEgp,
  );

  const paymentTotalEgp = fromMinor(payment.totalMinor);
  const alreadyRefunded = fromMinor(payment.refundedMinor);
  const refundableTotal = paymentTotalEgp - alreadyRefunded;
  if (amountEgp > refundableTotal) {
    await prisma.trip.update({
      where: { id: existingTrip.id },
      data: {
        adminRefund: mergeJsonRecord(processingAdminRefund, {
          status: "failed",
          failureReason: "Payment has insufficient refundable balance",
        }),
      },
    });
    await prisma.payment.updateMany({
      where: { id: payment.id, refundLockToken },
      data: { refundLockToken: null, refundLockAcquiredAt: null },
    });
    return NextResponse.json(
      {
        error: `Refund exceeds remaining refundable amount (${refundableTotal} EGP).`,
      },
      { status: 400 },
    );
  }

  const disbursement = await disburseTripRefund({
    operationId: refundOperationId,
    payment,
    tripId: existingTrip.id,
    amountEgp,
    reason,
  });
  const {
    walletCapturedEgp: walletCaptured,
    walletRefundEgp,
    gatewayRefundEgp,
    confirmedGatewayRefundEgp,
    walletRefundTxId,
    kashierRefundId,
    attemptedKashierRefundId,
    gatewayRefundFailed,
    gatewayRefundPending,
    gatewayRefundDuplicate,
    gatewayRefundRetrySafe,
    timelineEvents,
  } = disbursement;

  const confirmedRefundEgp = walletRefundEgp + confirmedGatewayRefundEgp;
  const [walletRefundAgg, gatewayRefundAgg] = await Promise.all([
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
  ]);

  const walletRefundedTotal = fromMinor(
    walletRefundAgg._sum.amountMinor ?? BigInt(0),
  );
  const gatewayRefundedTotal = fromMinor(
    gatewayRefundAgg._sum.amountMinor ?? BigInt(0),
  );
  const newRefundedTotal = Math.min(
    paymentTotalEgp,
    walletRefundedTotal + gatewayRefundedTotal || alreadyRefunded,
  );
  const fullyRefunded = amountEgp > 0 && newRefundedTotal >= paymentTotalEgp;
  const fullTripUpdate =
    payableBooking.kind === "trip" && amountEgp > 0
      ? fullyRefundedTripUpdate(newRefundedTotal, tripPriceEgp)
      : null;

  const nextOverallStatus: PaymentOverallStatus | undefined =
    confirmedRefundEgp > 0
      ? fullyRefunded
        ? "refunded"
        : "partially_refunded"
      : undefined;

  let nextKashierOrderId: string | null | undefined;
  if (payment.kashierSessionId && gatewayRefundEgp > 0) {
    nextKashierOrderId = await resolveKashierRefundOrderId(
      payment.kashierSessionId,
      payment.kashierOrderId,
    );
  }

  let nextCompensatedMinor: bigint | undefined;
  if (
    !gatewayRefundFailed &&
    !gatewayRefundPending &&
    compensationAmountEgp > 0
  ) {
    await creditWalletForCompensation(payment.userId, compensationAmountEgp, {
      description: `Compensation (${compensationPercent}%) for trip ${existingTrip.id}${reason ? ` — ${reason}` : ""}`,
      type: "compensation",
      paymentId: payment.id,
      bookingId: payment.bookingId,
      tripId: existingTrip.id,
    });
    nextCompensatedMinor =
      payment.compensatedMinor + toMinor(compensationAmountEgp);
    timelineEvents.push({
      event: "trip_compensation_credited",
      detail: `${compensationAmountEgp} EGP (${compensationPercent}%) for trip ${existingTrip.id}`,
    });
  }
  const creditedCompensationEgp =
    !gatewayRefundFailed && !gatewayRefundPending ? compensationAmountEgp : 0;

  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      ...(confirmedRefundEgp > 0
        ? {
            refundedAt: new Date(),
            refundedMinor: toMinor(newRefundedTotal),
            overallStatus: nextOverallStatus,
          }
        : {}),
      ...(walletCaptured > 0 && walletRefundedTotal >= walletCaptured
        ? { walletStatus: "refunded" as PaymentWalletLegStatus }
        : {}),
      ...(payment.gatewayAmountMinor > BigInt(0) &&
      gatewayRefundedTotal >= fromMinor(payment.gatewayAmountMinor)
        ? { gatewayStatus: "refunded" as PaymentGatewayLegStatus }
        : {}),
      ...(nextKashierOrderId !== undefined
        ? { kashierOrderId: nextKashierOrderId }
        : {}),
      ...(nextCompensatedMinor !== undefined
        ? { compensatedMinor: nextCompensatedMinor }
        : {}),
      ...(walletRefundTxId
        ? {
            walletRefundTxIds: addUniqueString(
              payment.walletRefundTxIds,
              walletRefundTxId,
            ),
          }
        : {}),
      ...(kashierRefundId
        ? {
            kashierRefundIds: addUniqueString(
              payment.kashierRefundIds,
              kashierRefundId,
            ),
          }
        : {}),
    },
  });
  await appendPaymentTimeline(prisma, payment.id, timelineEvents);

  const finalAdminRefund = mergeJsonRecord(processingAdminRefund, {
    refundOperationId,
    gatewayRefundAmountEgp: gatewayRefundEgp,
    status: gatewayRefundPending
      ? "processing"
      : gatewayRefundFailed
        ? "failed"
        : "completed",
    ...(!gatewayRefundPending
      ? { refundedAt: new Date().toISOString() }
      : {}),
    refundAmountEgp: retryRefundBaseEgp + confirmedRefundEgp,
    compensationAmountEgp: previousCompensationEgp + creditedCompensationEgp,
    totalReturnEgp:
      retryRefundBaseEgp +
      confirmedRefundEgp +
      previousCompensationEgp +
      creditedCompensationEgp,
    ...(attemptedKashierRefundId
      ? { kashierRefundId: attemptedKashierRefundId }
      : {}),
    ...(gatewayRefundFailed
      ? {
          failureReason:
            "Kashier refund failed; manual accountant action required",
        }
      : gatewayRefundPending
        ? {
            failureReason: gatewayRefundDuplicate
              ? "Kashier returned an existing refund reference; reconcile the recorded result before retrying"
              : "Kashier refund outcome is unconfirmed; verify before retrying",
          }
        : {}),
    retryAllowed: gatewayRefundRetrySafe,
  });

  await prisma.trip.update({
    where: { id: existingTrip.id },
    data: {
      adminRefund: finalAdminRefund,
      ...(!gatewayRefundFailed &&
      !gatewayRefundPending &&
      (payableBooking.kind === "request" || fullTripUpdate)
        ? { status: "refunded" }
        : {}),
      ...(!gatewayRefundFailed && !gatewayRefundPending
        ? payableBooking.kind === "request"
          ? { paymentStatus: "refunded" }
          : fullTripUpdate
            ? fullTripUpdate
            : {}
        : {}),
    },
  });

  if (payableBooking.kind === "request") {
    await reconcileRequestSummary(payment.bookingId);
  }

  const refundTotalEgp = retryRefundBaseEgp + confirmedRefundEgp;
  const compensationTotalEgp =
    previousCompensationEgp + creditedCompensationEgp;
  const totalReturnEgp = refundTotalEgp + compensationTotalEgp;
  const tripLabel = existingTrip.tripNumber
    ? `Trip #${existingTrip.tripNumber}`
    : `Trip ${existingTrip.id.slice(-6)}`;
  const pickupAddress = existingTrip.pickupAddress || "Pickup location";
  const dropoffAddress = existingTrip.dropoffAddress || "Drop-off location";
  const outcomeTitle = gatewayRefundPending
    ? "Trip refund confirmation pending"
    : gatewayRefundFailed
      ? "Trip refund needs review"
      : "Trip refund completed";
  const outcomeBody = gatewayRefundPending
    ? `${tripLabel} on ${existingTrip.date}, ${pickupAddress} to ${dropoffAddress}. Trip status remains ${existingTrip.status}. Confirmed refund: ${refundTotalEgp} EGP (wallet ${retryRefundBaseEgp + walletRefundEgp}, Kashier ${confirmedGatewayRefundEgp}); compensation: ${compensationTotalEgp} EGP. ${gatewayRefundDuplicate ? "Kashier returned a refund reference already recorded; verify with Kashier before retrying." : "Kashier is still confirming the remaining amount."} ${reason ? `Reason: ${reason}` : ""}`
    : gatewayRefundFailed
      ? `${tripLabel} on ${existingTrip.date}, ${pickupAddress} to ${dropoffAddress}. Trip status remains ${existingTrip.status}. Confirmed refund: ${refundTotalEgp} EGP (wallet ${retryRefundBaseEgp + walletRefundEgp}, Kashier ${confirmedGatewayRefundEgp}); compensation: ${compensationTotalEgp} EGP. The Kashier portion needs review. ${reason ? `Reason: ${reason}` : ""}`
      : `${tripLabel} on ${existingTrip.date}, ${pickupAddress} to ${dropoffAddress} is now refunded. Refund: ${refundTotalEgp} EGP (wallet ${retryRefundBaseEgp + walletRefundEgp}, Kashier ${confirmedGatewayRefundEgp}); compensation: ${compensationTotalEgp} EGP; total returned: ${totalReturnEgp} EGP. ${reason ? `Reason: ${reason}` : ""}`;
  const outcomeTitleAr = gatewayRefundPending
    ? "تأكيد استرداد الرحلة قيد الانتظار"
    : gatewayRefundFailed
      ? "استرداد الرحلة يحتاج إلى مراجعة"
      : "تم استرداد قيمة الرحلة";
  const outcomeBodyAr = gatewayRefundPending
    ? `${tripLabel} بتاريخ ${existingTrip.date} من ${pickupAddress} إلى ${dropoffAddress}. المبلغ المؤكد استرداده: ${refundTotalEgp} ج.م (المحفظة ${retryRefundBaseEgp + walletRefundEgp}، كاشير ${confirmedGatewayRefundEgp})؛ التعويض: ${compensationTotalEgp} ج.م. ${gatewayRefundDuplicate ? "أعادت كاشير رقم استرداد مسجلاً من قبل؛ يرجى التحقق من كاشير قبل إعادة المحاولة." : "ما زلنا نتحقق من الجزء المتبقي عبر كاشير."}`
    : gatewayRefundFailed
      ? `${tripLabel} بتاريخ ${existingTrip.date} من ${pickupAddress} إلى ${dropoffAddress}. المبلغ المؤكد استرداده: ${refundTotalEgp} ج.م (المحفظة ${retryRefundBaseEgp + walletRefundEgp}، كاشير ${confirmedGatewayRefundEgp})؛ التعويض: ${compensationTotalEgp} ج.م. الجزء الخاص بكاشير يحتاج إلى مراجعة.`
      : `تم استرداد قيمة ${tripLabel} بتاريخ ${existingTrip.date} من ${pickupAddress} إلى ${dropoffAddress}. المبلغ المسترد: ${refundTotalEgp} ج.م (المحفظة ${retryRefundBaseEgp + walletRefundEgp}، كاشير ${confirmedGatewayRefundEgp})؛ التعويض: ${compensationTotalEgp} ج.م؛ إجمالي المبلغ المعاد: ${totalReturnEgp} ج.م.`;

  try {
    await createNotification({
      userId: existingTrip.userId,
      type: "trip_refund_update",
      title: outcomeTitle,
      body: outcomeBody,
      titleAr: outcomeTitleAr,
      bodyAr: outcomeBodyAr,
      data: {
        tripId: existingTrip.id,
        bookingId: payment.bookingId,
        linkUrl: "/my-trips",
        tripStatus:
          gatewayRefundFailed || gatewayRefundPending
            ? existingTrip.status
            : "refunded",
        refundStatus: gatewayRefundPending
          ? "pending"
          : gatewayRefundFailed
            ? "needs_review"
            : "completed",
        duplicateGatewayRefundReference: gatewayRefundDuplicate,
        refundedAmountEgp: refundTotalEgp,
        compensationAmountEgp: compensationTotalEgp,
        totalReturnEgp,
        walletRefundEgp: retryRefundBaseEgp + walletRefundEgp,
        gatewayRefundEgp: confirmedGatewayRefundEgp,
        reason: reason ?? "",
      },
    });
  } catch (error) {
    console.error("Failed to notify passenger about trip refund", {
      tripId: existingTrip.id,
      error,
    });
  }

  await prisma.payment.updateMany({
    where: { id: payment.id, refundLockToken },
    data: { refundLockToken: null, refundLockAcquiredAt: null },
  });

  return NextResponse.json({
    ok: true,
    refundedAmountEgp: confirmedRefundEgp,
    walletRefundEgp,
    gatewayRefundEgp: confirmedGatewayRefundEgp,
    compensationAmountEgp: creditedCompensationEgp,
    gatewayRefundFailed,
    gatewayRefundPending,
    gatewayRefundDuplicate,
    kashierRefundId,
    overallStatus: nextOverallStatus,
  });
}
