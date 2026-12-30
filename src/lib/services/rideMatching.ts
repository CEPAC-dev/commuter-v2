import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getAdminSettings } from "@/lib/cancellationPolicy";
import { isCarTypeCompatible } from "@/lib/config/driver";
import { isRegionCode } from "@/lib/config/regions";
import {
  availabilityCoversTimeWindow,
  availabilityDayOfWeek,
} from "@/lib/time/availabilityWindow";

type StationPoint = { lat: number; lng: number };

function toStationPoint(value: unknown): StationPoint | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.lat === "number" &&
    Number.isFinite(raw.lat) &&
    typeof raw.lng === "number" &&
    Number.isFinite(raw.lng)
  ) {
    return { lat: raw.lat, lng: raw.lng };
  }
  return null;
}

function haversineKm(first: StationPoint, second: StationPoint): number {
  const earthRadiusKm = 6371;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const deltaLat = toRadians(second.lat - first.lat);
  const deltaLng = toRadians(second.lng - first.lng);
  const lat1 = toRadians(first.lat);
  const lat2 = toRadians(second.lat);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function getEligibleDriverIds(
  ride: {
    _id?: unknown;
    id?: unknown;
    date: string;
    regionCode?: string | null;
    cityCode?: string | null;
    startTime: string;
    endTime: string;
    vehicleType: string;
    rejectedByDriverIds?: unknown[];
    driverOffers?: Array<{ driverId: string; state: string }>;
    pickupStation?: unknown;
    dropoffStation?: unknown;
    passengers?: {
      pickupStation?: unknown;
      dropoffStation?: unknown;
    }[];
  },
  tx?: TxClient,
): Promise<string[]> {
  const db = tx ?? prisma;
  const settings = await getAdminSettings();
  if (!isRegionCode(ride.regionCode) || !ride.cityCode) return [];
  const dayOfWeek = availabilityDayOfWeek(ride.date);
  if (!dayOfWeek) return [];

  const availability = await db.availability.findMany({
    where: {
      dayOfWeek,
      active: true,
      regionCode: ride.regionCode,
      cityCode: ride.cityCode,
    },
    select: {
      driverId: true,
      originLat: true,
      originLng: true,
      startNearestStation: true,
      destinationNearestStation: true,
      startTime: true,
      endTime: true,
    },
  });

  const rejected = new Set<string>([
    ...(ride.rejectedByDriverIds ?? []).map(String),
    ...(ride.driverOffers ?? [])
      .filter((offer) => offer.state === "rejected")
      .map((offer) => String(offer.driverId)),
  ]);

  const driverIds = [
    ...new Set(
      availability
        .map((item) => item.driverId)
        .filter((id) => !rejected.has(id)),
    ),
  ];
  if (driverIds.length === 0) return [];

  const drivers = await db.driver.findMany({
    where: {
      userId: { in: driverIds },
      verificationStatus: "verified",
    },
    select: {
      userId: true,
      carType: true,
    },
  });
  const driverMap = new Map(drivers.map((driver) => [driver.userId, driver]));

  const rawRideId =
    typeof ride.id === "string"
      ? ride.id
      : typeof ride._id === "string"
        ? ride._id
        : ride._id != null
          ? String(ride._id)
          : null;

  const conflictingRides = await db.ride.findMany({
    where: {
      driverId: { in: driverIds },
      date: ride.date,
      status: { in: ["confirmed", "active"] },
      startTime: { lt: ride.endTime },
      endTime: { gt: ride.startTime },
      ...(rawRideId && isValidEntityId(rawRideId)
        ? { id: { not: rawRideId } }
        : {}),
    },
    select: { driverId: true },
  });
  const conflictingDriverIds = new Set(
    conflictingRides
      .map((entry) => entry.driverId)
      .filter((id): id is string => typeof id === "string"),
  );

  const candidates: { id: string; distance: number }[] = [];
  const seenCandidates = new Set<string>();
  const ridePickupStation =
    toStationPoint(ride.pickupStation) ??
    ride.passengers
      ?.map((passenger) => toStationPoint(passenger.pickupStation))
      .find((point): point is StationPoint => point !== null) ??
    null;
  const rideDropoffStation =
    toStationPoint(ride.dropoffStation) ??
    ride.passengers
      ?.map((passenger) => toStationPoint(passenger.dropoffStation))
      .find((point): point is StationPoint => point !== null) ??
    null;

  for (const item of availability) {
    if (rejected.has(item.driverId) || seenCandidates.has(item.driverId)) {
      continue;
    }
    const driver = driverMap.get(item.driverId);
    if (
      !driver ||
      !isCarTypeCompatible(driver.carType ?? undefined, ride.vehicleType)
    ) {
      continue;
    }
    if (
      !availabilityCoversTimeWindow(
        item.startTime,
        item.endTime,
        ride.startTime,
        ride.endTime,
      )
    ) {
      continue;
    }
    const startStation = toStationPoint(item.startNearestStation);
    if (
      settings.broadcastOriginFilter.enabled &&
      ridePickupStation &&
      startStation &&
      haversineKm(ridePickupStation, startStation) >
        settings.broadcastOriginFilter.radiusKm
    ) {
      continue;
    }
    const destStation = toStationPoint(item.destinationNearestStation);
    if (
      settings.broadcastDestinationFilter.enabled &&
      rideDropoffStation &&
      destStation &&
      haversineKm(rideDropoffStation, destStation) >
        settings.broadcastDestinationFilter.radiusKm
    ) {
      continue;
    }
    if (conflictingDriverIds.has(item.driverId)) continue;

    seenCandidates.add(item.driverId);
    candidates.push({
      id: item.driverId,
      distance: 0,
    });
  }

  return candidates
    .sort((a, b) => a.distance - b.distance)
    .map((candidate) => candidate.id);
}
