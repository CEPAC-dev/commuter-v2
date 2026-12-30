import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { buildEligibleMatchTripFilter } from "@/lib/matchingEndpointGuards";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  try {
    const cityDriverRows = await prisma.availability.findMany({
      where: {
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
      },
      select: { driverId: true },
      distinct: ["driverId"],
    });
    const cityDriverIds = cityDriverRows.map((row) => row.driverId);

    const [availabilityRows, driverRows, tripRows] = await Promise.all([
      prisma.availability.findMany({
        where: {
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          active: true,
        },
        select: {
          id: true,
          dayOfWeek: true,
          startTime: true,
          endTime: true,
        },
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      }),
      cityDriverIds.length > 0
        ? prisma.user.findMany({
            where: {
              id: { in: cityDriverIds },
              role: "driver",
            },
            select: {
              id: true,
              name: true,
              phone: true,
              email: true,
            },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
      prisma.trip.findMany({
        where: {
          ...buildEligibleMatchTripFilter(),
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
        },
        select: {
          id: true,
          tripNumber: true,
          date: true,
          pickupTime: true,
          arrivalTime: true,
          pickupAddress: true,
          pickupLat: true,
          pickupLng: true,
          dropoffAddress: true,
          dropoffLat: true,
          dropoffLng: true,
          pickupStation: true,
          dropoffStation: true,
          vehicleType: true,
          rideType: true,
          priceMinor: true,
          numberOfPassengers: true,
          extraPassengers: true,
          userId: true,
        },
        orderBy: [{ date: "asc" }, { pickupTime: "asc" }],
      }),
    ]);

    const availabilities = availabilityRows.map((row) => ({
      _id: row.id,
      id: row.id,
      dayOfWeek: row.dayOfWeek,
      startTime: row.startTime,
      endTime: row.endTime,
    }));

    const drivers = driverRows.map((row) => ({
      _id: row.id,
      id: row.id,
      name: row.name,
      phone: row.phone,
      email: row.email,
    }));

    const trips = tripRows.map((row) => ({
      _id: row.id,
      id: row.id,
      tripNumber: row.tripNumber,
      date: row.date,
      pickupTime: row.pickupTime,
      arrivalTime: row.arrivalTime,
      pickup: {
        address: row.pickupAddress,
        lat: row.pickupLat,
        lng: row.pickupLng,
      },
      dropoff: {
        address: row.dropoffAddress,
        lat: row.dropoffLat,
        lng: row.dropoffLng,
      },
      ...(row.pickupStation != null ? { pickupStation: row.pickupStation } : {}),
      ...(row.dropoffStation != null
        ? { dropoffStation: row.dropoffStation }
        : {}),
      vehicleType: row.vehicleType,
      rideType: row.rideType,
      priceEgp: fromMinor(row.priceMinor),
      numberOfPassengers: row.numberOfPassengers,
      extraPassengers: row.extraPassengers,
      userId: row.userId,
    }));

    return NextResponse.json(
      { data: { availabilities, drivers, trips } },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load matching options";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
