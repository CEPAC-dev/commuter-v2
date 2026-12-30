import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  appendPaymentTimeline,
  findPaymentWithTimeline,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { reconcileKashierRefund } from "@/lib/payments/kashierRefundReconciliation";
import {
  queryKashierRefundTransaction,
  queryKashierRefundsForOrder,
} from "@/lib/payments/kashier";
import { resolvePayableBooking } from "@/lib/payments/resolveBooking";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const REFUND_RECONCILIATION_GRACE_MS = 5 * 60_000;
const REFUND_LOCK_STALE_MS = 5 * 60_000;

interface TripAdminRefundJson {
  paymentId?: string;
  status?: string;
  refundAmountEgp?: number;
  gatewayRefundAmountEgp?: number;
  kashierRefundId?: string;
  refundedAt?: string | Date;
  failureReason?: string;
}

function asAdminRefund(val: Prisma.JsonValue | null): TripAdminRefundJson | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as unknown as TripAdminRefundJson;
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_REFUND);
  if (!auth.authorized) return auth.response;

  let paymentId: string;
  try {
    const body = await req.json();
    paymentId = body.paymentId;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!paymentId || !isValidEntityId(paymentId))
    return NextResponse.json({ error: "Invalid paymentId" }, { status: 400 });

  const payment = await findPaymentWithTimeline(paymentId);
  if (!payment)
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });

  const payableBooking = await resolvePayableBooking(payment.bookingId);
  if (!payableBooking)
    return NextResponse.json(
      { error: "Payment booking not found" },
      { status: 404 },
    );

  if (payment.refundLockToken && payment.refundLockAcquiredAt) {
    if (
      Date.now() - payment.refundLockAcquiredAt.getTime() <
      REFUND_LOCK_STALE_MS
    ) {
      return NextResponse.json(
        { error: "A refund is currently being processed" },
        { status: 409 },
      );
    }
    await prisma.payment.updateMany({
      where: { id: payment.id, refundLockToken: payment.refundLockToken },
      data: { refundLockToken: null, refundLockAcquiredAt: null },
    });
  }

  const timeline = payment.timeline;
  const successfulEvents = timeline.filter((entry) =>
    [
      "kashier_refund_webhook_success",
      "kashier_refund_webhook_succeeded",
      "kashier_refund_webhook_refunded",
      "kashier_refund_webhook_complete",
      "kashier_refund_webhook_completed",
    ].includes(entry.event),
  );
  let reconciled = 0;
  let alreadyRecorded = 0;
  for (const entry of successfulEvents) {
    const match = entry.detail?.match(/^(\d+(?:\.\d+)?) EGP ref (.+)$/);
    if (!match) continue;
    const result = await reconcileKashierRefund(
      payment.id,
      Number(match[1]),
      match[2],
      payment.kashierOrderId ?? null,
    );
    if (result.alreadyRecorded) alreadyRecorded += 1;
    else reconciled += 1;
  }

  const scopedTrips = await prisma.trip.findMany({
    where:
      payableBooking.kind === "trip"
        ? { id: payment.bookingId, requestId: null }
        : { requestId: payment.bookingId },
    select: { id: true, priceMinor: true, adminRefund: true },
  });

  const unresolvedTrips = scopedTrips
    .map((t) => ({
      id: t.id,
      priceEgp: fromMinor(t.priceMinor),
      rawAdminRefund: t.adminRefund,
      adminRefund: asAdminRefund(t.adminRefund),
    }))
    .filter((t) => {
      const ar = t.adminRefund;
      if (!ar || String(ar.paymentId ?? "") !== payment.id) return false;
      const gw = Number(ar.gatewayRefundAmountEgp ?? 0);
      const fr = String(ar.failureReason ?? "");
      return (
        (ar.status === "processing" && gw > 0) ||
        /existing refund reference|outcome is unconfirmed/i.test(fr) ||
        (ar.status === "failed" && gw > 0 && /Kashier/i.test(fr))
      );
    });

  let providerChecked = 0;
  let providerUnavailable = 0;
  let retryReady = 0;
  let amountMismatch = 0;
  let historicalReference = 0;
  let ambiguousReference = 0;

  async function markTripRefundRetryable(
    tripId: string,
    failureReason: string,
  ) {
    const latest = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { adminRefund: true },
    });
    const ar = asAdminRefund(latest?.adminRefund ?? null);
    if (!ar || !["processing", "failed"].includes(String(ar.status ?? ""))) {
      return;
    }
    await prisma.trip.update({
      where: { id: tripId },
      data: {
        adminRefund: mergeJsonRecord(latest?.adminRefund, {
          status: "failed",
          failureReason,
          retryAllowed: true,
        }),
      },
    });
  }

  for (const trip of unresolvedTrips) {
    const expectedAmount =
      trip.adminRefund?.gatewayRefundAmountEgp ??
      Math.max(0, trip.priceEgp - (trip.adminRefund?.refundAmountEgp ?? 0));
    const attemptAt =
      trip.adminRefund?.refundedAt ?? payment.lastRefundAttemptAt ?? null;
    const referenceFromTimeline = timeline
      .filter((entry) => entry.event === "kashier_refund_duplicate_reference")
      .flatMap((entry) => {
        const match = entry.detail?.match(
          /^(\d+(?:\.\d+)?) EGP — Kashier returned already-recorded ref ([^;]+)/,
        );
        if (
          !match ||
          (attemptAt &&
            new Date(entry.at).getTime() <
              new Date(attemptAt).getTime() - 10_000)
        ) {
          return [];
        }
        return [
          {
            amountEgp: Number(match[1]),
            refundId: match[2],
            at: new Date(entry.at).getTime(),
          },
        ];
      })
      .filter((entry) => entry.amountEgp === expectedAmount)
      .sort((left, right) => right.at - left.at)[0];

    const refundId =
      trip.adminRefund?.kashierRefundId ?? referenceFromTimeline?.refundId;
    if (expectedAmount <= 0) continue;

    const attemptIsRecent =
      attemptAt != null &&
      Date.now() - new Date(attemptAt).getTime() <
        REFUND_RECONCILIATION_GRACE_MS;

    if (!refundId) {
      if (!payment.kashierOrderId) continue;
      const orderLookup = await queryKashierRefundsForOrder(
        payment.kashierOrderId,
      );
      if (orderLookup.status === "unavailable") {
        providerUnavailable += 1;
        continue;
      }
      providerChecked += 1;
      if (orderLookup.status === "not_found") {
        if (!attemptIsRecent) {
          await markTripRefundRetryable(
            trip.id,
            "Kashier confirms no successful refund for this order and attempt",
          );
          retryReady += 1;
        }
        continue;
      }

      const sameAttempt = orderLookup.transactions.filter(
        (transaction) =>
          transaction.amountEgp === expectedAmount &&
          transaction.transactionStatus === "approved" &&
          transaction.date != null &&
          attemptAt != null &&
          transaction.date.getTime() >= new Date(attemptAt).getTime() - 10_000,
      );
      if (sameAttempt.length > 1) {
        ambiguousReference += 1;
        continue;
      }

      if (sameAttempt.length === 1) {
        const transaction = sameAttempt[0];
        await reconcileKashierRefund(
          payment.id,
          transaction.amountEgp!,
          transaction.transactionId,
          payment.kashierOrderId,
        );
        reconciled += 1;
        continue;
      }

      const sameAttemptAmountMismatch = orderLookup.transactions.some(
        (transaction) =>
          transaction.transactionStatus === "approved" &&
          transaction.amountEgp != null &&
          transaction.amountEgp !== expectedAmount &&
          transaction.date != null &&
          attemptAt != null &&
          transaction.date.getTime() >= new Date(attemptAt).getTime() - 10_000,
      );
      if (sameAttemptAmountMismatch) {
        amountMismatch += 1;
        continue;
      }

      const sameAttemptFailed = orderLookup.transactions.some(
        (transaction) =>
          transaction.amountEgp === expectedAmount &&
          transaction.transactionStatus === "failed" &&
          transaction.date != null &&
          attemptAt != null &&
          transaction.date.getTime() >= new Date(attemptAt).getTime() - 10_000,
      );
      if (sameAttemptFailed && !attemptIsRecent) {
        await markTripRefundRetryable(
          trip.id,
          "Kashier confirms this refund attempt failed",
        );
        retryReady += 1;
      }
      continue;
    }

    const existingConfirmedRefund = await prisma.walletTransaction.findFirst({
      where: {
        paymentId: payment.id,
        type: "payment_refund_partial",
        status: "completed",
        amountMinor: toMinor(expectedAmount),
        kashierTransactionIds: { has: refundId },
      },
      select: { id: true },
    });
    if (
      existingConfirmedRefund &&
      referenceFromTimeline?.refundId === refundId
    ) {
      await markTripRefundRetryable(
        trip.id,
        `Kashier returned ${refundId}, which is already recorded for an earlier refund. This attempt did not refund this trip; it is safe to retry.`,
      );
      const eventAlreadyRecorded = timeline.some(
        (entry) =>
          entry.event === "refund_retry_enabled_duplicate_reference" &&
          entry.detail?.includes(refundId),
      );
      if (!eventAlreadyRecorded) {
        await appendPaymentTimeline(prisma, payment.id, {
          event: "refund_retry_enabled_duplicate_reference",
          detail: `Trip ${trip.id} returned previously recorded Kashier refund ref ${refundId}; no additional refund was counted.`,
          actor: "admin",
        });
      }
      retryReady += 1;
      continue;
    }

    const lookup = await queryKashierRefundTransaction(refundId, payment.id);
    if (lookup.status === "unavailable") {
      providerUnavailable += 1;
      continue;
    }
    providerChecked += 1;

    if (
      lookup.status === "found" &&
      lookup.transactionStatus === "approved" &&
      lookup.amountEgp != null
    ) {
      const belongsToCurrentAttempt =
        lookup.date != null &&
        attemptAt != null &&
        lookup.date.getTime() >= new Date(attemptAt).getTime();
      if (lookup.amountEgp !== expectedAmount) amountMismatch += 1;
      await reconcileKashierRefund(
        payment.id,
        lookup.amountEgp,
        lookup.transactionId,
        payment.kashierOrderId ?? null,
        { associateTrip: belongsToCurrentAttempt },
      );
      reconciled += 1;
      if (!belongsToCurrentAttempt) historicalReference += 1;
      continue;
    }

    if (
      !attemptIsRecent &&
      (lookup.status === "not_found" ||
        (lookup.status === "found" && lookup.transactionStatus === "failed"))
    ) {
      await markTripRefundRetryable(
        trip.id,
        "Kashier confirms no successful refund for this reference",
      );
      retryReady += 1;
    }
  }

  return NextResponse.json({
    ok: true,
    reconciled,
    alreadyRecorded,
    checked: successfulEvents.length,
    providerChecked,
    retryReady,
    amountMismatch,
    historicalReference,
    ambiguousReference,
    providerUnavailable,
  });
}
