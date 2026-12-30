import type { PaymentOverallStatus, Prisma } from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { appendPaymentTimeline } from "@/lib/repositories/ledger.repo";
import {
  cancelStandaloneTripPayments as cancelStandaloneTripPaymentsWith,
  runStandaloneTripExpiry,
  type StandalonePaymentExpiryCandidate,
  type StandaloneTripExpiryCandidate,
  type StandaloneTripExpiryStore,
} from "@/lib/standaloneTripExpiry";
import { buildUnlinkedTripExpiryFilter } from "@/lib/pendingRequestHardening";
import { releaseReservation } from "@/lib/wallet/wallet";
import { releasePromoCodeUsageForTrip } from "@/lib/promoCode";
import { getCairoNowParts } from "@/lib/time/cairoTime";

const UNPAID_STATUSES = ["pending", "failed"] as const;
const ACTIVE_PAYMENT_STATUSES: PaymentOverallStatus[] = [
  "created",
  "wallet_reserved",
  "kashier_pending",
];
const RECENT_PAYMENT_MS = 30 * 60 * 1000;

class RecentPaymentFound extends Error {}

function userFilter(userId?: string): { userId?: string } {
  return userId ? { userId } : {};
}

async function expireTripInTransaction(input: {
  tx: TxClient;
  where: Prisma.TripWhereInput;
  tripId: string;
  userId?: string;
}): Promise<boolean> {
  const updated = await input.tx.trip.updateMany({
    where: input.where,
    data: { status: "time_out", paymentStatus: "expired" },
  });
  if (updated.count !== 1) return false;

  const recentSince = new Date(Date.now() - RECENT_PAYMENT_MS);
  const recentPayment = await input.tx.payment.findFirst({
    where: {
      bookingId: input.tripId,
      overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
      OR: [
        { createdAt: { gte: recentSince } },
        { updatedAt: { gte: recentSince } },
      ],
      ...userFilter(input.userId),
    },
    select: { id: true },
  });
  if (recentPayment) throw new RecentPaymentFound();

  await releasePromoCodeUsageForTrip(input.tripId, input.tx);
  return true;
}

interface TripCandidateRow {
  id: string;
  status: string;
  paymentStatus: string;
  date: string;
  pickupTime: string;
  createdAt: Date;
}

interface PaymentCandidateRow {
  id: string;
  bookingId: string;
  overallStatus: string;
  walletStatus: string;
  gatewayStatus: string;
  walletReservationTxId: string | null;
}

function mapTripCandidate(
  trip: TripCandidateRow,
): StandaloneTripExpiryCandidate {
  return {
    id: trip.id,
    status: trip.status,
    paymentStatus: trip.paymentStatus,
    date: trip.date,
    pickupTime: trip.pickupTime,
    createdAt: trip.createdAt,
  };
}

function mapPaymentCandidate(
  payment: PaymentCandidateRow,
): StandalonePaymentExpiryCandidate {
  return {
    id: payment.id,
    bookingId: payment.bookingId,
    overallStatus: payment.overallStatus,
    walletStatus: payment.walletStatus,
    gatewayStatus: payment.gatewayStatus,
    walletReservationTxId: payment.walletReservationTxId ?? null,
  };
}

function activeOrReservedPaymentWhere(): Prisma.PaymentWhereInput {
  return {
    OR: [
      { overallStatus: { in: ACTIVE_PAYMENT_STATUSES } },
      { overallStatus: "cancelled", walletStatus: "reserved" },
    ],
  };
}

async function runExpireTx(
  tripId: string,
  userId: string | undefined,
  where: Prisma.TripWhereInput,
): Promise<boolean> {
  if (!isValidEntityId(tripId)) return false;
  try {
    return await withTx((tx) =>
      expireTripInTransaction({ tx, tripId, userId, where }),
    );
  } catch (error) {
    if (error instanceof RecentPaymentFound) return false;
    throw error;
  }
}

