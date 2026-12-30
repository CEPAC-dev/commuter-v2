import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import {
  addUniqueString,
  appendPaymentTimeline,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import { DEFAULT_REGION, getCurrencyConfig } from "@/lib/config/regions";
import { verifyAndSettleTopup } from "@/lib/payments/kashier";
import { reconcileKashierRefund } from "@/lib/payments/kashierRefundReconciliation";
import {
  completeWithdrawal,
  refundWithdrawal,
  releaseReservation,
} from "@/lib/wallet/wallet";
import { queryKashierPayoutStatus } from "@/lib/payments/kashierPayout";
import { createNotification } from "@/lib/notifications/createNotification";
import {
  notifyAdminsOfPaidTrip,
  notifyAdminsOfLateTripPayment,
} from "@/lib/notifications/adminActivity";
import {
  SETTLEMENT_BLOCKED_STATUSES,
  isSettlementBlockedStatus,
} from "@/lib/pendingRequestHardening";
import {
  isTripSettlementBlocked,
  resolvePayableBooking,
} from "@/lib/payments/resolveBooking";
import {
  failStandaloneTripPayment,
  settleStandaloneTripPayment,
} from "@/lib/payments/standaloneTripSettlement";
import { settleRequestPayment } from "@/lib/payments/requestSettlement";
import { handlePaidRequestPayment } from "@/lib/payments/requestPaymentRecovery";
import { ACTIVE_PAYMENT_STATUSES } from "@/lib/payments/settlementAttempt";

const REFUND_LOCK_STALE_MS = 5 * 60_000;

async function resolveExpectedCurrencyCode(orderId: string): Promise<string> {
  if (isValidEntityId(orderId)) {
    const payment = await prisma.payment.findUnique({
      where: { id: orderId },
      select: { currencyCode: true },
    });
    if (payment?.currencyCode) return payment.currencyCode;

    const request = await prisma.request.findUnique({
      where: { id: orderId },
      select: { currencyCode: true, regionCode: true },
    });
    if (request?.currencyCode) return request.currencyCode;
    if (request?.regionCode) return getCurrencyConfig(request.regionCode).code;

    const trip = await prisma.trip.findUnique({
      where: { id: orderId },
      select: { currencyCode: true, regionCode: true },
    });
    if (trip?.currencyCode) return trip.currencyCode;
    if (trip?.regionCode) return getCurrencyConfig(trip.regionCode).code;
  }

  return getCurrencyConfig(DEFAULT_REGION).code;
}

function verifyLegacySignature(
  p: Record<string, unknown>,
  sig: string,
  secret: string,
): boolean {
  const data = `${p.merchantId ?? ""}${p.orderId ?? ""}${p.transactionId ?? ""}${p.amount ?? ""}${p.currency ?? ""}${p.paymentStatus ?? ""}`;
  const expected = createHmac("sha256", secret).update(data).digest("hex");
  try {
    return timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(sig, "hex"),
    );
  } catch {
    return false;
  }
}

function verifyKashierEventSignature(
  data: Record<string, unknown>,
  sig: string,
  paymentApiKey: string,
): boolean {
  const keys = Array.isArray(data.signatureKeys)
    ? data.signatureKeys.filter((key): key is string => typeof key === "string")
    : [];
  if (!keys.length) return false;
  const signaturePayload = keys
    .sort()
    .map(
      (key) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(data[key] ?? ""))}`,
    )
    .join("&");
  const expected = createHmac("sha256", paymentApiKey)
    .update(signaturePayload)
    .digest("hex");
  try {
    return timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(sig, "hex"),
    );
  } catch {
    return false;
  }
}

async function claimKashierTxOnWalletLedger(
  txId: string,
  transactionId: string,
): Promise<boolean> {
  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE public.wallet_transactions
      SET kashier_transaction_ids = array_append(kashier_transaction_ids, ${transactionId}),
          updated_at = NOW()
      WHERE id = ${txId}
        AND NOT (${transactionId} = ANY(kashier_transaction_ids))
      RETURNING id
    `;
    return rows.length === 1;
  });
}

