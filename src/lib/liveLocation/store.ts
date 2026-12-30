import "server-only";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";

export const DRIVER_LOCATION_MIN_INTERVAL_MS = 3_000;
export const DRIVER_LOCATION_STALE_MS = 45_000;
const DRIVER_LOCATION_RETENTION_MS = 5 * 60_000;
export const RIDE_LOCATION_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

export type DriverLocationSubject = "ride" | "trip";

export interface DriverLocationValue {
  lat: number;
  lng: number;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  recordedAt: Date;
  receivedAt: Date;
}

export interface DriverLocationSnapshot extends DriverLocationValue {
  ageSeconds: number;
  stale: boolean;
}

type DbClient = TxClient | typeof prisma;

async function cleanupExpiredDriverLocations(
  db: DbClient,
  now: Date,
): Promise<void> {
  try {
    await db.driverLocation.deleteMany({
      where: { expiresAt: { lt: now } },
    });
  } catch {
    // Best-effort opportunistic TTL cleanup
  }
}

async function cleanupExpiredRideLocationSamples(
  db: DbClient,
  now: Date,
): Promise<void> {
  try {
    await db.rideLocationSample.deleteMany({
      where: { expiresAt: { lt: now } },
    });
  } catch {
    // Best-effort opportunistic TTL cleanup
  }
}

export async function saveDriverLocation(
  input: {
    subjectType: DriverLocationSubject;
    subjectId: string;
    driverId: string;
    location: DriverLocationValue;
    now: Date;
  },
  tx?: TxClient,
): Promise<void> {
  const db = tx ?? prisma;
  const subjectId = String(input.subjectId);
  const driverId = String(input.driverId);
  const expiresAt = new Date(
    input.now.getTime() + DRIVER_LOCATION_RETENTION_MS,
  );

  await cleanupExpiredDriverLocations(db, input.now);

  await db.driverLocation.upsert({
    where: {
      subjectType_subjectId: {
        subjectType: input.subjectType,
        subjectId,
      },
    },
    create: {
      id: newEntityId(),
      subjectType: input.subjectType,
      subjectId,
      driverId,
      lat: input.location.lat,
      lng: input.location.lng,
      accuracy: input.location.accuracy,
      heading: input.location.heading,
      speed: input.location.speed,
      recordedAt: input.location.recordedAt,
      receivedAt: input.now,
      expiresAt,
    },
    update: {
      driverId,
      lat: input.location.lat,
      lng: input.location.lng,
      accuracy: input.location.accuracy,
      heading: input.location.heading,
      speed: input.location.speed,
      recordedAt: input.location.recordedAt,
      receivedAt: input.now,
      expiresAt,
    },
  });
}

export async function deleteDriverLocation(
  subjectType: DriverLocationSubject,
  subjectId: string,
  now = new Date(),
  tx?: TxClient,
): Promise<void> {
  const db = tx ?? prisma;
  await db.driverLocation.deleteMany({
    where: {
      OR: [
        { subjectType, subjectId: String(subjectId) },
        { expiresAt: { lt: now } },
      ],
    },
  });
}

export async function readDriverLocation(
  subjectType: DriverLocationSubject,
  subjectId: string,
  now = new Date(),
  tx?: TxClient,
): Promise<DriverLocationSnapshot | null> {
  if (!isValidEntityId(subjectId)) return null;
  const db = tx ?? prisma;

  await cleanupExpiredDriverLocations(db, now);

  const location = await db.driverLocation.findFirst({
    where: {
      subjectType,
      subjectId,
      expiresAt: { gt: now },
    },
    select: {
      lat: true,
      lng: true,
      accuracy: true,
      heading: true,
      speed: true,
      recordedAt: true,
      receivedAt: true,
    },
  });

  if (!location) return null;
  const ageSeconds = Math.max(
    0,
    Math.floor((now.getTime() - location.receivedAt.getTime()) / 1_000),
  );
  return {
    lat: location.lat,
    lng: location.lng,
    accuracy: location.accuracy ?? null,
    heading: location.heading ?? null,
    speed: location.speed ?? null,
    recordedAt: location.recordedAt,
    receivedAt: location.receivedAt,
    ageSeconds,
    stale: ageSeconds * 1_000 >= DRIVER_LOCATION_STALE_MS,
  };
}

export async function saveRideLocationSample(
  input: {
    rideId: string;
    driverId: string;
    location: DriverLocationValue;
    now: Date;
  },
  tx?: TxClient,
): Promise<void> {
  const db = tx ?? prisma;
  await cleanupExpiredRideLocationSamples(db, input.now);
  await db.rideLocationSample.create({
    data: {
      id: newEntityId(),
      rideId: String(input.rideId),
      driverId: String(input.driverId),
      lat: input.location.lat,
      lng: input.location.lng,
      accuracy: input.location.accuracy,
      heading: input.location.heading,
      speed: input.location.speed,
      recordedAt: input.location.recordedAt,
      receivedAt: input.location.receivedAt,
      expiresAt: new Date(
        input.now.getTime() + RIDE_LOCATION_HISTORY_RETENTION_MS,
      ),
    },
  });
}

export async function readRideLocationSamples(
  rideId: string,
  now = new Date(),
  tx?: TxClient,
) {
  if (!isValidEntityId(rideId)) return [];
  const db = tx ?? prisma;
  await cleanupExpiredRideLocationSamples(db, now);
  const rows = await db.rideLocationSample.findMany({
    where: {
      rideId,
      expiresAt: { gt: now },
    },
    orderBy: { recordedAt: "asc" },
  });
  return rows.map((row) => ({
    _id: row.id,
    id: row.id,
    rideId: row.rideId,
    driverId: row.driverId,
    lat: row.lat,
    lng: row.lng,
    accuracy: row.accuracy,
    heading: row.heading,
    speed: row.speed,
    recordedAt: row.recordedAt,
    receivedAt: row.receivedAt,
    expiresAt: row.expiresAt,
  }));
}