const prismaExpiryStore: StandaloneTripExpiryStore = {
  async findPendingTripCandidates(cutoff, userId) {
    const trips = await prisma.trip.findMany({
      where: buildUnlinkedTripExpiryFilter("pending_payment", {
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        createdAt: { lte: cutoff },
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        date: true,
        pickupTime: true,
        createdAt: true,
      },
    });
    return trips.map(mapTripCandidate);
  },

  async findApprovedTripCandidates(now, userId) {
    const trips = await prisma.trip.findMany({
      where: buildUnlinkedTripExpiryFilter("approved", {
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        OR: [
          { date: { lt: now.dateStr } },
          { date: now.dateStr, pickupTime: { lt: now.timeStr } },
        ],
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        date: true,
        pickupTime: true,
        createdAt: true,
      },
    });
    return trips.map(mapTripCandidate);
  },

  async findWaitingListTripCandidates(now, userId) {
    const trips = await prisma.trip.findMany({
      where: buildUnlinkedTripExpiryFilter("waiting_list", {
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        OR: [
          { date: { lt: now.dateStr } },
          { date: now.dateStr, pickupTime: { lt: now.timeStr } },
        ],
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        date: true,
        pickupTime: true,
        createdAt: true,
      },
    });
    return trips.map(mapTripCandidate);
  },

  async expirePendingTrip(id, cutoff, userId) {
    return runExpireTx(
      id,
      userId,
      buildUnlinkedTripExpiryFilter("pending_payment", {
        id,
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        createdAt: { lte: cutoff },
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
    );
  },

  async expireApprovedTrip(id, now, userId) {
    return runExpireTx(
      id,
      userId,
      buildUnlinkedTripExpiryFilter("approved", {
        id,
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        OR: [
          { date: { lt: now.dateStr } },
          { date: now.dateStr, pickupTime: { lt: now.timeStr } },
        ],
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
    );
  },

  async expireWaitingListTrip(id, now, userId) {
    return runExpireTx(
      id,
      userId,
      buildUnlinkedTripExpiryFilter("waiting_list", {
        id,
        requestId: null,
        paymentStatus: { in: [...UNPAID_STATUSES] },
        OR: [
          { date: { lt: now.dateStr } },
          { date: now.dateStr, pickupTime: { lt: now.timeStr } },
        ],
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
    );
  },

  async hasRecentActivePayment(tripId, since, userId) {
    const payment = await prisma.payment.findFirst({
      where: {
        bookingId: tripId,
        overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
        OR: [{ createdAt: { gte: since } }, { updatedAt: { gte: since } }],
        ...userFilter(userId),
      },
      select: { id: true },
    });
    return payment !== null;
  },

  async findExpiredTripsWithActivePayments(userId) {
    const payments = await prisma.payment.findMany({
      where: {
        ...activeOrReservedPaymentWhere(),
        ...userFilter(userId),
      },
      select: { bookingId: true },
    });
    const bookingIds = Array.from(new Set(payments.map((p) => p.bookingId)));
    if (bookingIds.length === 0) return [];

    const trips = await prisma.trip.findMany({
      where: buildUnlinkedTripExpiryFilter("time_out", {
        id: { in: bookingIds },
        requestId: null,
        paymentStatus: "expired",
        ...userFilter(userId),
      }) as Prisma.TripWhereInput,
      select: { id: true },
    });
    return trips.map((trip) => trip.id);
  },

  async findPayments(tripIds, userId) {
    const validIds = tripIds.filter(isValidEntityId);
    if (validIds.length === 0) return [];
    const payments = await prisma.payment.findMany({
      where: {
        bookingId: { in: validIds },
        ...activeOrReservedPaymentWhere(),
        ...userFilter(userId),
      },
      select: {
        id: true,
        bookingId: true,
        overallStatus: true,
        walletStatus: true,
        gatewayStatus: true,
        walletReservationTxId: true,
      },
    });
    return payments.map(mapPaymentCandidate);
  },

  async cancelActivePayment(id, at, cancelGateway, reason) {
    if (!isValidEntityId(id)) return null;
    const expired = reason === "expired";
    return withTx(async (tx) => {
      const claimed = await tx.payment.updateMany({
        where: {
          id,
          overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
        },
        data: {
          overallStatus: "cancelled",
          ...(cancelGateway ? { gatewayStatus: "cancelled" } : {}),
        },
      });
      if (claimed.count !== 1) return null;

      await appendPaymentTimeline(tx, id, {
        at,
        event: expired ? "trip_expired" : "trip_cancelled",
        detail: expired
          ? "Standalone trip expired before payment completed."
          : "Standalone trip cancelled before payment completed.",
        actor: "system",
      });

      const payment = await tx.payment.findUnique({
        where: { id },
        select: {
          id: true,
          bookingId: true,
          overallStatus: true,
          walletStatus: true,
          gatewayStatus: true,
          walletReservationTxId: true,
        },
      });
      return payment ? mapPaymentCandidate(payment) : null;
    });
  },

  async findPayment(id) {
    if (!isValidEntityId(id)) return null;
    const payment = await prisma.payment.findUnique({
      where: { id },
      select: {
        id: true,
        bookingId: true,
        overallStatus: true,
        walletStatus: true,
        gatewayStatus: true,
        walletReservationTxId: true,
      },
    });
    return payment ? mapPaymentCandidate(payment) : null;
  },

  async markWalletReleased(id) {
    if (!isValidEntityId(id)) return;
    await prisma.payment.updateMany({
      where: {
        id,
        overallStatus: "cancelled",
        walletStatus: "reserved",
      },
      data: { walletStatus: "released" },
    });
  },
};

export async function expireStandaloneTrips(
  userId?: string,
  now: Date = new Date(),
): Promise<{
  expiredTrips: number;
  cancelledPayments: number;
  releasedWalletReservations: number;
}> {
  return runStandaloneTripExpiry({
    store: prismaExpiryStore,
    releaseWalletReservation: releaseReservation,
    now,
    userId,
  });
}

export async function expireDueTripDates(
  userId?: string,
  now: Date = new Date(),
): Promise<number> {
  const nowCairo = getCairoNowParts(now);
  const result = await prisma.trip.updateMany({
    where: {
      ...(userId ? { userId } : {}),
      status: {
        in: ["pending_payment", "waiting_list", "private_ride_offered"],
      },
      paymentStatus: { in: ["pending", "failed"] },
      OR: [
        { date: { lt: nowCairo.dateStr } },
        { date: nowCairo.dateStr, pickupTime: { lt: nowCairo.timeStr } },
      ],
    },
    data: { status: "time_out", paymentStatus: "expired" },
  });
  return result.count;
}

export async function cancelStandaloneTripPayments(
  tripId: string,
  now: Date = new Date(),
): Promise<{ cancelledPayments: number; releasedWalletReservations: number }> {
  return cancelStandaloneTripPaymentsWith({
    tripIds: [tripId],
    store: prismaExpiryStore,
    releaseWalletReservation: releaseReservation,
    reservationDescription: (bookingId) =>
      `Standalone trip ${bookingId} cancelled before payment.`,
    reason: "cancelled",
    now,
  });
}