async function claimKashierTxOnPayment(
  paymentId: string,
  transactionId: string,
): Promise<boolean> {
  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE public.payments
      SET kashier_transaction_ids = array_append(kashier_transaction_ids, ${transactionId}),
          updated_at = NOW()
      WHERE id = ${paymentId}
        AND NOT (${transactionId} = ANY(kashier_transaction_ids))
      RETURNING id
    `;
    return rows.length === 1;
  });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad payload" }, { status: 400 });
  }

  const payload = body.payload as Record<string, unknown> | undefined;
  const eventData = (payload?.data ?? body.data ?? body) as Record<
    string,
    unknown
  >;
  const event = String(payload?.event ?? body.event ?? "pay").toLowerCase();
  const orderId = String(eventData.merchantOrderId ?? eventData.orderId ?? "");
  const amount = eventData.amount;
  const currency = String(eventData.currency ?? "");
  const merchantDetails = eventData.merchantDetails as
    | Record<string, unknown>
    | undefined;
  const merchantIdValue =
    body.merchantId ?? eventData.merchantId ?? merchantDetails?.merchantId;
  const merchantId = typeof merchantIdValue === "string" ? merchantIdValue : "";
  const transactionId = String(eventData.transactionId ?? "");
  const paymentStatus = String(
    eventData.paymentStatus ?? eventData.status ?? "",
  );
  const signatureValue = body.signature;
  const sig =
    (typeof signatureValue === "string" ? signatureValue : "") ||
    req.headers.get("x-kashier-signature") ||
    "";
  const webhookSecret = process.env.KASHIER_SECRET_KEY;
  const paymentApiKey = process.env.KASHIER_API_KEY;
  const expectedMerchantId = process.env.KASHIER_MERCHANT_ID;

  if (
    !orderId ||
    !amount ||
    !currency ||
    !transactionId ||
    !paymentStatus ||
    !sig
  ) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  if (!webhookSecret || !paymentApiKey || !expectedMerchantId) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const isNestedEvent = eventData !== body;
  const validSignature = isNestedEvent
    ? verifyKashierEventSignature(eventData, sig, paymentApiKey)
    : verifyLegacySignature(body, sig, webhookSecret);
  if (!validSignature) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const expectedCurrencyCode = await resolveExpectedCurrencyCode(orderId || "");
  if (
    (merchantId && merchantId !== expectedMerchantId) ||
    (orderId &&
      String(currency).toUpperCase() !== expectedCurrencyCode.toUpperCase())
  ) {
    return NextResponse.json(
      { error: "Invalid payment details" },
      { status: 400 },
    );
  }

  const receivedAmount = Number(amount);
  if (!Number.isFinite(receivedAmount)) {
    return NextResponse.json(
      { error: "Invalid payment details" },
      { status: 400 },
    );
  }

  const st = paymentStatus.toLowerCase();
  const paid = [
    "success",
    "captured",
    "paid",
    "complete",
    "completed",
  ].includes(st);

  // Refund callbacks are the final authority when Kashier's synchronous
  // response was ambiguous or arrived out of order.
  if (event === "refund") {
    if (!isValidEntityId(orderId))
      return NextResponse.json({ error: "Unknown payment" }, { status: 404 });

    const payment = await prisma.payment.findUnique({ where: { id: orderId } });
    if (!payment)
      return NextResponse.json({ error: "Unknown payment" }, { status: 404 });

    if (payment.refundLockToken && payment.refundLockAcquiredAt) {
      if (
        Date.now() - payment.refundLockAcquiredAt.getTime() <
        REFUND_LOCK_STALE_MS
      ) {
        return NextResponse.json(
          { error: "Refund is still being processed" },
          { status: 503, headers: { "Retry-After": "5" } },
        );
      }
      await prisma.payment.updateMany({
        where: { id: payment.id, refundLockToken: payment.refundLockToken },
        data: { refundLockToken: null, refundLockAcquiredAt: null },
      });
    }

    const successfulRefund = [
      "success",
      "succeeded",
      "refunded",
      "complete",
      "completed",
    ].includes(st);
    const failedRefund = ["failed", "declined", "error", "rejected"].includes(
      st,
    );
    const eventName = `kashier_refund_webhook_${st}`;
    const detail = `${receivedAmount} EGP ref ${transactionId}`;

    if (successfulRefund) {
      await reconcileKashierRefund(
        payment.id,
        receivedAmount,
        transactionId,
        payment.kashierOrderId ?? null,
      );
    } else if (failedRefund) {
      const alreadyRefunded = await prisma.walletTransaction.findFirst({
        where: {
          paymentId: payment.id,
          type: "payment_refund_partial",
          OR: [
            { kashierRefundId: transactionId },
            { kashierTransactionIds: { has: transactionId } },
          ],
        },
        select: { id: true },
      });
      if (!alreadyRefunded) {
        const tripRows = await prisma.trip.findMany({
          where: { requestId: payment.bookingId },
          select: { id: true, adminRefund: true },
        });
        const candidates = tripRows.filter((tr) => {
          if (
            !tr.adminRefund ||
            typeof tr.adminRefund !== "object" ||
            Array.isArray(tr.adminRefund)
          ) {
            return false;
          }
          const ar = tr.adminRefund as Record<string, unknown>;
          return (
            String(ar.paymentId ?? "") === payment.id &&
            ["processing", "failed"].includes(String(ar.status ?? "")) &&
            Number(ar.gatewayRefundAmountEgp) === receivedAmount
          );
        });
        if (candidates.length === 1) {
          await prisma.trip.update({
            where: { id: candidates[0].id },
            data: {
              adminRefund: mergeJsonRecord(candidates[0].adminRefund, {
                status: "failed",
                failureReason: "Kashier confirmed refund failure",
                retryAllowed: true,
              }),
            },
          });
        }
      }
    }

    const duplicateEvent = await prisma.paymentTimelineEvent.findFirst({
      where: {
        paymentId: payment.id,
        event: eventName,
        detail,
      },
      select: { id: true },
    });
    if (!duplicateEvent) {
      await appendPaymentTimeline(prisma, payment.id, {
        event: eventName,
        detail,
        actor: "kashier",
      });
    }
    return NextResponse.json({ received: true });
  }

  // ── Route by record type ──
  if (isValidEntityId(orderId)) {
    // 1) Wallet top-up
    const topup = await prisma.walletTransaction.findFirst({
      where: { id: orderId, type: "topup" },
    });
    if (topup) {
      if (receivedAmount !== fromMinor(topup.amountMinor)) {
        return NextResponse.json(
          { error: "Invalid payment details" },
          { status: 400 },
        );
      }
      const claimed = await claimKashierTxOnWalletLedger(
        topup.id,
        transactionId,
      );
      if (!claimed) {
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      await verifyAndSettleTopup(orderId);
      return NextResponse.json({ received: true });
    }

    // 2) Driver withdrawal
    const withdrawal = await prisma.walletTransaction.findFirst({
      where: { id: orderId, type: "withdrawal" },
    });
    if (withdrawal) {
      if (receivedAmount !== fromMinor(withdrawal.amountMinor)) {
        return NextResponse.json(
          { error: "Invalid payment details" },
          { status: 400 },
        );
      }
      const claimed = await claimKashierTxOnWalletLedger(
        withdrawal.id,
        transactionId,
      );
      if (!claimed) {
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      const payoutId = withdrawal.kashierPayoutId;
      if (payoutId) {
        const outcome = await queryKashierPayoutStatus(payoutId);
        if (outcome === "completed")
          await completeWithdrawal(orderId, payoutId);
        else if (outcome === "failed") await refundWithdrawal(orderId);
      }
      return NextResponse.json({ received: true });
    }

    // 3) Mixed-payment Payment doc
    const payment = await prisma.payment.findUnique({ where: { id: orderId } });
    if (payment) {
      if (receivedAmount !== fromMinor(payment.gatewayAmountMinor)) {
        return NextResponse.json(
          { error: "Invalid payment details" },
          { status: 400 },
        );
      }
      const claimed = await claimKashierTxOnPayment(payment.id, transactionId);
      if (!claimed) {
        const duplicatePayment = await prisma.payment.findFirst({
          where: {
            id: payment.id,
            kashierTransactionIds: { has: transactionId },
          },
          select: { id: true },
        });
        if (duplicatePayment && paid) {
          const duplicateBooking = await resolvePayableBooking(
            payment.bookingId,
            payment.userId,
          );
          if (
            duplicateBooking?.kind === "trip" &&
            isTripSettlementBlocked(duplicateBooking.status)
          ) {
            await notifyAdminsOfLateTripPayment(
              payment.id,
              duplicateBooking.doc.id,
            );
          }
        }
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }

      const mixedBooking = await resolvePayableBooking(
        payment.bookingId,
        payment.userId,
      );
      if (paid && mixedBooking?.kind === "request") {
        const recovery = await handlePaidRequestPayment({
          paymentId: payment.id,
          transactionId,
        });
        if (recovery === "capture_failed") {
          return NextResponse.json(
            { error: "Payment settlement failed; retry webhook" },
            { status: 500 },
          );
        }
        return NextResponse.json({ received: true });
      }
      if (mixedBooking?.kind === "trip") {
        const tripRow = await prisma.trip.findFirst({
          where: { id: mixedBooking.doc.id, requestId: null },
          select: { id: true, kashierTransactionIds: true },
        });
        if (tripRow) {
          await prisma.trip.update({
            where: { id: tripRow.id },
            data: {
              kashierTransactionIds: addUniqueString(
                tripRow.kashierTransactionIds,
                transactionId,
              ),
            },
          });
        }
      }
      const settlementBlocked =
        mixedBooking?.kind === "trip"
          ? isTripSettlementBlocked(mixedBooking.status)
          : mixedBooking?.kind === "request" &&
            isSettlementBlockedStatus(mixedBooking.status);
      if (settlementBlocked) {
        if (mixedBooking?.kind === "trip") {
          const blockedTripDetails = {
            tripId: mixedBooking.doc.id,
            paymentId: payment.id,
            kashierTransactionId: transactionId,
          };
          console.warn(
            "[Payment] Webhook received for blocked Trip",
            blockedTripDetails,
          );
          await appendPaymentTimeline(prisma, payment.id, {
            event: "blocked_trip_payment_webhook",
            detail: `Trip ${blockedTripDetails.tripId}; Kashier transaction ${transactionId}`,
            actor: "kashier",
            meta: blockedTripDetails,
          });
          if (paid) {
            await notifyAdminsOfLateTripPayment(
              payment.id,
              blockedTripDetails.tripId,
            );
          }
        }
        console.warn(
          `[Payment] Refusing webhook settlement for blocked booking ${payment.bookingId} (${mixedBooking?.status ?? "not found"})`,
        );
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      await settleMixedPayment(payment.id, paid, transactionId);
      return NextResponse.json({ received: true });
    }

    // 4) Legacy: orderId == Request._id (pre-Payment bookings)
    const legacyBooking = await prisma.request.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        amountMinor: true,
        userId: true,
        status: true,
        kashierTransactionIds: true,
      },
    });
    if (legacyBooking) {
      if (isSettlementBlockedStatus(legacyBooking.status)) {
        console.warn(
          `[Payment] Refusing legacy webhook settlement for blocked booking ${orderId} (${legacyBooking.status})`,
        );
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      if (receivedAmount !== fromMinor(legacyBooking.amountMinor)) {
        return NextResponse.json(
          { error: "Invalid payment details" },
          { status: 400 },
        );
      }
      if (paid) {
        const settlement = await settleRequestPayment(orderId, {
          transactionId,
        });
        if (settlement === "capture_failed") {
          return NextResponse.json(
            { error: "Payment settlement failed; retry webhook" },
            { status: 500 },
          );
        }
        if (settlement === "not_settled") {
          return NextResponse.json(
            { error: "Transaction already processed" },
            { status: 400 },
          );
        }
        return NextResponse.json({ received: true });
      }

      if (legacyBooking.kashierTransactionIds.includes(transactionId)) {
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      const updated = await prisma.request.updateMany({
        where: {
          id: orderId,
          paymentStatus: { in: ["pending", "failed"] },
          status: { notIn: [...SETTLEMENT_BLOCKED_STATUSES] },
        },
        data: {
          paymentStatus: "failed",
          kashierTransactionIds: addUniqueString(
            legacyBooking.kashierTransactionIds,
            transactionId,
          ),
        },
      });
      if (updated.count !== 1) {
        return NextResponse.json(
          { error: "Transaction already processed" },
          { status: 400 },
        );
      }
      await createNotification({
        userId: legacyBooking.userId,
        type: "payment_failed",
        title: "Payment issue",
        body: "We couldn’t confirm your payment. You can try again from your requests page.",
        data: { bookingId: legacyBooking.id },
      });
      return NextResponse.json({ received: true });
    }
  }

  return NextResponse.json({ error: "Unknown order" }, { status: 400 });
}

async function settleMixedPayment(
  paymentId: string,
  paid: boolean,
  transactionId: string,
): Promise<Awaited<ReturnType<typeof settleRequestPayment>> | void> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return;

  const resolved = await resolvePayableBooking(
    payment.bookingId,
    payment.userId,
  );
  if (resolved?.kind === "trip") {
    if (paid) {
      const outcome = await settleStandaloneTripPayment(
        resolved.doc.id,
        payment.id,
        transactionId,
      );
      if (outcome === "settled") {
        await notifyAdminsOfPaidTrip(resolved.doc.id);
        await createNotification({
          userId: payment.userId,
          type: "payment_paid",
          title: "Payment completed",
          body: "Your trip payment was successful.",
          data: {
            tripId: resolved.doc.id,
            linkUrl: `/my-trips/${resolved.doc.id}`,
            paymentId: payment.id,
          },
        });
      }
      return;
    }

    const outcome = await failStandaloneTripPayment(
      resolved.doc.id,
      payment.id,
      transactionId,
    );
    if (outcome === "failed") {
      await createNotification({
        userId: payment.userId,
        type: "payment_failed",
        title: "Payment issue",
        body: "We couldn’t confirm your payment. You can try again from your trips page.",
        data: {
          tripId: resolved.doc.id,
          linkUrl: `/my-trips/${resolved.doc.id}`,
          paymentId: payment.id,
        },
      });
    }
    return;
  }

  if (!ACTIVE_PAYMENT_STATUSES.includes(payment.overallStatus)) return;
  if (paid) {
    const settlement = await settleRequestPayment(payment.bookingId, {
      paymentId: payment.id,
      transactionId,
    });
    if (settlement !== "not_settled") return settlement;

    {
      if (
        payment.walletReservationTxId &&
        payment.walletStatus === "reserved"
      ) {
        await releaseReservation(payment.walletReservationTxId, {
          description: `Released — booking already settled (duplicate payment ${payment.id})`,
          paymentId: payment.id,
          bookingId: payment.bookingId,
        });
      }
      let gatewayRefunded = false;
      if (payment.gatewayAmountMinor > BigInt(0) && payment.kashierOrderId) {
        const { refundKashierPayment } = await import("@/lib/payments/kashier");
        const refund = await refundKashierPayment(
          payment.kashierOrderId,
          fromMinor(payment.gatewayAmountMinor),
          "Duplicate payment — booking already settled",
        );
        gatewayRefunded = refund.status === "succeeded";
      }
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          overallStatus: "cancelled",
          walletStatus:
            payment.walletAmountMinor > BigInt(0) ? "released" : "none",
          gatewayStatus:
            payment.gatewayAmountMinor > BigInt(0)
              ? gatewayRefunded
                ? "refunded"
                : "success"
              : "none",
        },
      });
      await appendPaymentTimeline(prisma, payment.id, {
        event: "duplicate_settlement_prevented",
        detail: gatewayRefunded
          ? "wallet released, gateway refunded"
          : payment.gatewayAmountMinor > BigInt(0)
            ? "wallet released, gateway refund FAILED — manual action required"
            : "wallet released",
      });
      await createNotification({
        userId: payment.userId,
        type: "payment_failed",
        title: "Payment issue",
        body: "This booking was already paid by another request. Any charge has been reversed.",
        data: {
          bookingId: payment.bookingId,
          paymentId: payment.id,
        },
      });
      return "not_settled";
    }
  }

  // Failed / cancelled
  if (payment.walletReservationTxId && payment.walletStatus === "reserved") {
    await releaseReservation(payment.walletReservationTxId, {
      description: `Released — Kashier failed for booking ${payment.bookingId}`,
      paymentId: payment.id,
      bookingId: payment.bookingId,
    });
  }
  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      gatewayStatus: "failed",
      walletStatus:
        payment.walletAmountMinor > BigInt(0)
          ? "released"
          : payment.walletStatus,
      overallStatus: "failed",
    },
  });
  await appendPaymentTimeline(prisma, payment.id, {
    event: "kashier_failed",
    detail: transactionId,
  });
  await prisma.request.updateMany({
    where: { id: payment.bookingId, paymentStatus: "pending" },
    data: { paymentStatus: "failed" },
  });
  await createNotification({
    userId: payment.userId,
    type: "payment_failed",
    title: "Payment issue",
    body: "We couldn’t confirm your payment. You can try again from your requests page.",
    data: {
      bookingId: payment.bookingId,
      paymentId: payment.id,
    },
  });
}
