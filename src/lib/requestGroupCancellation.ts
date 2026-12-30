import type { PaymentOverallStatus } from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { releasePromoForRequest } from "@/lib/promoCode";
import { verifyAndSettleBooking } from "@/lib/payments/kashier";
import { verifyExpiredRequestPayments as verifyExpiredRequestPaymentList } from "@/lib/payments/sessionTiming";
import {
  cancelRequestDayWith,
  cancelWholeRequestWith,
  RequestGroupCancellationError,
  type RequestGroupCancellationStore,
} from "./requestGroupCancellationCore.ts";

export {
  cancelRequestDayWith,
  cancelWholeRequestWith,
  RequestGroupCancellationError,
} from "./requestGroupCancellationCore.ts";

const ACTIVE_PAYMENT_STATUSES: PaymentOverallStatus[] = [
  "created",
  "wallet_reserved",
  "kashier_pending",
];

function resolveTxClient(candidate: unknown): TxClient | null {
  if (
    candidate &&
    typeof candidate === "object" &&
    "$queryRaw" in candidate &&
    "request" in candidate
  ) {
    return candidate as TxClient;
  }
  return null;
}

async function verifyExpiredPayments(requestId: string, userId: string) {
  const activePayments = await prisma.payment.findMany({
    where: {
      bookingId: requestId,
      overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
    },
    select: { id: true, createdAt: true },
  });

  await verifyExpiredRequestPaymentList(
    activePayments.map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
    })),
    new Date(),
    (paymentId) => verifyAndSettleBooking(requestId, userId, paymentId),
  );
}

function createPrismaStore(
  externalTx?: TxClient | null,
): RequestGroupCancellationStore<TxClient> {
  return {
    async withTransaction<TResult>(
      work: (tx: TxClient) => Promise<TResult>,
    ): Promise<TResult> {
      return externalTx ? work(externalTx) : withTx(work);
    },
    async getRequest(tx, requestId, userId) {
      const record = await tx.request.findFirst({
        where: { id: requestId, userId },
        select: {
          id: true,
          userId: true,
          status: true,
          paymentStatus: true,
          amountMinor: true,
          kashierSessionId: true,
          trips: { select: { id: true } },
        },
      });
      if (!record) return null;
      return {
        id: record.id,
        userId: record.userId,
        status: record.status,
        paymentStatus: record.paymentStatus,
        amountEgp: fromMinor(record.amountMinor),
        kashierSessionId: record.kashierSessionId ?? null,
        tripIds: record.trips.map((trip) => trip.id),
      };
    },
    async findTrips(tx, requestId) {
      const records = await tx.trip.findMany({
        where: { requestId },
        select: {
          id: true,
          status: true,
          paymentStatus: true,
          priceMinor: true,
          date: true,
        },
      });
      return records.map((trip) => ({
        id: trip.id,
        status: trip.status,
        paymentStatus: trip.paymentStatus,
        priceEgp: fromMinor(trip.priceMinor),
        date: trip.date,
      }));
    },
    async hasActivePayment(tx, requestId) {
      const found = await tx.payment.findFirst({
        where: {
          bookingId: requestId,
          overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
        },
        select: { id: true },
      });
      return Boolean(found);
    },
    async cancelTrip(tx, requestId, tripId, reason, now) {
      if (!isValidEntityId(tripId)) return false;
      const result = await tx.trip.updateMany({
        where: {
          id: tripId,
          requestId,
          status: { notIn: ["cancelled", "no_show"] },
          paymentStatus: { not: "paid" },
        },
        data: {
          status: "cancelled",
          cancelledBy: "passenger",
          cancelReason: reason,
          cancellation: {
            cancelledAt: now.toISOString(),
            tierLabel: "pre_payment",
            refundPercent: 0,
            penaltyPercent: 0,
            refundAmount: 0,
            retainedAmount: 0,
            refundStatus: "none",
            reason,
          },
          updatedAt: now,
        },
      });
      return result.count === 1;
    },
    async cancelRemainingTrips(tx, requestId, reason, now) {
      const result = await tx.trip.updateMany({
        where: {
          requestId,
          status: { notIn: ["cancelled", "no_show"] },
          paymentStatus: { not: "paid" },
        },
        data: {
          status: "cancelled",
          cancelledBy: "passenger",
          cancelReason: reason,
          cancellation: {
            cancelledAt: now.toISOString(),
            tierLabel: "pre_payment",
            refundPercent: 0,
            penaltyPercent: 0,
            refundAmount: 0,
            retainedAmount: 0,
            refundStatus: "none",
            reason,
          },
          updatedAt: now,
        },
      });
      return result.count;
    },
    async updateRequest(tx, requestId, userId, expected, update) {
      const result = await tx.request.updateMany({
        where: {
          id: requestId,
          userId,
          status: expected.status,
          paymentStatus: expected.paymentStatus,
          amountMinor: toMinor(expected.amountEgp),
        },
        data: {
          status: update.status,
          paymentStatus: update.paymentStatus,
          amountMinor: toMinor(update.amountEgp),
          kashierSessionId: update.kashierSessionId,
          updatedAt: new Date(),
        },
      });
      return result.count === 1;
    },
    releasePromos: (tx, requestId) => releasePromoForRequest(requestId, { tx }),
  };
}

function getPrismaStore(input: {
  requestId: string;
  userId: string;
  tx?: TxClient;
  session?: unknown;
}) {
  if (!isValidEntityId(input.requestId) || !isValidEntityId(input.userId)) {
    throw new RequestGroupCancellationError(
      "REQUEST_NOT_FOUND",
      "Request not found.",
    );
  }
  return createPrismaStore(input.tx ?? resolveTxClient(input.session));
}

export async function cancelRequestDay(input: {
  requestId: string;
  tripId: string;
  userId: string;
  reason?: string;
  tx?: TxClient;
  session?: unknown;
}) {
  const store = getPrismaStore(input);
  if (!input.tx && !resolveTxClient(input.session)) {
    await verifyExpiredPayments(input.requestId, input.userId);
  }
  return cancelRequestDayWith(store, input);
}

export async function cancelWholeRequest(input: {
  requestId: string;
  userId: string;
  reason?: string;
  tx?: TxClient;
  session?: unknown;
}) {
  const store = getPrismaStore(input);
  if (!input.tx && !resolveTxClient(input.session)) {
    await verifyExpiredPayments(input.requestId, input.userId);
  }
  return cancelWholeRequestWith(store, input);
}
