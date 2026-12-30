import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { mapAvailabilityToDto } from "@/lib/repositories/ride.repo";
import {
  DAYS_OF_WEEK,
  validateAvailabilityWindow,
} from "@/lib/services/availability";
import { shiftsOverlap } from "@/lib/time/availabilityWindow";
import { findNearestStation } from "@/lib/geo/stations";
import { regionFromCoordinates } from "@/lib/config/regions";
import {
  RegionAccessError,
  resolveActiveRegion,
} from "@/lib/regions/resolveActiveRegion";
import { loadServiceZones } from "@/lib/geo/zones.server";
import { isPointInAnyZone } from "@/lib/geo/zones";
import type { GeoPoint } from "@/types/geo";

function validPoint(value: unknown): value is GeoPoint {
  const point = value as GeoPoint;
  return Boolean(
    point &&
      typeof point.address === "string" &&
      point.address.trim() &&
      typeof point.lat === "number" &&
      typeof point.lng === "number",
  );
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const driverId = req.nextUrl.searchParams.get("driverId") ?? undefined;
  const dayOfWeek = req.nextUrl.searchParams.get("dayOfWeek") ?? undefined;
  const where: Prisma.AvailabilityWhereInput = {
    regionCode: auth.region.code,
    cityCode: auth.region.cityCode,
  };
  if (driverId) where.driverId = driverId;
  if (
    dayOfWeek &&
    DAYS_OF_WEEK.includes(dayOfWeek as (typeof DAYS_OF_WEEK)[number])
  ) {
    where.dayOfWeek = dayOfWeek;
  }

  const rows = await prisma.availability.findMany({
    where,
    orderBy: [{ driverId: "asc" }, { dayOfWeek: "asc" }],
    include: {
      driver: {
        select: { id: true, name: true, phone: true, email: true },
      },
    },
  });

  const records = rows.map((row) => ({
    ...mapAvailabilityToDto(row),
    driverId: row.driver
      ? {
          _id: row.driver.id,
          id: row.driver.id,
          name: row.driver.name,
          phone: row.driver.phone,
          email: row.driver.email,
        }
      : null,
  }));

  return NextResponse.json(
    { records, totalCount: records.length },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  try {
    const {
      id,
      driverId,
      dayOfWeek,
      origin,
      destination,
      startTime,
      endTime,
      active,
      cityCode,
    } = await req.json();
    if (typeof driverId !== "string" || !driverId.trim())
      return NextResponse.json(
        { error: "driverId is required." },
        { status: 400 },
      );
    if (!DAYS_OF_WEEK.includes(dayOfWeek))
      return NextResponse.json(
        { error: "Invalid dayOfWeek." },
        { status: 400 },
      );
    if (!validPoint(origin))
      return NextResponse.json(
        { error: "Origin is required." },
        { status: 400 },
      );
    if (destination != null && !validPoint(destination))
      return NextResponse.json(
        { error: "Destination must be a valid location." },
        { status: 400 },
      );
    const regionCode = regionFromCoordinates(origin.lat, origin.lng);
    if (
      !regionCode ||
      (destination &&
        regionFromCoordinates(destination.lat, destination.lng) !== regionCode)
    ) {
      return NextResponse.json(
        {
          error:
            "Origin and destination must be inside the same supported region.",
        },
        { status: 400 },
      );
    }
    if (cityCode !== undefined && typeof cityCode !== "string") {
      return NextResponse.json(
        { error: "Invalid City/State." },
        { status: 400 },
      );
    }
    let activeRegion;
    try {
      activeRegion = await resolveActiveRegion({
        userId: auth.userId,
        requested: regionCode,
        requestedCity: cityCode,
      });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "City/State access denied.",
        },
        { status: error instanceof RegionAccessError ? error.status : 403 },
      );
    }
    const zones = await loadServiceZones(
      activeRegion.code,
      activeRegion.cityCode,
    );
    if (
      !zones.length ||
      !isPointInAnyZone([origin.lng, origin.lat], zones) ||
      (destination &&
        !isPointInAnyZone([destination.lng, destination.lat], zones))
    ) {
      return NextResponse.json(
        {
          error:
            "Availability locations must be inside the selected City/State service area.",
        },
        { status: 400 },
      );
    }
    const windowError = validateAvailabilityWindow(startTime, endTime);
    if (windowError)
      return NextResponse.json({ error: windowError }, { status: 400 });

    const driver = isValidEntityId(driverId)
      ? await prisma.driver.findUnique({
          where: { userId: driverId },
          select: { id: true },
        })
      : null;
    if (!driver)
      return NextResponse.json({ error: "Driver not found." }, { status: 404 });

    const sameDayShifts = await prisma.availability.findMany({
      where: {
        driverId,
        regionCode,
        cityCode: activeRegion.cityCode,
        dayOfWeek,
        ...(id ? { id: { not: String(id) } } : {}),
      },
      select: { startTime: true, endTime: true },
    });
    if (shiftsOverlap(startTime, endTime, sameDayShifts)) {
      return NextResponse.json(
        { error: "This shift overlaps with another shift on the same day." },
        { status: 400 },
      );
    }

    const stationDocs = await prisma.station.findMany({
      where: {
        active: true,
        regionCode,
        cityCode: activeRegion.cityCode,
      },
      select: {
        objectId: true,
        name: true,
        lat: true,
        lng: true,
        stationType: true,
      },
    });
    const stations = stationDocs.map((station) => ({
      id: station.objectId,
      name: station.name,
      lat: station.lat,
      lng: station.lng,
      stationType: station.stationType,
      popupInfo: "",
    }));
    const startNearestStation = findNearestStation(
      origin.lat,
      origin.lng,
      stations,
    );
    const destinationNearestStation = destination
      ? findNearestStation(destination.lat, destination.lng, stations)
      : null;
    if (!startNearestStation) {
      return NextResponse.json(
        { error: "No nearby origin station was found for this region." },
        { status: 400 },
      );
    }
    const stationData = (station: typeof startNearestStation) => ({
      id: station.id,
      lat: station.lat,
      lng: station.lng,
      name: station.name,
    });

    const dataPayload = {
      driverId,
      regionCode,
      cityCode: activeRegion.cityCode,
      dayOfWeek,
      originAddress: origin.address.trim(),
      originLat: origin.lat,
      originLng: origin.lng,
      destinationAddress: destination ? destination.address.trim() : null,
      destinationLat: destination ? destination.lat : null,
      destinationLng: destination ? destination.lng : null,
      startNearestStation: stationData(
        startNearestStation,
      ) as Prisma.InputJsonValue,
      destinationNearestStation: destinationNearestStation
        ? (stationData(destinationNearestStation) as Prisma.InputJsonValue)
        : Prisma.DbNull,
      startTime: String(startTime),
      endTime: String(endTime),
      active: active ?? true,
    };

    if (id) {
      if (!isValidEntityId(id)) {
        return NextResponse.json(
          { error: "Shift not found." },
          { status: 404 },
        );
      }
      const existing = await prisma.availability.findFirst({
        where: {
          id,
          driverId,
          regionCode,
          cityCode: activeRegion.cityCode,
        },
        select: { id: true },
      });
      if (!existing) {
        return NextResponse.json(
          { error: "Shift not found." },
          { status: 404 },
        );
      }
      const updated = await prisma.availability.update({
        where: { id },
        data: dataPayload,
      });
      return NextResponse.json({
        ok: true,
        record: mapAvailabilityToDto(updated),
      });
    }

    const created = await prisma.availability.create({
      data: {
        id: newEntityId(),
        ...dataPayload,
      },
    });
    return NextResponse.json({
      ok: true,
      record: mapAvailabilityToDto(created),
    });
  } catch {
    return NextResponse.json(
      { error: "Could not save availability." },
      { status: 500 },
    );
  }
}
