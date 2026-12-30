import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapOperatingCityToDto } from "@/lib/mappers/dto";
import { isRegionCode } from "@/lib/config/regions";
import { validateMutationRequest } from "@/lib/security/request";
import type { Prisma } from "@prisma/client";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ cityCode: string }> },
) {
  const invalid = validateMutationRequest(request);
  if (invalid) return invalid;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const value = body as Record<string, unknown>;
  if (!isRegionCode(value.regionCode)) {
    return NextResponse.json(
      { error: "Choose a valid Region." },
      { status: 400 },
    );
  }
  const auth = await adminAuth(undefined, value.regionCode);
  if (!auth.authorized) return auth.response;
  const { cityCode } = await params;

  const existingCity = await prisma.operatingCity.findUnique({
    where: {
      regionCode_cityCode: {
        regionCode: value.regionCode,
        cityCode,
      },
    },
  });
  if (!existingCity) {
    return NextResponse.json(
      { error: "City/State not found." },
      { status: 404 },
    );
  }

  const update: Prisma.OperatingCityUpdateInput = {};
  for (const field of ["name", "nameAr", "timezone"] as const) {
    if (value[field] !== undefined) {
      if (
        typeof value[field] !== "string" ||
        !value[field].trim() ||
        value[field].trim().length > (field === "timezone" ? 80 : 100)
      ) {
        return NextResponse.json(
          { error: `Invalid ${field}.` },
          { status: 400 },
        );
      }
      update[field] = value[field].trim();
    }
  }
  if (typeof value.timezone === "string") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value.timezone.trim() });
    } catch {
      return NextResponse.json({ error: "Invalid timezone." }, { status: 400 });
    }
  }
  if (value.mapCenter !== undefined) {
    if (
      !value.mapCenter ||
      typeof value.mapCenter !== "object" ||
      Array.isArray(value.mapCenter)
    ) {
      return NextResponse.json(
        { error: "Invalid map center." },
        { status: 400 },
      );
    }
    const mapCenter = value.mapCenter as Record<string, unknown>;
    if (
      typeof mapCenter.lat !== "number" ||
      !Number.isFinite(mapCenter.lat) ||
      mapCenter.lat < -90 ||
      mapCenter.lat > 90 ||
      typeof mapCenter.lng !== "number" ||
      !Number.isFinite(mapCenter.lng) ||
      mapCenter.lng < -180 ||
      mapCenter.lng > 180
    ) {
      return NextResponse.json(
        { error: "Invalid map center." },
        { status: 400 },
      );
    }
    update.mapCenterLat = mapCenter.lat;
    update.mapCenterLng = mapCenter.lng;
  }
  if (value.active !== undefined) {
    if (typeof value.active !== "boolean") {
      return NextResponse.json(
        { error: "Invalid active flag." },
        { status: 400 },
      );
    }
    if (value.active && !existingCity.isCapital) {
      const stationCount = await prisma.station.count({
        where: { regionCode: value.regionCode, cityCode },
      });
      const nextZones =
        value.zoneFeatures !== undefined
          ? value.zoneFeatures
          : existingCity.zoneFeatures;
      const zoneCount = Array.isArray(nextZones) ? nextZones.length : 0;
      if (stationCount === 0 || zoneCount === 0) {
        return NextResponse.json(
          {
            error:
              "Configure at least one station and a service zone before activation.",
          },
          { status: 409 },
        );
      }
    }
    update.active = value.active;
  }
  if (value.zoneFeatures !== undefined) {
    if (
      !Array.isArray(value.zoneFeatures) ||
      value.zoneFeatures.length === 0 ||
      value.zoneFeatures.some((feature) => {
        if (!feature || typeof feature !== "object" || Array.isArray(feature)) {
          return true;
        }
        const geometry = (feature as { geometry?: unknown }).geometry;
        if (
          !geometry ||
          typeof geometry !== "object" ||
          Array.isArray(geometry)
        ) {
          return true;
        }
        const shape = geometry as { type?: unknown; coordinates?: unknown };
        return (
          !["Polygon", "MultiPolygon"].includes(String(shape.type)) ||
          !Array.isArray(shape.coordinates)
        );
      })
    ) {
      return NextResponse.json(
        {
          error:
            "Provide at least one valid Polygon or MultiPolygon service zone.",
        },
        { status: 400 },
      );
    }
    update.zoneFeatures = value.zoneFeatures as Prisma.InputJsonValue;
  }

  const city = await prisma.operatingCity.update({
    where: { id: existingCity.id },
    data: update,
  });
  return NextResponse.json({ city: mapOperatingCityToDto(city) });
}
