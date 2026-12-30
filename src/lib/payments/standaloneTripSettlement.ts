import type { PaymentOverallStatus } from "@prisma/client";
import { withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import {
  addUniqueString,
  appendPaymentTimeline,
  isPrismaUniqueViolation,
} from "@/lib/repositories/ledger.repo";
import { captureReservation, releaseReservation } from "@/lib/wallet/wallet";
import {
  ACTIVE_PAYMENT_STATUSES,
  isInFlightPaymentStatus,
  runStandaloneSettlementSteps,
  runStandalonePaymentFailure,
} from "@/lib/payments/settlementAttempt";

type SettlementResult =
  | "settled"
  | "already_paid"
  | "blocked"
  | "missing"
  | "capture_failed";
type FailureResult = "failed" | "ignored" | "missing";

class ReservationCaptureFailed extends Error {}

const ACTIVE_STATUS_ENUMS = ACTIVE_PAYMENT_STATUSES as PaymentOverallStatus[];

export async function settleStandaloneTripPayment(
  tripId: string,
  paymentId: string,
  transactionId?: string,
): Promise<SettlementResult> {
  if (!isValidEntityId(tripId) || !isValidEntityId(paymentId)) {
    return "missing";
  }

  try {
    return await withTx(async (tx) => {
      const payment = await tx.payment.findFirst({
        where: {
          id: paymentId,
          bookingId: tripId,
          overallStatus: { in: ACTIVE_STATUS_ENUMS },
        },
      });

      if (!payment) {
        const current = await tx.payment.findUnique({
          where: { id: paymentId },
          select: { overallStatus: true },
        });
        return current?.overallStatus === "paid" ? "already_paid" : "missing";
      }

      const trip = await tx.trip.findFirst({
        where: { id: tripId, requestId: null },
      });
      if (!trip) return "missing";

      if (trip.paymentStatus === "paid") {
        const sameAttempt =
          (trip.settlementPaymentId ?? "") === payment.id ||
          (!trip.settlementPaymentId &&
            ((payment.kashierOrderId &&
              payment.kashierOrderId === trip.kashierOrderId) ||
              (payment.kashierSessionId &&
                payment.kashierSessionId === trip.kashierSessionId) ||
              (payment.createdAt &&
                trip.paidAt &&
                payment.createdAt <= trip.paidAt)));
        if (trip.status !== "submitted" || !sameAttempt) {
          return "blocked";
        }
      } else {
        const nextTxIds = addUniqueString(
          trip.kashierTransactionIds,
          transactionId,
        );
        const claimed = await tx.trip.updateMany({
          where: {
            id: tripId,
            requestId: null,
            paymentStatus: { in: ["pending", "failed"] },
            status: { in: ["pending_payment", "approved"] },
          },
          data: {
            paymentStatus: "paid",
            status: "submitted",
            paidAt: new Date(),
            settlementPaymentId: payment.id,
            ...(payment.kashierSessionId
              ? { kashierSessionId: payment.kashierSessionId }
              : {}),
            ...(payment.kashierOrderId
              ? { kashierOrderId: payment.kashierOrderId }
              : {}),
            ...(transactionId ? { kashierTransactionIds: nextTxIds } : {}),
          },
        });
        if (claimed.count !== 1) {
          return ["cancelled", "time_out", "rejected"].includes(trip.status)
            ? "blocked"
            : "missing";
        }
      }

      await runStandaloneSettlementSteps({
        captureWallet: async () => {
          if (
            !payment.walletReservationTxId ||
            payment.walletAmountMinor <= BigInt(0)
          ) {
            return;
          }
          const captured = await captureReservation(
            payment.walletReservationTxId,
            {
              description: `Payment for trip ${tripId}`,
              paymentId: payment.id,
              bookingId: tripId,
              tx,
            },
          );
          if (captured === null) throw new ReservationCaptureFailed();
        },
        markPaymentPaid: async () => {
          const paymentUpdate = await tx.payment.updateMany({
            where: {
              id: payment.id,
              overallStatus: { in: ACTIVE_STATUS_ENUMS },
            },
            data: {
              gatewayStatus:
                payment.gatewayAmountMinor > BigInt(0)
                  ? "success"
                  : payment.gatewayStatus,
              walletStatus:
                payment.walletAmountMinor > BigInt(0)
                  ? "captured"
                  : payment.walletStatus,
              overallStatus: "paid",
              paidAt: new Date(),
            },
          });
          if (paymentUpdate.count !== 1) {
            throw new Error("Payment attempt changed during Trip settlement.");
          }
          await appendPaymentTimeline(tx, payment.id, {
            event: "trip_paid",
            ...(transactionId ? { detail: transactionId } : {}),
          });
        },
        writeGatewayLedger: async () => {
          if (payment.gatewayAmountMinor <= BigInt(0)) return;
          const existing = await tx.walletTransaction.findFirst({
            where: {
              paymentId: payment.id,
              tripId: trip.id,
              type: "kashier_payment",
            },
          });
          if (existing) {
            if (transactionId) {
              await tx.walletTransaction.update({
                where: { id: existing.id },
                data: {
                  kashierTransactionIds: addUniqueString(
                    existing.kashierTransactionIds,
                    transactionId,
                  ),
                },
              });
            }
            return;
          }
          try {
            await tx.walletTransaction.create({
              data: {
                id: newEntityId(),
                userId: payment.userId,
                type: "kashier_payment",
                amountMinor: payment.gatewayAmountMinor,
                status: "completed",
                description: `Card payment for trip ${tripId}`,
                paymentId: payment.id,
                bookingId: trip.id,
                tripId: trip.id,
                kashierSessionId: payment.kashierSessionId,
                kashierOrderId: payment.kashierOrderId,
                kashierTransactionIds: transactionId ? [transactionId] : [],
              },
            });
          } catch (err) {
            if (!isPrismaUniqueViolation(err)) throw err;
          }
        },
      });

      return "settled";
    });
  } catch (error) {
    if (error instanceof ReservationCaptureFailed) return "capture_failed";
    throw error;
  }
}

export async function failStandaloneTripPayment(
  tripId: string,
  paymentId: string,
  outcome: string,
): Promise<FailureResult> {
  if (!isValidEntityId(tripId) || !isValidEntityId(paymentId)) {
    return "missing";
  }

  let warnDetail: string | null = null;
  const result = await withTx(async (tx) => {
    warnDetail = null;
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, bookingId: tripId },
    });
    if (!payment) return "missing" as FailureResult;

    const trip = await tx.trip.findFirst({
      where: { id: tripId, requestId: null },
      select: {
        paymentStatus: true,
        status: true,
        kashierTransactionIds: true,
      },
    });
    if (!trip) return "missing" as FailureResult;

    return runStandalonePaymentFailure({
      paymentInFlight: isInFlightPaymentStatus(payment.overallStatus),
      tripStatus: trip.status,
      tripPaymentStatus: trip.paymentStatus,
      markPaymentFailed: async () => {
        const failed = await tx.payment.updateMany({
          where: {
            id: payment.id,
            overallStatus: { in: ACTIVE_STATUS_ENUMS },
          },
          data: {
            gatewayStatus: "failed",
            walletStatus:
              payment.walletAmountMinor > BigInt(0)
                ? "released"
                : payment.walletStatus,
            overallStatus: "failed",
          },
        });
        if (failed.count !== 1) return false;
        await appendPaymentTimeline(tx, payment.id, {
          event: "kashier_failed",
          detail: outcome,
          meta: { paymentId, outcome },
        });
        return true;
      },
      releaseWallet: async () => {
        if (
          !payment.walletReservationTxId ||
          payment.walletStatus !== "reserved"
        ) {
          return;
        }
        const released = await releaseReservation(
          payment.walletReservationTxId,
          {
            description: `Released — Kashier failure for trip ${tripId}`,
            paymentId,
            bookingId: tripId,
            tx,
          },
        );
        if (!released) {
          throw new Error(
            `Could not release wallet reservation for failed Payment ${paymentId}.`,
          );
        }
      },
      hasOtherInFlightPayment: async () => {
        const other = await tx.payment.findFirst({
          where: {
            bookingId: tripId,
            id: { not: payment.id },
            overallStatus: { in: ACTIVE_STATUS_ENUMS },
          },
          select: { id: true },
        });
        return Boolean(other);
      },
      markTripFailed: async () => {
        await tx.trip.updateMany({
          where: {
            id: tripId,
            requestId: null,
            paymentStatus: { in: ["pending", "failed"] },
            status: { in: ["pending_payment", "approved"] },
          },
          data: {
            paymentStatus: "failed",
            ...(outcome
              ? {
                  kashierTransactionIds: addUniqueString(
                    trip.kashierTransactionIds,
                    outcome,
                  ),
                }
              : {}),
          },
        });
      },
      recordIgnored: async () => {
        warnDetail = `Ignored failure for Payment ${paymentId} (${outcome}) while Trip was ${trip.paymentStatus}/${trip.status} and payment status was ${payment.overallStatus}.`;
        await appendPaymentTimeline(tx, payment.id, {
          event: "late_kashier_failure_ignored",
          detail: outcome,
          meta: { paymentId, outcome },
        });
      },
    });
  });

  if (warnDetail) console.warn(`[Payment] ${warnDetail}`);
  return result;
}
