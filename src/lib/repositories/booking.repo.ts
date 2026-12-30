import "server-only";
import { Prisma } from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  mapRequestToDto,
  mapRideToDto,
  mapTripToDto,
} from "@/lib/mappers/dto";
import { mergeJsonRecord } from "@/lib/repositories/ledger.repo";

export { mergeJsonRecord, mapRequestToDto, mapRideToDto, mapTripToDto };

type DbClient = TxClient | typeof prisma;

/** Relations needed by `mapTripToDto()` (passengers[] + stops[] in original order). */
export const tripInclude = {
  passengers: { orderBy: { idx: "asc" } },
  stops: { orderBy: { idx: "asc" } },
} satisfies Prisma.TripInclude;

/** Relations needed by `mapRideToDto()` (route[], passengers[], logs[], offered/rejected driver ids). */
export const rideInclude = {
  stops: { orderBy: { idx: "asc" } },
  passengers: { orderBy: [{ pickupOrder: "asc" }, { dropoffOrder: "asc" }] },
  logs: { orderBy: { idx: "asc" } },
  driverOffers: true,
} satisfies Prisma.RideInclude;

export type TripWithRelations = Prisma.TripGetPayload<{
  include: typeof tripInclude;
}>;
export type RideWithRelations = Prisma.RideGetPayload<{
  include: typeof rideInclude;
}>;
export type RequestWithTrips = Prisma.RequestGetPayload<{
  include: { trips: { select: { id: true } } };
}>;

export type TripDto = ReturnType<typeof mapTripToDto>;
export type RideDto = ReturnType<typeof mapRideToDto>;
export type RequestDto = ReturnType<typeof mapRequestToDto>;

export async function findTripRow(
  id: string,
  db: DbClient = prisma,
): Promise<TripWithRelations | null> {
  if (!isValidEntityId(id)) return null;
  return db.trip.findUnique({ where: { id }, include: tripInclude });
}

export async function findTripDto(
  id: string,
  db: DbClient = prisma,
): Promise<TripDto | null> {
  const row = await findTripRow(id, db);
  return row ? mapTripToDto(row) : null;
}

export async function findTripDtos(
  where: Prisma.TripWhereInput,
  opts: {
    orderBy?: Prisma.TripOrderByWithRelationInput | Prisma.TripOrderByWithRelationInput[];
    skip?: number;
    take?: number;
  } = {},
  db: DbClient = prisma,
): Promise<TripDto[]> {
  const rows = await db.trip.findMany({
    where,
    include: tripInclude,
    orderBy: opts.orderBy ?? [{ date: "desc" }, { cycleIndex: "asc" }],
    skip: opts.skip,
    take: opts.take,
  });
  return rows.map(mapTripToDto);
}

export async function findRideRow(
  id: string,
  db: DbClient = prisma,
): Promise<RideWithRelations | null> {
  if (!isValidEntityId(id)) return null;
  return db.ride.findUnique({ where: { id }, include: rideInclude });
}

export async function findRideDto(
  id: string,
  db: DbClient = prisma,
): Promise<RideDto | null> {
  const row = await findRideRow(id, db);
  return row ? mapRideToDto(row) : null;
}

export async function findRideDtos(
  where: Prisma.RideWhereInput,
  opts: {
    orderBy?: Prisma.RideOrderByWithRelationInput | Prisma.RideOrderByWithRelationInput[];
    skip?: number;
    take?: number;
  } = {},
  db: DbClient = prisma,
): Promise<RideDto[]> {
  const rows = await db.ride.findMany({
    where,
    include: rideInclude,
    orderBy: opts.orderBy ?? [{ date: "desc" }, { startTime: "desc" }],
    skip: opts.skip,
    take: opts.take,
  });
  return rows.map(mapRideToDto);
}

export async function findRequestDto(
  id: string,
  db: DbClient = prisma,
): Promise<RequestDto | null> {
  if (!isValidEntityId(id)) return null;
  const row = await db.request.findUnique({
    where: { id },
    include: {
      trips: {
        select: { id: true },
        orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
      },
    },
  });
  return row ? mapRequestToDto(row) : null;
}

/** Appends the next `RideLog.idx` (ordered array semantics of the old embedded `logs[]`). */
export async function appendRideLog(
  db: DbClient,
  rideId: string,
  entry: {
    action: string;
    tripId?: string | null;
    userId?: string | null;
    stationIndex?: number | null;
    stationName?: string | null;
    previousStatus?: string | null;
    newStatus?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<void> {
  const rows = await db.$queryRaw<Array<{ next_idx: number }>>`
    SELECT COALESCE(MAX(idx), -1)::int + 1 AS next_idx
      FROM public.ride_logs
     WHERE ride_id = ${rideId}
  `;
  await db.rideLog.create({
    data: {
      rideId,
      idx: rows[0]?.next_idx ?? 0,
      action: entry.action,
      tripId: entry.tripId ?? null,
      userId: entry.userId ?? null,
      stationIndex: entry.stationIndex ?? null,
      stationName: entry.stationName ?? null,
      previousStatus: entry.previousStatus ?? null,
      newStatus: entry.newStatus ?? null,
      ...(entry.metadata
        ? { metadata: entry.metadata as Prisma.InputJsonValue }
        : {}),
    },
  });
}

/** Marks a driver offer as `offered` or `rejected` (replaces `offeredToDriverIds`/`rejectedByDriverIds` arrays). */
export async function setRideDriverOffer(
  db: DbClient,
  rideId: string,
  driverId: string,
  state: "offered" | "rejected",
): Promise<void> {
  await db.rideDriverOffer.upsert({
    where: { rideId_driverId: { rideId, driverId } },
    create: { rideId, driverId, state },
    update: { state, updatedAt: new Date() },
  });
}

/** Postgres serialization / deadlock conflicts that are safe to retry (replaces Mongo TransientTransactionError). */
export function isTransientTxConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2034";
  }
  const message = error instanceof Error ? error.message : "";
  return /deadlock detected|could not serialize access|40001|40P01/i.test(
    message,
  );
}

export async function withTxRetry<T>(
  fn: (tx: TxClient) => Promise<T>,
  attempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await withTx(fn);
    } catch (error) {
      lastError = error;
      if (!isTransientTxConflict(error) || i === attempts - 1) throw error;
    }
  }
  throw lastError;
}
