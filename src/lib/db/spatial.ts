import { prisma, type TxClient } from "./prisma";
import type { RegionCode } from "@prisma/client";

export type NearbyStationRow = {
  id: string;
  objectId: number;
  name: string;
  lat: number;
  lng: number;
  stationType: string;
  direction: string;
  zones: string;
  distanceMeters: number;
};

/**
 * Uses PostGIS GIST index (`ST_DWithin` + `ST_Distance` on `geography(Point, 4326)`)
 * to return active stations within `radiusMeters`, ordered nearest-first.
 */
export async function findNearestStations(params: {
  lat: number;
  lng: number;
  regionCode: RegionCode;
  cityCode: string;
  radiusMeters?: number;
  limit?: number;
}): Promise<NearbyStationRow[]> {
  const radius = params.radiusMeters ?? 3_000;
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 100);

  return prisma.$queryRaw<NearbyStationRow[]>`
    SELECT
      s.id,
      s.object_id AS "objectId",
      s.name,
      s.lat,
      s.lng,
      s.station_type AS "stationType",
      s.direction,
      s.zones,
      extensions.ST_Distance(
        s.geom,
        extensions.ST_SetSRID(extensions.ST_MakePoint(${params.lng}, ${params.lat}), 4326)::extensions.geography
      ) AS "distanceMeters"
    FROM public.stations s
    WHERE s.active = true
      AND s.region_code = ${params.regionCode}::"RegionCode"
      AND s.city_code = ${params.cityCode}
      AND s.geom IS NOT NULL
      AND extensions.ST_DWithin(
        s.geom,
        extensions.ST_SetSRID(extensions.ST_MakePoint(${params.lng}, ${params.lat}), 4326)::extensions.geography,
        ${radius}
      )
    ORDER BY s.geom OPERATOR(extensions.<->)
      extensions.ST_SetSRID(extensions.ST_MakePoint(${params.lng}, ${params.lat}), 4326)::extensions.geography
    LIMIT ${limit}
  `;
}

/**
 * Transaction-scoped advisory lock replacing Mongo's `trip_spacing_locks` TTL collection.
 * Automatically released by PostgreSQL when the surrounding `withTx` commits or rolls back.
 */
export async function acquireTripSpacingLock(
  tx: TxClient,
  userId: string,
  date: string,
): Promise<void> {
  const lockKey = `trip_spacing:${userId}:${date}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
}
