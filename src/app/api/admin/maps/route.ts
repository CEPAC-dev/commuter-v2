import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import {
  defaultMapSettings,
  type MapCanvasStyle,
  type MapProviderName,
  type OsmMapThemeName,
  type StationAssignmentMode,
} from "@/lib/config/mapSettings";
import { isRegionCode, type RegionCode } from "@/lib/config/regions";

function isProvider(value: unknown): value is MapProviderName {
  return value === "google" || value === "osm";
}

function isCanvasStyle(value: unknown): value is MapCanvasStyle {
  return value === "roadmap" || value === "satellite" || value === "light";
}

function isOsmTheme(value: unknown): value is OsmMapThemeName {
  return (
    value === "default" ||
    value === "app" ||
    value === "midnight" ||
    value === "forest"
  );
}

function isStationAssignmentMode(
  value: unknown,
): value is StationAssignmentMode {
  return value === "shared-vehicles" || value === "zones";
}

function isZoneIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((zoneId) => typeof zoneId === "string" && zoneId.length > 0)
  );
}

export async function GET(request: NextRequest) {
  const regionCode = request.nextUrl.searchParams.get("regionCode");
  const cityCode = request.nextUrl.searchParams
    .get("cityCode")
    ?.trim()
    .toLowerCase();
  if (!isRegionCode(regionCode) || !cityCode) {
    return NextResponse.json(
      { error: "Choose a valid Region and City/State." },
      { status: 400 },
    );
  }
  const auth = await adminAuth(undefined, regionCode, cityCode);
  if (!auth.authorized) return auth.response;

  const stored = await prisma.mapSettings.findUnique({
    where: { regionCode_cityCode: { regionCode, cityCode } },
  });
  const fallback = defaultMapSettings(regionCode, cityCode);
  return NextResponse.json({
    data: stored
      ? {
          regionCode,
          cityCode,
          provider: stored.provider ?? fallback.provider,
          canvasStyle: stored.canvasStyle ?? fallback.canvasStyle,
          osmTheme: stored.osmTheme ?? fallback.osmTheme,
          showStations: stored.showStations ?? fallback.showStations,
          stationAssignmentMode:
            stored.stationAssignmentMode ?? fallback.stationAssignmentMode,
          directPointZoneIds: Array.isArray(stored.directPointZoneIds)
            ? stored.directPointZoneIds
            : fallback.directPointZoneIds,
          stationZoneIds: Array.isArray(stored.stationZoneIds)
            ? stored.stationZoneIds
            : fallback.stationZoneIds,
          showZones: stored.showZones ?? fallback.showZones,
          showZoneLabels: stored.showZoneLabels ?? fallback.showZoneLabels,
          maskOutsideZones:
            stored.maskOutsideZones ?? fallback.maskOutsideZones,
        }
      : fallback,
  });
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const regionCode = body.regionCode as RegionCode;
    const cityCode =
      typeof body.cityCode === "string"
        ? body.cityCode.trim().toLowerCase()
        : "";
    if (
      !isRegionCode(regionCode) ||
      !cityCode ||
      !isProvider(body.provider) ||
      !isCanvasStyle(body.canvasStyle) ||
      !isOsmTheme(body.osmTheme) ||
      !isStationAssignmentMode(body.stationAssignmentMode) ||
      !isZoneIdList(body.directPointZoneIds) ||
      !isZoneIdList(body.stationZoneIds) ||
      body.directPointZoneIds.some((zoneId: string) =>
        body.stationZoneIds.includes(zoneId),
      )
    ) {
      return NextResponse.json(
        { error: "Invalid map configuration." },
        { status: 400 },
      );
    }
    const auth = await adminAuth(undefined, regionCode, cityCode);
    if (!auth.authorized) return auth.response;

    const flags = [
      "showStations",
      "showZones",
      "showZoneLabels",
      "maskOutsideZones",
    ] as const;
    if (flags.some((key) => typeof body[key] !== "boolean")) {
      return NextResponse.json(
        { error: "Map visibility settings must be boolean." },
        { status: 400 },
      );
    }

    const payload = {
      provider: body.provider,
      canvasStyle: body.canvasStyle,
      osmTheme: body.osmTheme,
      showStations: body.showStations,
      stationAssignmentMode: body.stationAssignmentMode,
      directPointZoneIds: body.directPointZoneIds,
      stationZoneIds: body.stationZoneIds,
      showZones: body.showZones,
      showZoneLabels: body.showZoneLabels,
      maskOutsideZones: body.maskOutsideZones,
    };

    const data = await prisma.mapSettings.upsert({
      where: { regionCode_cityCode: { regionCode, cityCode } },
      create: {
        id: newEntityId(),
        regionCode,
        cityCode,
        ...payload,
      },
      update: payload,
    });

    const fallback = defaultMapSettings(regionCode, cityCode);
    return NextResponse.json({
      data: {
        regionCode,
        cityCode,
        provider: data.provider ?? fallback.provider,
        canvasStyle: data.canvasStyle ?? fallback.canvasStyle,
        osmTheme: data.osmTheme ?? fallback.osmTheme,
        showStations: data.showStations ?? fallback.showStations,
        stationAssignmentMode:
          data.stationAssignmentMode ?? fallback.stationAssignmentMode,
        directPointZoneIds: data.directPointZoneIds ?? [],
        stationZoneIds: data.stationZoneIds ?? [],
        showZones: data.showZones ?? fallback.showZones,
        showZoneLabels: data.showZoneLabels ?? fallback.showZoneLabels,
        maskOutsideZones: data.maskOutsideZones ?? fallback.maskOutsideZones,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to save map configuration." },
      { status: 500 },
    );
  }
}
