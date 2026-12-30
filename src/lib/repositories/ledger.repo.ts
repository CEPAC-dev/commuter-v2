import "server-only";
import { Prisma, type Payment, type PaymentTimelineEvent, type RefundRequest, type Wallet, type WalletTransaction, type WithdrawalRequest } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import {
  mapPaymentToDto,
  mapWalletToDto,
  mapWalletTxToDto,
} from "@/lib/mappers/dto";

export { mapWalletToDto, mapWalletTxToDto, mapPaymentToDto };

type DbClient = TxClient | typeof prisma;

export function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export function addUniqueString(
  existing: readonly string[] | null | undefined,
  ...candidates: Array<string | null | undefined>
): string[] {
  const set = new Set<string>(existing ?? []);
  for (const c of candidates) {
    if (typeof c === "string" && c.length > 0) {
      set.add(c);
    }
  }
  return Array.from(set);
}

export interface TimelineEventInput {
  event: string;
  detail?: string | null;
  actor?: string;
  meta?: Record<string, unknown> | null;
  at?: Date;
}

export async function appendPaymentTimeline(
  db: DbClient,
  paymentId: string,
  events: TimelineEventInput | TimelineEventInput[],
): Promise<void> {
  const list = Array.isArray(events) ? events : [events];
  if (list.length === 0) return;

  const maxRows = await db.$queryRaw<Array<{ next_idx: number }>>`
    SELECT COALESCE(MAX(idx), -1)::int + 1 AS next_idx
    FROM public.payment_timeline_events
    WHERE payment_id = ${paymentId}
  `;
  const startIdx = maxRows[0]?.next_idx ?? 0;

  await db.paymentTimelineEvent.createMany({
    data: list.map((ev, offset) => ({
      id: newEntityId(),
      paymentId,
      idx: startIdx + offset,
      at: ev.at ?? new Date(),
      event: ev.event,
      detail: ev.detail ?? null,
      actor: ev.actor ?? "system",
      ...(ev.meta !== undefined
        ? {
            meta:
              ev.meta === null
                ? Prisma.DbNull
                : (ev.meta as Prisma.InputJsonValue),
          }
        : {}),
    })),
  });
}

export async function findPaymentWithTimeline(
  paymentId: string,
  db: DbClient = prisma,
): Promise<(Payment & { timeline: PaymentTimelineEvent[] }) | null> {
  return db.payment.findUnique({
    where: { id: paymentId },
    include: {
      timeline: { orderBy: { idx: "asc" } },
    },
  });
}

export function mapWithdrawalRequestToDto(row: WithdrawalRequest) {
  return {
    _id: row.id,
    id: row.id,
    driverId: row.driverId,
    amountEgp: fromMinor(row.amountMinor),
    status: row.status,
    payoutMethod: row.payoutMethod,
    payoutDestination: row.payoutDestination,
    rejectionReason: row.rejectionReason,
    resolvedBy: row.resolvedById,
    requestedAt: row.requestedAt,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapRefundRequestToDto(
  row: RefundRequest,
  populated?: {
    passenger?: {
      id: string;
      name: string;
      email: string | null;
      phone: string;
      profilePic: string | null;
    } | null;
    trip?: {
      id: string;
      tripNumber: number | null;
      date: string;
      pickupAddress: string;
      pickupLat: number;
      pickupLng: number;
      dropoffAddress: string;
      dropoffLat: number;
      dropoffLng: number;
      priceMinor: bigint;
      status: string;
      cancellation: Prisma.JsonValue | null;
    } | null;
    reviewedBy?: {
      id: string;
      name: string;
      email: string | null;
    } | null;
  },
) {
  return {
    _id: row.id,
    id: row.id,
    tripId: populated?.trip
      ? {
          _id: populated.trip.id,
          id: populated.trip.id,
          tripNumber: populated.trip.tripNumber,
          date: populated.trip.date,
          pickup: {
            address: populated.trip.pickupAddress,
            lat: populated.trip.pickupLat,
            lng: populated.trip.pickupLng,
          },
          dropoff: {
            address: populated.trip.dropoffAddress,
            lat: populated.trip.dropoffLat,
            lng: populated.trip.dropoffLng,
          },
          priceEgp: fromMinor(populated.trip.priceMinor),
          status: populated.trip.status,
          cancellation: populated.trip.cancellation,
        }
      : row.tripId,
    passengerId: populated?.passenger
      ? {
          _id: populated.passenger.id,
          id: populated.passenger.id,
          name: populated.passenger.name,
          email: populated.passenger.email,
          phone: populated.passenger.phone,
          profilePic: populated.passenger.profilePic,
        }
      : row.passengerId,
    requestedAt: row.requestedAt,
    refundAmount: fromMinor(row.refundMinor),
    retainedAmount: fromMinor(row.retainedMinor),
    tier: row.tier,
    status: row.status,
    reviewedAt: row.reviewedAt,
    reviewedBy: populated?.reviewedBy
      ? {
          _id: populated.reviewedBy.id,
          id: populated.reviewedBy.id,
          name: populated.reviewedBy.name,
          email: populated.reviewedBy.email,
        }
      : row.reviewedById,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mergeJsonRecord(
  current: Prisma.JsonValue | null | undefined,
  patch: Record<string, unknown>,
  unsetKeys: string[] = [],
): Prisma.InputJsonValue {
  const base: Record<string, unknown> =
    current && typeof current === "object" && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      base[k] = v;
    }
  }
  for (const key of unsetKeys) {
    delete base[key];
  }
  return base as Prisma.InputJsonValue;
}

export type WalletDto = ReturnType<typeof mapWalletToDto>;
export type WalletRow = Wallet;
export type WalletTxRow = WalletTransaction;
