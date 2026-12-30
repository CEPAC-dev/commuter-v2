import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { RegionCode } from "@/lib/config/regions";
import { CAPITAL_CITY_CODES } from "@/lib/config/regions";
import { findNearestStation } from "@/lib/geo/stations";
import type { GeoPoint } from "@/types/geo";
import {
  normalizeAvailabilityDestination,
  normalizeAvailabilityOrigin,
} from "@/lib/time/availabilityWindow";

export const DAYS_OF_WEEK = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

export {
  MAX_AVAILABILITY_MINUTES,
  validateAvailabilityWindow,
} from "@/lib/time/availabilityWindow";

export interface NearestStationSnapshot {
  id: number;
  lat: number;
  lng: number;
  name: string;
}

export interface AvailabilityRecord {
  _id: string;
  regionCode: RegionCode;
  cityCode: string;
  dayOfWeek: DayOfWeek;
  origin: GeoPoint;
  destination?: GeoPoint | null;
  startNearestStation?: NearestStationSnapshot | null;
  destinationNearestStation?: NearestStationSnapshot | null;
  startTime: string;
  endTime: string;
  active: boolean;
}

function parseNearestStation(value: unknown): NearestStationSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const id = Number(obj.id);
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  const name = typeof obj.name === "string" ? obj.name : "";
  if (!Number.isFinite(id) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  return { id, lat, lng, name };
}

export async function listDriverAvailability(
  driverId: string,
  regionCode: RegionCode,
  cityCode: string,
): Promise<AvailabilityRecord[]> {
  const isCapital = cityCode === CAPITAL_CITY_CODES[regionCode];

  const records = await prisma.availability.findMany({
    where: {
      driverId,
      regionCode,
      ...(isCapital
        ? { OR: [{ cityCode }, { cityCode: null }, { cityCode: "" }] }
        : { cityCode }),
    },
  });

  const validRecords = records.flatMap((record): AvailabilityRecord[] => {
    const origin = normalizeAvailabilityOrigin({
      address: record.originAddress,
      lat: record.originLat,
      lng: record.originLng,
    });
    const destination =
      record.destinationAddress != null &&
      record.destinationLat != null &&
      record.destinationLng != null
        ? normalizeAvailabilityDestination({
            address: record.destinationAddress,
            lat: record.destinationLat,
            lng: record.destinationLng,
          })
        : null;
    const dayOfWeek = record.dayOfWeek as DayOfWeek;
    const startTime = record.startTime;
    const endTime = record.endTime;

    if (
      !origin ||
      !dayOfWeek ||
      !DAYS_OF_WEEK.includes(dayOfWeek) ||
      !startTime ||
      !endTime
    ) {
      console.warn("Skipping malformed driver availability record", {
        id: record.id,
        driverId,
      });
      return [];
    }

    return [
      {
        _id: record.id,
        regionCode,
        cityCode: record.cityCode || cityCode,
        dayOfWeek,
        origin,
        destination,
        startNearestStation: parseNearestStation(record.startNearestStation),
        destinationNearestStation: parseNearestStation(
          record.destinationNearestStation,
        ),
        startTime,
        endTime,
        active: record.active ?? true,
      },
    ];
  });

  const stations = await prisma.station.findMany({
    where: {
      active: true,
      regionCode,
      ...(isCapital ? { OR: [{ cityCode }, { cityCode: "" }] } : { cityCode }),
    },
    select: {
      objectId: true,
      name: true,
      direction: true,
      stationType: true,
      zones: true,
      description: true,
      landmark: true,
      lat: true,
      lng: true,
    },
  });
  const stationData = stations.map((station) => ({
    id: station.objectId,
    name: station.name,
    direction: station.direction,
    stationType: station.stationType,
    zones: station.zones,
    description: station.description,
    landmark: station.landmark,
    lat: station.lat,
    lng: station.lng,
    popupInfo: "",
  }));

  const recordsWithStations = validRecords.map((record) => {
    const nearestStation = findNearestStation(
      record.origin.lat,
      record.origin.lng,
      stationData,
    );
    const startNearestStation = nearestStation
      ? {
          id: nearestStation.id,
          lat: nearestStation.lat,
          lng: nearestStation.lng,
          name: nearestStation.name,
        }
      : null;
    const destinationNearest = record.destination
      ? findNearestStation(
          record.destination.lat,
          record.destination.lng,
          stationData,
        )
      : null;
    const destinationNearestStation = destinationNearest
      ? {
          id: destinationNearest.id,
          lat: destinationNearest.lat,
          lng: destinationNearest.lng,
          name: destinationNearest.name,
        }
      : null;

    return { record, startNearestStation, destinationNearestStation };
  });

  const incompleteStationRecords = recordsWithStations.filter(
    ({ record, startNearestStation, destinationNearestStation }) =>
      (startNearestStation &&
        (!record.startNearestStation ||
          !Number.isFinite(record.startNearestStation.lat) ||
          !Number.isFinite(record.startNearestStation.lng))) ||
      (destinationNearestStation &&
        (!record.destinationNearestStation ||
          !Number.isFinite(record.destinationNearestStation.lat) ||
          !Number.isFinite(record.destinationNearestStation.lng))),
  );
  if (incompleteStationRecords.length > 0) {
    await Promise.all(
      incompleteStationRecords.map(
        ({ record, startNearestStation, destinationNearestStation }) =>
          prisma.availability.update({
            where: { id: record._id },
            data: {
              startNearestStation: startNearestStation ?? Prisma.DbNull,
              destinationNearestStation:
                destinationNearestStation ?? Prisma.DbNull,
            },
          }),
      ),
    );
  }

  return recordsWithStations.map(
    ({ record, startNearestStation, destinationNearestStation }) => ({
      _id: record._id,
      regionCode: record.regionCode,
      cityCode: record.cityCode,
      dayOfWeek: record.dayOfWeek,
      origin: record.origin,
      destination: record.destination,
      startNearestStation,
      destinationNearestStation,
      startTime: record.startTime,
      endTime: record.endTime,
      active: record.active ?? true,
    }),
  );
}
