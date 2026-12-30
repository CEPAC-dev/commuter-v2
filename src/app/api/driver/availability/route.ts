import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { mapAvailabilityToDto } from "@/lib/repositories/ride.repo";
import { getSession } from "@/lib/auth/session";
import { findNearestStation } from "@/lib/geo/stations";
import { resolveActiveRegion } from "@/lib/regions/resolveActiveRegion";
import {
  DAYS_OF_WEEK,
  listDriverAvailability,
  validateAvailabilityWindow,
} from "@/lib/services/availability";
import {
  isValidAvailabilityId,
  normalizeAvailabilityDestination,
  normalizeAvailabilityOrigin,
  shiftsOverlap,
} from "@/lib/time/availabilityWindow";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const region = await resolveActiveRegion({ userId: session.userId });
  const records = await listDriverAvailability(
    session.userId,
    region.code,
    region.cityCode,
  );
  return NextResponse.json({ data: records });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter(
        (id): id is string =>
          typeof id === "string" && isValidAvailabilityId(id),
      )
    : [];
  if (ids.length === 0)
    return NextResponse.json(
      { error: "Select at least one availability shift." },
      { status: 400 },
    );

  const region = await resolveActiveRegion({ userId: session.userId });
  const result = await prisma.availability.deleteMany({
    where: {
      id: { in: ids },
      driverId: session.userId,
      regionCode: region.code,
      cityCode: region.cityCode,
    },
  });
  return NextResponse.json({ ok: true, deletedCount: result.count });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const driver = await prisma.driver.findUnique({
      where: { userId: session.userId },
      select: { verificationStatus: true },
    });
    if (driver?.verificationStatus !== "verified")
      return NextResponse.json(
        { error: "Your profile must be verified before adding availability." },
        { status: 403 },
      );

    const payload = await req.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json(
        { error: "Invalid availability payload." },
        { status: 400 },
      );
    }

    const {
      id,
      dayOfWeek,
      days,
      origin,
      destination,
      startTime,
      endTime,
      active,
    } = payload as {
      id?: unknown;
      dayOfWeek?: unknown;
      days?: unknown;
      origin?: unknown;
      destination?: unknown;
      startTime?: unknown;
      endTime?: unknown;
      active?: unknown;
    };

    const targetDays: string[] = Array.isArray(days)
      ? (days as string[]).filter((d) =>
          DAYS_OF_WEEK.includes(d as (typeof DAYS_OF_WEEK)[number]),
        )
      : typeof dayOfWeek === "string" &&
          DAYS_OF_WEEK.includes(dayOfWeek as (typeof DAYS_OF_WEEK)[number])
        ? [dayOfWeek]
        : [];

    if (targetDays.length === 0) {
      return NextResponse.json(
        { error: "At least one valid day must be selected." },
        { status: 400 },
      );
    }

    const normalizedOrigin = normalizeAvailabilityOrigin(origin);
    if (!normalizedOrigin)
      return NextResponse.json(
        { error: "Origin is required." },
        { status: 400 },
      );
    const normalizedDestination =
      destination == null
        ? null
        : normalizeAvailabilityDestination(destination);
    if (destination != null && !normalizedDestination)
      return NextResponse.json(
        { error: "Destination must be a valid location." },
        { status: 400 },
      );

    const region = await resolveActiveRegion({ userId: session.userId });
    const stationDocs = await prisma.station.findMany({
      where: {
        active: true,
        regionCode: region.code,
        cityCode: region.cityCode,
      },
    });
    const stationPoints = stationDocs.map((station) => ({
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
    const nearestStation = findNearestStation(
      normalizedOrigin.lat,
      normalizedOrigin.lng,
      stationPoints,
    );
    const startNearestStation = nearestStation
      ? {
          id: nearestStation.id,
          lat: nearestStation.lat,
          lng: nearestStation.lng,
          name: nearestStation.name,
        }
      : null;
    const destinationNearest = normalizedDestination
      ? findNearestStation(
          normalizedDestination.lat,
          normalizedDestination.lng,
          stationPoints,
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

    if (id != null && id !== "" && !isValidAvailabilityId(id))
      return NextResponse.json({ error: "Invalid shift id." }, { status: 400 });

    const windowError = validateAvailabilityWindow(startTime, endTime);
    if (windowError)
      return NextResponse.json({ error: windowError }, { status: 400 });

    const DAY_NAMES: Record<string, string> = {
      sun: "Sunday",
      mon: "Monday",
      tue: "Tuesday",
      wed: "Wednesday",
      thu: "Thursday",
      fri: "Friday",
      sat: "Saturday",
    };

    for (const day of targetDays) {
      const sameDayShifts = await prisma.availability.findMany({
        where: {
          driverId: session.userId,
          regionCode: region.code,
          cityCode: region.cityCode,
          dayOfWeek: day,
          ...(id && isValidAvailabilityId(id) ? { id: { not: id } } : {}),
        },
        select: { startTime: true, endTime: true },
      });

      if (
        shiftsOverlap(startTime as string, endTime as string, sameDayShifts)
      ) {
        return NextResponse.json(
          {
            error: `Shift overlaps with another shift on ${DAY_NAMES[day] ?? day} (${startTime}–${endTime}).`,
          },
          { status: 400 },
        );
      }
    }

    const commonData = {
      regionCode: region.code,
      cityCode: region.cityCode,
      originAddress: normalizedOrigin.address,
      originLat: normalizedOrigin.lat,
      originLng: normalizedOrigin.lng,
      destinationAddress: normalizedDestination?.address ?? null,
      destinationLat: normalizedDestination?.lat ?? null,
      destinationLng: normalizedDestination?.lng ?? null,
      startNearestStation: startNearestStation ?? Prisma.DbNull,
      destinationNearestStation: destinationNearestStation ?? Prisma.DbNull,
      startTime: startTime as string,
      endTime: endTime as string,
      active: typeof active === "boolean" ? active : true,
    };

    if (id && isValidAvailabilityId(id)) {
      const updated = await prisma.availability.updateMany({
        where: { id, driverId: session.userId },
        data: {
          dayOfWeek: targetDays[0],
          ...commonData,
        },
      });
      if (updated.count === 0) {
        return NextResponse.json(
          { error: "Shift not found." },
          { status: 404 },
        );
      }
      const row = await prisma.availability.findUniqueOrThrow({ where: { id } });
      const record = mapAvailabilityToDto(row);
      return NextResponse.json(
        { ok: true, record, records: [record] },
        { status: 200 },
      );
    }

    const createdRows = await Promise.all(
      targetDays.map((day) =>
        prisma.availability.create({
          data: {
            id: newEntityId(),
            driverId: session.userId,
            dayOfWeek: day,
            ...commonData,
          },
        }),
      ),
    );
    const createdRecords = createdRows.map(mapAvailabilityToDto);

    return NextResponse.json(
      { ok: true, record: createdRecords[0], records: createdRecords },
      { status: 200 },
    );
  } catch (error) {
    console.error("Driver availability save failed:", error);
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Could not save availability."
            : error instanceof Error
              ? error.message
              : "Could not save availability.",
      },
      { status: 500 },
    );
  }
}
