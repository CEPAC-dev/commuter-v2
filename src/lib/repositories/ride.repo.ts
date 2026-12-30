import "server-only";
import type { Availability, Prisma, TripShare } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  appendRideLog,
  findRideDto,
  findRideDtos,
  findRideRow,
  mapRideToDto,
  rideInclude,
  setRideDriverOffer,
  type RideDto,
  type RideWithRelations,
} from "./booking.repo";

export {
  appendRideLog,
  findRideDto,
  findRideDtos,
  findRideRow,
  mapRideToDto,
  rideInclude,
  setRideDriverOffer,
  type RideDto,
  type RideWithRelations,
};

type DbClient = TxClient | typeof prisma;

export function mapAvailabilityToDto(row: Availability) {
  return {
    _id: row.id,
    id: row.id,
    driverId: row.driverId,
    regionCode: row.regionCode,
    cityCode: row.cityCode,
    dayOfWeek: row.dayOfWeek,
    origin: {
      address: row.originAddress,
      lat: row.originLat,
      lng: row.originLng,
    },
    destination:
      row.destinationAddress != null &&
      row.destinationLat != null &&
      row.destinationLng != null
        ? {
            address: row.destinationAddress,
            lat: row.destinationLat,
            lng: row.destinationLng,
          }
        : null,
    startNearestStation: row.startNearestStation ?? null,
    destinationNearestStation: row.destinationNearestStation ?? null,
    startTime: row.startTime,
    endTime: row.endTime,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type AvailabilityDto = ReturnType<typeof mapAvailabilityToDto>;

export async function findAvailabilityDto(
  id: string,
  db: DbClient = prisma,
): Promise<AvailabilityDto | null> {
  if (!isValidEntityId(id)) return null;
  const row = await db.availability.findUnique({ where: { id } });
  return row ? mapAvailabilityToDto(row) : null;
}

export async function findAvailabilityDtos(
  where: Prisma.AvailabilityWhereInput,
  opts: {
    orderBy?:
      | Prisma.AvailabilityOrderByWithRelationInput
      | Prisma.AvailabilityOrderByWithRelationInput[];
    skip?: number;
    take?: number;
  } = {},
  db: DbClient = prisma,
): Promise<AvailabilityDto[]> {
  const rows = await db.availability.findMany({
    where,
    orderBy: opts.orderBy ?? [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    skip: opts.skip,
    take: opts.take,
  });
  return rows.map(mapAvailabilityToDto);
}

export function mapTripShareToDto(row: TripShare) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    rideId: row.rideId,
    userId: row.userId,
    active: row.active,
    consentAt: row.consentAt,
    consentVersion: row.consentVersion,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    endedAt: row.endedAt,
    lastLocation: row.lastLocation ?? null,
    viewCount: row.viewCount,
    lastViewedAt: row.lastViewedAt,
    deleteAt: row.deleteAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
