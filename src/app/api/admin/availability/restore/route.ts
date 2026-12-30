import { NextRequest, NextResponse } from "next/server";
import { Prisma, type RegionCode } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { DAYS_OF_WEEK } from "@/lib/services/availability";
import {
  CAPITAL_CITY_CODES,
  isRegionCode,
  isRegionKey,
  normalizeRegion,
} from "@/lib/config/regions";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseGeoPoint(
  value: unknown,
): { address: string; lat: number; lng: number } | null {
  if (!isPlainObject(value)) return null;
  const address =
    typeof value.address === "string" ? value.address.trim() : "";
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  return { address, lat, lng };
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "A JSON file is required." },
      { status: 400 },
    );
  }

  if (!file.name.toLowerCase().endsWith(".json")) {
    return NextResponse.json(
      { error: "Only JSON files are allowed." },
      { status: 400 },
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    return NextResponse.json({ error: "Invalid JSON file." }, { status: 400 });
  }

  if (!Array.isArray(raw)) {
    return NextResponse.json(
      { error: "The JSON payload must be an array of availability records." },
      { status: 400 },
    );
  }

  const driverIds = [
    ...new Set(
      raw.flatMap((item) =>
        isPlainObject(item) &&
        typeof item.driverId === "string" &&
        isValidEntityId(item.driverId)
          ? [item.driverId]
          : [],
      ),
    ),
  ];
  const drivers = driverIds.length
    ? await prisma.user.findMany({
        where: { id: { in: driverIds } },
        select: { id: true, region: true, defaultRegionCode: true },
      })
    : [];
  const driverRegionById = new Map(
    drivers.map((driver) => [
      driver.id,
      isRegionKey(driver.defaultRegionCode)
        ? normalizeRegion(driver.defaultRegionCode)
        : normalizeRegion(driver.region),
    ]),
  );

  const restoreRecords: Array<{
    recordId: string | null;
    payload: {
      driverId: string;
      regionCode: RegionCode;
      cityCode: string;
      dayOfWeek: string;
      originAddress: string;
      originLat: number;
      originLng: number;
      destinationAddress: string | null;
      destinationLat: number | null;
      destinationLng: number | null;
      startNearestStation: Prisma.InputJsonValue | typeof Prisma.DbNull;
      destinationNearestStation: Prisma.InputJsonValue | typeof Prisma.DbNull;
      startTime: string;
      endTime: string;
      active: boolean;
    };
  }> = [];

  for (const item of raw) {
    if (!isPlainObject(item)) {
      continue;
    }

    const record = item as Record<string, unknown>;
    const recordId =
      typeof record._id === "string" && isValidEntityId(record._id)
        ? record._id
        : typeof record.id === "string" && isValidEntityId(record.id)
          ? record.id
          : null;
    const hasAvailabilityNumber = record.availabilityNumber !== undefined;
    const availabilityNumber = Number(record.availabilityNumber);
    const driverId =
      typeof record.driverId === "string" && isValidEntityId(record.driverId)
        ? record.driverId
        : null;
    const date = typeof record.date === "string" ? record.date : null;
    const startTime =
      typeof record.startTime === "string" ? record.startTime : null;
    const endTime = typeof record.endTime === "string" ? record.endTime : null;
    const dayOfWeek =
      typeof record.dayOfWeek === "string" &&
      DAYS_OF_WEEK.includes(
        record.dayOfWeek as (typeof DAYS_OF_WEEK)[number],
      )
        ? record.dayOfWeek
        : date
          ? DAYS_OF_WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()]
          : null;
    const rawOrigin = record.origin ?? record.startLocation;
    const rawDestination = record.destination ?? record.endLocation;
    const origin = parseGeoPoint(rawOrigin);
    const destination =
      rawDestination == null ? null : parseGeoPoint(rawDestination);
    const regionCode = isRegionCode(record.regionCode)
      ? record.regionCode
      : driverRegionById.get(driverId ?? "");
    const cityCode =
      typeof record.cityCode === "string" && record.cityCode.trim()
        ? record.cityCode.trim().toLowerCase()
        : regionCode
          ? CAPITAL_CITY_CODES[regionCode]
          : null;

    if (
      (hasAvailabilityNumber && !Number.isFinite(availabilityNumber)) ||
      (!recordId && !Number.isFinite(availabilityNumber)) ||
      !driverId ||
      !driverRegionById.has(driverId) ||
      !dayOfWeek ||
      !startTime ||
      !endTime ||
      !regionCode ||
      !cityCode ||
      !origin ||
      (hasAvailabilityNumber && !destination) ||
      (rawDestination != null && !destination)
    ) {
      continue;
    }

    if (
      regionCode !== auth.region.code ||
      cityCode !== auth.region.cityCode
    ) {
      return NextResponse.json(
        {
          error:
            "The backup contains records outside the selected City/State.",
        },
        { status: 400 },
      );
    }

    const startNearest = record.startNearestStation;
    const destNearest =
      record.destinationNearestStation ?? record.endNearestStation;

    restoreRecords.push({
      recordId,
      payload: {
        driverId,
        regionCode,
        cityCode,
        dayOfWeek,
        originAddress: origin.address,
        originLat: origin.lat,
        originLng: origin.lng,
        destinationAddress: destination ? destination.address : null,
        destinationLat: destination ? destination.lat : null,
        destinationLng: destination ? destination.lng : null,
        startNearestStation: isPlainObject(startNearest)
          ? (startNearest as Prisma.InputJsonValue)
          : Prisma.DbNull,
        destinationNearestStation: isPlainObject(destNearest)
          ? (destNearest as Prisma.InputJsonValue)
          : Prisma.DbNull,
        startTime,
        endTime,
        active: record.active !== false,
      },
    });
  }

  let createdCount = 0;
  let updatedCount = 0;

  for (const { recordId, payload } of restoreRecords) {
    const existing = recordId
      ? await prisma.availability.findFirst({
          where: {
            id: recordId,
            regionCode: auth.region.code,
            cityCode: auth.region.cityCode,
          },
          select: { id: true },
        })
      : await prisma.availability.findFirst({
          where: {
            driverId: payload.driverId,
            regionCode: auth.region.code,
            cityCode: auth.region.cityCode,
            dayOfWeek: payload.dayOfWeek,
            startTime: payload.startTime,
          },
          select: { id: true },
        });

    if (existing) {
      await prisma.availability.update({
        where: { id: existing.id },
        data: payload,
      });
      updatedCount += 1;
    } else {
      await prisma.availability.create({
        data: {
          id: recordId ?? newEntityId(),
          ...payload,
        },
      });
      createdCount += 1;
    }
  }

  return NextResponse.json({
    ok: true,
    createdCount,
    updatedCount,
    totalProcessed: raw.length,
  });
}
