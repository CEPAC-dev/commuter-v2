import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapAvailabilityToDto } from "@/lib/repositories/ride.repo";
import {
  DAYS_OF_WEEK,
  validateAvailabilityWindow,
} from "@/lib/services/availability";
import { shiftsOverlap } from "@/lib/time/availabilityWindow";
import { isRegionCode, regionFromCoordinates } from "@/lib/config/regions";
import type { GeoPoint } from "@/types/geo";
import { loadServiceZones } from "@/lib/geo/zones.server";
import { isPointInAnyZone } from "@/lib/geo/zones";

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

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Availability not found" },
      { status: 404 },
    );
  }

  const row = await prisma.availability.findFirst({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
    include: {
      driver: {
        select: { id: true, name: true, phone: true, email: true },
      },
    },
  });

  if (!row) {
    return NextResponse.json(
      { error: "Availability not found" },
      { status: 404 },
    );
  }

  const record = {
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
  };

  return NextResponse.json(
    { data: record },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Availability not found" },
      { status: 404 },
    );
  }

  const existingRow = await prisma.availability.findFirst({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });
  if (!existingRow)
    return NextResponse.json(
      { error: "Availability not found" },
      { status: 404 },
    );
  const existing = mapAvailabilityToDto(existingRow);

  try {
    const body = await req.json();
    const dayOfWeek = body.dayOfWeek ?? existing.dayOfWeek;
    const origin = body.origin ?? existing.origin;
    const startTime = body.startTime ?? existing.startTime;
    const endTime = body.endTime ?? existing.endTime;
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
    const regionCode =
      regionFromCoordinates(origin.lat, origin.lng) ??
      (isRegionCode(existing.regionCode) ? existing.regionCode : null);
    if (!regionCode || regionCode !== auth.region.code) {
      return NextResponse.json(
        { error: "Availability must belong to the selected Region." },
        { status: 400 },
      );
    }
    const zones = await loadServiceZones(regionCode, auth.region.cityCode);
    if (!zones.length || !isPointInAnyZone([origin.lng, origin.lat], zones)) {
      return NextResponse.json(
        {
          error:
            "Availability origin must be inside the selected City/State service area.",
        },
        { status: 400 },
      );
    }
    const windowError = validateAvailabilityWindow(startTime, endTime);
    if (windowError)
      return NextResponse.json({ error: windowError }, { status: 400 });

    const sameDayShifts = await prisma.availability.findMany({
      where: {
        driverId: existing.driverId,
        regionCode,
        cityCode: auth.region.cityCode,
        dayOfWeek,
        id: { not: id },
      },
      select: { startTime: true, endTime: true },
    });
    if (shiftsOverlap(startTime, endTime, sameDayShifts)) {
      return NextResponse.json(
        { error: "This shift overlaps with another shift on the same day." },
        { status: 400 },
      );
    }

    const updatedRow = await prisma.availability.update({
      where: { id },
      data: {
        dayOfWeek,
        originAddress: origin.address.trim(),
        originLat: origin.lat,
        originLng: origin.lng,
        regionCode,
        cityCode: auth.region.cityCode,
        startTime,
        endTime,
        active: body.active ?? existing.active,
      },
      include: {
        driver: {
          select: { id: true, name: true, phone: true, email: true },
        },
      },
    });

    const updated = {
      ...mapAvailabilityToDto(updatedRow),
      driverId: updatedRow.driver
        ? {
            _id: updatedRow.driver.id,
            id: updatedRow.driver.id,
            name: updatedRow.driver.name,
            phone: updatedRow.driver.phone,
            email: updatedRow.driver.email,
          }
        : null,
    };

    return NextResponse.json(
      { ok: true, data: updated },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Could not update availability." },
      { status: 500 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Availability not found" },
      { status: 404 },
    );
  }

  const result = await prisma.availability.deleteMany({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });
  return result.count
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Availability not found" }, { status: 404 });
}
