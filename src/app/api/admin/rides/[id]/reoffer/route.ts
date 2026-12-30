import { NextRequest, NextResponse } from "next/server";
import type { Prisma, RegionCode, RideType } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { findRideRow, mapRideToDto } from "@/lib/repositories/ride.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import { getEligibleDriverIds } from "@/lib/services/rideMatching";
import { VEHICLES } from "@/lib/config/vehicles";
import { availabilityDayOfWeek } from "@/lib/time/availabilityWindow";

type StationPoint = { lat: number; lng: number };

function asStationPoint(value: unknown): StationPoint | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.lat === "number" &&
    Number.isFinite(candidate.lat) &&
    typeof candidate.lng === "number" &&
    Number.isFinite(candidate.lng)
  ) {
    return { lat: candidate.lat, lng: candidate.lng };
  }
  return undefined;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid ride id." }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as {
    rideType?: unknown;
    vehicleType?: unknown;
  } | null;
  const rideType = String(body?.rideType ?? "");
  const vehicleType = String(body?.vehicleType ?? "");

  if (!["private", "shared"].includes(rideType)) {
    return NextResponse.json({ error: "Invalid ride type." }, { status: 400 });
  }
  if (!VEHICLES[vehicleType]) {
    return NextResponse.json({ error: "Invalid vehicle type." }, { status: 400 });
  }

  const rideRow = await findRideRow(id);
  if (!rideRow) {
    return NextResponse.json({ error: "Ride not found." }, { status: 404 });
  }
  if (rideRow.status !== "matched") {
    return NextResponse.json(
      { error: "Only matched rides can be reoffered." },
      { status: 409 },
    );
  }
  if (rideRow.driverId) {
    return NextResponse.json(
      { error: "A ride with an assigned driver cannot be reoffered." },
      { status: 409 },
    );
  }

  const rideDto = mapRideToDto(rideRow);
  let regionCode: RegionCode | null = rideRow.regionCode;
  let cityCode: string | null = rideRow.cityCode;
  let pickupStation: unknown = rideRow.pickupStation;
  let dropoffStation: unknown = rideRow.dropoffStation;

  if (!regionCode || !cityCode) {
    const passengerTripIds = rideRow.passengers
      .map((passenger) => passenger.tripId)
      .filter((tripId): tripId is string => isValidEntityId(tripId));
    const trips = passengerTripIds.length
      ? await prisma.trip.findMany({
          where: { id: { in: passengerTripIds } },
          select: {
            regionCode: true,
            cityCode: true,
            pickupStation: true,
            dropoffStation: true,
          },
        })
      : [];
    const tripFallback = trips.find(
      (trip) => trip.regionCode && trip.cityCode,
    );
    regionCode = regionCode ?? tripFallback?.regionCode ?? null;
    cityCode = cityCode ?? tripFallback?.cityCode ?? null;
    if (!pickupStation && tripFallback?.pickupStation) {
      pickupStation = tripFallback.pickupStation;
    }
    if (!dropoffStation && tripFallback?.dropoffStation) {
      dropoffStation = tripFallback.dropoffStation;
    }
  }

  if (!regionCode || !cityCode) {
    const availability =
      rideRow.availabilityId && isValidEntityId(rideRow.availabilityId)
        ? await prisma.availability.findUnique({
            where: { id: rideRow.availabilityId },
            select: { regionCode: true, cityCode: true },
          })
        : null;
    regionCode = regionCode ?? availability?.regionCode ?? null;
    cityCode = cityCode ?? availability?.cityCode ?? null;
  }

  const rawEligibleDriverIds = await getEligibleDriverIds({
    _id: rideRow.id,
    date: rideRow.date,
    regionCode,
    cityCode,
    startTime: rideRow.startTime,
    endTime: rideRow.endTime,
    vehicleType,
    rejectedByDriverIds: [],
    pickupStation: asStationPoint(pickupStation),
    dropoffStation: asStationPoint(dropoffStation),
    passengers: rideDto.passengers.map((p) => ({
      pickupStation: asStationPoint(p.pickupStation),
      dropoffStation: asStationPoint(p.dropoffStation),
    })),
  });
  const eligibleDriverIds = [...new Set(rawEligibleDriverIds.map(String))];
  const needsManualAssignment = eligibleDriverIds.length === 0;

  const updated = await withTx(async (tx) => {
    const claim = await tx.ride.updateMany({
      where: { id, status: "matched", driverId: null },
      data: {
        rideType: rideType as RideType,
        vehicleType,
        needsManualAssignment,
        ...(regionCode ? { regionCode } : {}),
        ...(cityCode ? { cityCode } : {}),
        ...(pickupStation !== null && pickupStation !== undefined
          ? { pickupStation: pickupStation as Prisma.InputJsonValue }
          : {}),
        ...(dropoffStation !== null && dropoffStation !== undefined
          ? { dropoffStation: dropoffStation as Prisma.InputJsonValue }
          : {}),
      },
    });
    if (claim.count !== 1) return false;

    await tx.rideDriverOffer.deleteMany({ where: { rideId: id } });
    if (eligibleDriverIds.length > 0) {
      await tx.rideDriverOffer.createMany({
        data: eligibleDriverIds.map((driverId) => ({
          rideId: id,
          driverId,
          state: "offered",
        })),
      });
    }
    return true;
  });

  if (!updated) {
    return NextResponse.json(
      { error: "This ride is no longer available for reoffer." },
      { status: 409 },
    );
  }

  const dayOfWeek = availabilityDayOfWeek(rideRow.date);
  const availabilityCount =
    regionCode && cityCode && dayOfWeek
      ? await prisma.availability.count({
          where: {
            dayOfWeek,
            active: true,
            regionCode,
            cityCode,
          },
        })
      : 0;

  await Promise.allSettled(
    eligibleDriverIds.map((driverId) =>
      createNotification({
        userId: String(driverId),
        type: "ride_offer",
        title: "New ride available",
        body: `${rideRow.date} at ${rideRow.startTime} · ${rideDto.totalCost} EGP`,
        data: { rideId: rideRow.id },
      }),
    ),
  );

  return NextResponse.json({
    ok: true,
    offeredToDriverIds: eligibleDriverIds,
    needsManualAssignment,
    diagnostics: {
      regionCode: regionCode ?? null,
      cityCode: cityCode ?? null,
      dayOfWeek,
      startTime: rideRow.startTime,
      endTime: rideRow.endTime,
      vehicleType,
      rideType,
      availabilityCount,
    },
  });
}
