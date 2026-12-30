import "server-only";
import type { Payment, PaymentOverallStatus } from "@prisma/client";
import { withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import {
  addUniqueString,
  appendPaymentTimeline,
  isPrismaUniqueViolation,
} from "@/lib/repositories/ledger.repo";
import { captureReservation } from "@/lib/wallet/wallet";
import { SETTLEMENT_BLOCKED_STATUSES } from "@/lib/pendingRequestHardening";
import { ACTIVE_PAYMENT_STATUSES } from "@/lib/payments/settlementAttempt";
import { runRequestSettlementWith } from "@/lib/payments/requestSettlementFlow";

export type RequestSettlementResult =
  | "settled"
  | "already_settled"
  | "not_settled"
  | "capture_failed";

export async function settleRequestPayment(
  requestId: string,
  options: {
    paymentId?: string;
    transactionId?: string;
    allowClosedPayment?: boolean;
    requireAmountMatch?: boolean;
  } = {},
): Promise<RequestSettlementResult> {
  if (
    !isValidEntityId(requestId) ||
    (options.paymentId && !isValidEntityId(options.paymentId))
  ) {
    return "not_settled";
  }

  const paymentStatuses = (
    options.allowClosedPayment
      ? [...ACTIVE_PAYMENT_STATUSES, "failed", "cancelled"]
      : ACTIVE_PAYMENT_STATUSES
  ) as PaymentOverallStatus[];

  let payment: Payment | null = null;
  let requestUserId: string | null = null;
  let paidAmountEgp: number | null = null;
  let activeTx: TxClient | null = null;
  const settlementAmountMismatch: {
    value: { paid: number; expected: number } | null;
  } = { value: null };

  const result = await runRequestSettlementWith(
    {
      withTransaction: (work) =>
        withTx(async (tx) => {
          activeTx = tx;
          try {
            return await work();
          } finally {
            activeTx = null;
          }
        }),
      async isAlreadySettled() {
        const tx = activeTx!;
        const request = await tx.request.findUnique({
          where: { id: requestId },
          select: { paymentStatus: true, userId: true },
        });
        requestUserId = request?.userId ?? null;
        if (!request || request.paymentStatus !== "paid") return false;
        if (!options.paymentId) return true;
        const currentPayment = await tx.payment.findUnique({
          where: { id: options.paymentId },
          select: { overallStatus: true },
        });
        return currentPayment?.overallStatus === "paid";
      },
      async claimRequest() {
        const tx = activeTx!;
        settlementAmountMismatch.value = null;
        if (options.paymentId) {
          payment = await tx.payment.findFirst({
            where: {
              id: options.paymentId,
              bookingId: requestId,
              overallStatus: { in: paymentStatuses },
            },
          });
          if (!payment) return false;
          requestUserId = payment.userId;
          paidAmountEgp = fromMinor(payment.totalMinor);
          if (options.requireAmountMatch) {
            const remainingTrips = await tx.trip.findMany({
              where: {
                requestId,
                status: { not: "cancelled" },
              },
              select: { priceMinor: true },
            });
            const expectedAmountEgp = remainingTrips.reduce(
              (total, trip) => total + fromMinor(trip.priceMinor),
              0,
            );
            if (paidAmountEgp !== expectedAmountEgp) return false;
          }
        }

        const blockedStatuses = Array.from(
          new Set([
            ...SETTLEMENT_BLOCKED_STATUSES,
            "waiting_list",
            "rejected",
            "cancelled",
            "time_out",
          ]),
        );

        const claimed = await tx.request.updateMany({
          where: {
            id: requestId,
            paymentStatus: { in: ["pending", "failed"] },
            status: { notIn: blockedStatuses },
          },
          data: {
            paymentStatus: "paid",
            status: "submitted",
            paidAt: new Date(),
          },
        });
        if (claimed.count !== 1) return false;

        const updatedReq = await tx.request.findUnique({
          where: { id: requestId },
          select: { id: true, userId: true, amountMinor: true },
        });
        if (!updatedReq) return false;
        requestUserId = updatedReq.userId;
        if (paidAmountEgp === null) {
          paidAmountEgp = fromMinor(updatedReq.amountMinor);
        }
        return true;
      },
      async updateChildren() {
        const tx = activeTx!;
        const remainingTrips = await tx.trip.findMany({
          where: {
            requestId,
            status: { not: "cancelled" },
          },
          select: { priceMinor: true },
        });
        const expectedAmountEgp = remainingTrips.reduce(
          (total, trip) => total + fromMinor(trip.priceMinor),
          0,
        );
        if (paidAmountEgp !== null && paidAmountEgp !== expectedAmountEgp) {
          settlementAmountMismatch.value = {
            paid: paidAmountEgp,
            expected: expectedAmountEgp,
          };
        }
        await tx.trip.updateMany({
          where: {
            requestId,
            status: { not: "cancelled" },
          },
          data: { paymentStatus: "paid" },
        });
        await tx.trip.updateMany({
          where: {
            requestId,
            status: "pending_payment",
          },
          data: { status: "submitted" },
        });
      },
      ...(options.paymentId
        ? {
            async captureWallet() {
              const tx = activeTx!;
              if (!payment || !options.paymentId) {
                throw new Error("Request Payment was not loaded.");
              }
              if (payment.walletAmountMinor <= BigInt(0)) return 0;
              if (!payment.walletReservationTxId) return null;
              return captureReservation(payment.walletReservationTxId, {
                description: `Payment for booking ${requestId}`,
                paymentId: options.paymentId,
                bookingId: requestId,
                tx,
              });
            },
            async finalizePayment() {
              const tx = activeTx!;
              if (!payment || !options.paymentId) {
                throw new Error("Request Payment was not loaded.");
              }
              const paymentUpdate = await tx.payment.updateMany({
                where: {
                  id: options.paymentId,
                  overallStatus: { in: paymentStatuses },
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
                throw new Error(
                  "Payment attempt changed during Request settlement.",
                );
              }
              await appendPaymentTimeline(tx, options.paymentId, {
                event: "request_paid",
                ...(options.transactionId
                  ? { detail: options.transactionId }
                  : {}),
              });

              if (payment.gatewayAmountMinor > BigInt(0)) {
                const existing = await tx.walletTransaction.findFirst({
                  where: {
                    paymentId: options.paymentId,
                    type: "kashier_payment",
                  },
                });
                if (existing) {
                  if (options.transactionId) {
                    await tx.walletTransaction.update({
                      where: { id: existing.id },
                      data: {
                        kashierTransactionIds: addUniqueString(
                          existing.kashierTransactionIds,
                          options.transactionId,
                        ),
                      },
                    });
                  }
                } else {
                  try {
                    await tx.walletTransaction.create({
                      data: {
                        id: newEntityId(),
                        userId: payment.userId,
                        type: "kashier_payment",
                        amountMinor: payment.gatewayAmountMinor,
                        status: "completed",
                        description: `Card payment via Kashier for booking ${requestId}`,
                        paymentId: options.paymentId,
                        bookingId: requestId,
                        kashierSessionId: payment.kashierSessionId,
                        kashierOrderId: payment.kashierOrderId,
                        kashierTransactionIds: options.transactionId
                          ? [options.transactionId]
                          : [],
                      },
                    });
                  } catch (err) {
                    if (!isPrismaUniqueViolation(err)) throw err;
                  }
                }
              }
            },
          }
        : {}),
      ...(options.transactionId
        ? {
            async recordWebhookEvent() {
              const tx = activeTx!;
              const reqRow = await tx.request.findUnique({
                where: { id: requestId },
                select: { kashierTransactionIds: true },
              });
              if (reqRow) {
                await tx.request.update({
                  where: { id: requestId },
                  data: {
                    kashierTransactionIds: addUniqueString(
                      reqRow.kashierTransactionIds,
                      options.transactionId,
                    ),
                  },
                });
              }
              if (options.paymentId) {
                const payRow = await tx.payment.findUnique({
                  where: { id: options.paymentId },
                  select: { kashierTransactionIds: true },
                });
                if (payRow) {
                  await tx.payment.update({
                    where: { id: options.paymentId },
                    data: {
                      kashierTransactionIds: addUniqueString(
                        payRow.kashierTransactionIds,
                        options.transactionId,
                      ),
                    },
                  });
                }
              }
            },
          }
        : {}),
    },
    options.transactionId,
  );

  const amountMismatch = settlementAmountMismatch.value;
  if (result === "settled" && amountMismatch) {
    console.info(
      JSON.stringify({
        tag: "[multiday]",
        event: "settlement_amount_mismatch",
        requestId,
        paid: amountMismatch.paid,
        expected: amountMismatch.expected,
      }),
    );
  }

  if (result === "settled" && requestUserId) {
    const { createNotification } = await import(
      "@/lib/notifications/createNotification"
    );
    try {
      await createNotification({
        userId: requestUserId,
        type: "payment_paid",
        title: "Payment completed",
        body: "Your booking payment was successful.",
        data: {
          bookingId: requestId,
          ...(options.paymentId ? { paymentId: options.paymentId } : {}),
        },
      });
    } catch (error) {
      console.error(
        `[Payment] Request settlement notification failed for ${requestId}:`,
        error,
      );
    }
  }

  return result;
}
