import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getEligibleDriverIds } from "@/lib/services/rideMatching";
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

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const trip = await prisma.trip.findUnique({
    where: { id },
    select: {
      date: true,
      regionCode: true,
      cityCode: true,
      pickupTime: true,
      arrivalTime: true,
      vehicleType: true,
      pickupStation: true,
      dropoffStation: true,
      status: true,
      paymentStatus: true,
      rideId: true,
    },
  });
  if (!trip) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }
  if (
    trip.status !== "submitted" ||
    trip.paymentStatus !== "paid" ||
    trip.rideId
  ) {
    return NextResponse.json({ drivers: [] });
  }

  const dayOfWeek = trip.date ? availabilityDayOfWeek(trip.date) : null;
  if (
    !dayOfWeek ||
    !trip.pickupTime ||
    !trip.arrivalTime ||
    !trip.vehicleType
  ) {
    return NextResponse.json({ drivers: [] });
  }

  const rawEligibleDriverIds = await getEligibleDriverIds({
    _id: id,
    date: trip.date,
    regionCode: trip.regionCode,
    cityCode: trip.cityCode,
    startTime: trip.pickupTime,
    endTime: trip.arrivalTime,
    vehicleType: trip.vehicleType,
    pickupStation: asStationPoint(trip.pickupStation),
    dropoffStation: asStationPoint(trip.dropoffStation),
  });
  const eligibleDriverIds = rawEligibleDriverIds.map(String);
  if (eligibleDriverIds.length === 0) {
    return NextResponse.json({ drivers: [] });
  }

  const availability = await prisma.availability.findMany({
    where: {
      dayOfWeek,
      active: true,
      regionCode: trip.regionCode,
      cityCode: trip.cityCode,
      driverId: { in: eligibleDriverIds },
      startTime: { lte: trip.pickupTime },
      endTime: { gte: trip.arrivalTime },
    },
    select: {
      driverId: true,
      startTime: true,
      endTime: true,
    },
  });

  const driverIds = [
    ...new Set(availability.map((item) => String(item.driverId))),
  ];
  const drivers = driverIds.length
    ? await prisma.user.findMany({
        where: { id: { in: driverIds }, role: "driver" },
        select: { id: true, name: true, phone: true },
      })
    : [];

  const driverMap = new Map(drivers.map((driver) => [driver.id, driver]));

  const matches = availability
    .map((item) => ({
      ...item,
      driver: driverMap.get(String(item.driverId)),
    }))
    .filter((item) => item.driver)
    .map((item) => ({
      _id: item.driver?.id,
      name: item.driver?.name,
      phone: item.driver?.phone,
      startTime: item.startTime,
      endTime: item.endTime,
    }));

  return NextResponse.json(
    { drivers: matches },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
