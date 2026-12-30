import "server-only";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import {
  addUniqueString,
  appendPaymentTimeline,
} from "@/lib/repositories/ledger.repo";
import { notifyAdminsOfRequestPaymentIssue } from "@/lib/notifications/adminActivity";
import { settleRequestPayment } from "@/lib/payments/requestSettlement";
import {
  recoverPaidRequestPayment,
  type RequestPaymentRecoveryIssue,
} from "@/lib/payments/requestPaymentRecoveryDecision";

const ISSUE_LABELS: Record<RequestPaymentRecoveryIssue, string> = {
  request_not_found: "Request record was not found",
  request_cancelled: "Request was cancelled",
  request_expired: "Request expired",
  request_already_paid: "Request was already paid by another payment",
  request_not_payable: "Request is not in a payable state",
  payment_not_recoverable: "Payment is in a non-recoverable state",
  late_payment_amount_mismatch:
    "Closed Payment amount differs from remaining trip total",
  wallet_reservation_released: "Wallet reservation was already released",
  amount_mismatch: "Payment amount differs from remaining trip total",
  settlement_not_applied: "Payment settlement did not apply",
};

const ACTIVE_PAYMENT_STATUSES = new Set([
  "created",
  "wallet_reserved",
  "kashier_pending",
]);

export async function handlePaidRequestPayment(input: {
  paymentId: string;
  transactionId?: string;
}) {
  if (!isValidEntityId(input.paymentId)) {
    return "manual_review" as const;
  }

  const paymentRow = await prisma.payment.findUnique({
    where: { id: input.paymentId },
    select: {
      id: true,
      bookingId: true,
      overallStatus: true,
      totalMinor: true,
      walletAmountMinor: true,
      walletStatus: true,
      kashierTransactionIds: true,
    },
  });
  if (!paymentRow) return "manual_review" as const;

  const payment = {
    _id: paymentRow.id,
    bookingId: paymentRow.bookingId,
    overallStatus: paymentRow.overallStatus,
    totalEgp: fromMinor(paymentRow.totalMinor),
    walletAmountEgp: fromMinor(paymentRow.walletAmountMinor),
    walletStatus: paymentRow.walletStatus,
  };

  const [request, remainingTrips] = await Promise.all([
    prisma.request.findUnique({
      where: { id: paymentRow.bookingId },
      select: { status: true, paymentStatus: true },
    }),
    prisma.trip.findMany({
      where: {
        requestId: paymentRow.bookingId,
        status: { not: "cancelled" },
      },
      select: { priceMinor: true },
    }),
  ]);
  const expectedAmountEgp = remainingTrips.reduce(
    (total, trip) => total + fromMinor(trip.priceMinor),
    0,
  );

  return recoverPaidRequestPayment(
    {
      request,
      payment,
      expectedAmountEgp,
    },
    {
      settle: () =>
        settleRequestPayment(paymentRow.bookingId, {
          paymentId: paymentRow.id,
          transactionId: input.transactionId,
          allowClosedPayment: true,
          requireAmountMatch: !ACTIVE_PAYMENT_STATUSES.has(
            paymentRow.overallStatus,
          ),
        }),
      async getExpectedAmountEgp() {
        const currentTrips = await prisma.trip.findMany({
          where: {
            requestId: paymentRow.bookingId,
            status: { not: "cancelled" },
          },
          select: { priceMinor: true },
        });
        return currentTrips.reduce(
          (total, trip) => total + fromMinor(trip.priceMinor),
          0,
        );
      },
      async recordIssue(issue) {
        const event = issue.manualReview
          ? "request_payment_manual_review"
          : "request_payment_amount_mismatch";
        const recoveryKey =
          input.transactionId ??
          `${issue.issue}:${issue.paidAmountEgp}:${issue.expectedAmountEgp}`;

        const recorded = await withTx(async (tx) => {
          const dupRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id
            FROM public.payment_timeline_events
            WHERE payment_id = ${paymentRow.id}
              AND event = ${event}
              AND meta->>'recoveryKey' = ${recoveryKey}
            LIMIT 1
          `;
          if (dupRows.length > 0) return false;

          const latestPay = await tx.payment.findUnique({
            where: { id: paymentRow.id },
            select: { kashierTransactionIds: true },
          });
          await tx.payment.update({
            where: { id: paymentRow.id },
            data: {
              gatewayStatus: "success",
              ...(input.transactionId
                ? {
                    kashierTransactionIds: addUniqueString(
                      latestPay?.kashierTransactionIds,
                      input.transactionId,
                    ),
                  }
                : {}),
            },
          });

          await appendPaymentTimeline(tx, paymentRow.id, {
            event,
            detail: `Request ${paymentRow.bookingId}; paid ${issue.paidAmountEgp} EGP; expected ${issue.expectedAmountEgp} EGP; ${ISSUE_LABELS[issue.issue]}.`,
            actor: "kashier",
            meta: {
              requestId: paymentRow.bookingId,
              paidAmountEgp: issue.paidAmountEgp,
              expectedAmountEgp: issue.expectedAmountEgp,
              reason: ISSUE_LABELS[issue.issue],
              recoveryKey,
            },
          });
          return true;
        });

        if (recorded) {
          await notifyAdminsOfRequestPaymentIssue({
            paymentId: paymentRow.id,
            requestId: paymentRow.bookingId,
            paidAmountEgp: issue.paidAmountEgp,
            expectedAmountEgp: issue.expectedAmountEgp,
            reason: issue.issue,
          });
        }
      },
    },
  );
}
