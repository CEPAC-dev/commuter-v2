import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { findNearestStations } from "@/lib/db/spatial";
import { mapStationToDto } from "@/lib/mappers/dto";
import {
  RegionAccessError,
  resolveActiveRegion,
} from "@/lib/regions/resolveActiveRegion";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import {
  CAPITAL_CITY_CODES,
  type RegionCode,
} from "@/lib/config/regions";

interface StationSource {
  objectId?: number;
  regionCode?: RegionCode | null;
  cityCode?: string;
  name?: string;
  direction?: string;
  zones?: string;
  description?: string;
  landmark?: string;
  stationType?: string;
  lat?: number;
  lng?: number;
}

function serialize(s: StationSource) {
  return {
    id: s.objectId,
    regionCode: s.regionCode ?? undefined,
    cityCode: s.cityCode,
    name: s.name || s.direction || "",
    direction: s.direction,
    zones: s.zones || "",
    description: s.description || "",
    landmark: s.landmark || "",
    stationType: s.stationType,
    lat: s.lat,
    lng: s.lng,
    popupInfo: [s.description, s.direction, s.landmark, s.stationType]
      .filter(Boolean)
      .join("\n"),
  };
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const stationId = url.searchParams.get("stationId");
  const stationNumber = url.searchParams.get("stationNumber");
  const nearLat = url.searchParams.get("lat");
  const nearLng = url.searchParams.get("lng");

  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let region;
  try {
    region = await resolveActiveRegion({
      userId: session.userId,
      requested: url.searchParams.get("region"),
      requestedCity: url.searchParams.get("cityCode"),
    });
  } catch (error) {
    const status = error instanceof RegionAccessError ? error.status : 403;
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Region access denied.",
      },
      { status },
    );
  }

  const cityCodes =
    region.cityCode === CAPITAL_CITY_CODES[region.code]
      ? [region.cityCode, ""]
      : [region.cityCode];

  if (stationId) {
    if (!isValidEntityId(stationId)) {
      return NextResponse.json({ error: "Station not found" }, { status: 404 });
    }
    const station = await prisma.station.findFirst({
      where: {
        id: stationId,
        regionCode: region.code,
        cityCode: { in: cityCodes },
      },
    });
    if (!station) {
      return NextResponse.json({ error: "Station not found" }, { status: 404 });
    }
    return NextResponse.json({ station: serialize(station) });
  }

  if (stationNumber) {
    const objectId = Number(stationNumber);
    if (!Number.isFinite(objectId)) {
      return NextResponse.json(
        { error: "Invalid stationNumber" },
        { status: 400 },
      );
    }

    const station = await prisma.station.findFirst({
      where: {
        objectId: Math.trunc(objectId),
        regionCode: region.code,
        cityCode: { in: cityCodes },
      },
    });
    if (!station) {
      return NextResponse.json({ error: "Station not found" }, { status: 404 });
    }
    return NextResponse.json({ station: serialize(station) });
  }

  // Optional PostGIS GIST spatial proximity query when ?lat=&lng= are supplied
  if (nearLat !== null && nearLng !== null) {
    const lat = Number(nearLat);
    const lng = Number(nearLng);
    const radiusMeters = Number(url.searchParams.get("radiusMeters") ?? 3000);
    const limit = Number(url.searchParams.get("limit") ?? 15);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      const nearby = await findNearestStations({
        lat,
        lng,
        regionCode: region.code,
        cityCode: region.cityCode,
        radiusMeters: Number.isFinite(radiusMeters) ? radiusMeters : 3000,
        limit: Number.isFinite(limit) ? limit : 15,
      });
      return NextResponse.json({
        stations: nearby.map((n) => ({
          ...serialize({
            objectId: n.objectId,
            regionCode: region.code,
            cityCode: region.cityCode,
            name: n.name,
            direction: n.direction,
            zones: n.zones,
            stationType: n.stationType,
            lat: n.lat,
            lng: n.lng,
          }),
          distanceMeters: n.distanceMeters,
        })),
      });
    }
  }

  const stations = await prisma.station.findMany({
    where: {
      regionCode: region.code,
      active: true,
      cityCode: { in: cityCodes },
    },
  });
  return NextResponse.json({ stations: stations.map(serialize) });
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
  }

  const objectId = Number(body.objectId ?? body.sourceObjectId);
  if (!Number.isInteger(objectId) || objectId < 0) {
    return NextResponse.json(
      { error: "A non-negative objectId is required." },
      { status: 400 },
    );
  }

  const duplicate = await prisma.station.findUnique({
    where: {
      regionCode_cityCode_objectId: {
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        objectId,
      },
    },
    select: { id: true },
  });
  if (duplicate)
    return NextResponse.json(
      { error: "That objectId already exists in this City/State." },
      { status: 409 },
    );

  const station = await prisma.station.create({
    data: {
      id: newEntityId(),
      objectId,
      sourceObjectId: objectId,
      sourceKind: "manual",
      name: String(body.name ?? ""),
      direction: String(body.direction ?? ""),
      zones: String(body.zones ?? ""),
      description: String(body.description ?? ""),
      stationType: String(body.stationType ?? ""),
      landmark: String(body.landmark ?? ""),
      lat,
      lng,
      active: body.active !== false,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });

  await prisma.stationAuditLog.create({
    data: {
      id: newEntityId(),
      action: "manual_create",
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
      actorId: auth.userId,
      stationId: station.id,
      metadata: {
        objectId: station.objectId,
        after: JSON.parse(JSON.stringify(mapStationToDto(station))),
      },
    },
  });

  return NextResponse.json({ station: serialize(station) }, { status: 201 });
}
