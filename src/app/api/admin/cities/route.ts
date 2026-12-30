import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { mapOperatingCityToDto } from "@/lib/mappers/dto";
import { CAPITAL_CITY_CODES, isRegionCode } from "@/lib/config/regions";
import { ensureOperatingCitySeed } from "@/lib/regions/cities";
import { invalidateVehiclesCache } from "@/lib/db/getVehicles";
import { ensureVehicleSeed } from "@/lib/db/seedVehicles";
import { validateMutationRequest } from "@/lib/security/request";
import { defaultMapSettings } from "@/lib/config/mapSettings";

export async function GET(request: NextRequest) {
  const regionCode = request.nextUrl.searchParams.get("regionCode");
  if (regionCode && !isRegionCode(regionCode)) {
    return NextResponse.json(
      { error: "Choose a valid Region." },
      { status: 400 },
    );
  }
  const auth = regionCode
    ? await adminAuth(undefined, regionCode)
    : await adminAuth();
  if (!auth.authorized) return auth.response;

  await ensureOperatingCitySeed();
  const rows = await prisma.operatingCity.findMany({
    where: regionCode && isRegionCode(regionCode) ? { regionCode } : {},
    orderBy: [{ isCapital: "desc" }, { name: "asc" }],
  });
  return NextResponse.json({ cities: rows.map(mapOperatingCityToDto) });
}

export async function POST(request: NextRequest) {
  const invalid = validateMutationRequest(request);
  if (invalid) return invalid;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const value = body as Record<string, unknown>;
  const regionCode = value.regionCode;
  const cityCode =
    typeof value.cityCode === "string"
      ? value.cityCode.trim().toLowerCase()
      : "";
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const nameAr = typeof value.nameAr === "string" ? value.nameAr.trim() : "";
  const timezone =
    typeof value.timezone === "string" ? value.timezone.trim() : "";
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const mapZoom = Number(value.mapZoom ?? 11);

  if (!isRegionCode(regionCode)) {
    return NextResponse.json(
      { error: "Choose a valid Region." },
      { status: 400 },
    );
  }
  const auth = await adminAuth(undefined, regionCode);
  if (!auth.authorized) return auth.response;

  let validTimezone = true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    validTimezone = false;
  }
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cityCode) ||
    !name ||
    name.length > 100 ||
    !nameAr ||
    nameAr.length > 100 ||
    !timezone ||
    timezone.length > 80 ||
    !validTimezone ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180 ||
    !Number.isInteger(mapZoom) ||
    mapZoom < 1 ||
    mapZoom > 20
  ) {
    return NextResponse.json(
      { error: "Invalid City/State settings." },
      { status: 400 },
    );
  }

  await ensureOperatingCitySeed();
  await ensureVehicleSeed();
  try {
    const capitalCode = CAPITAL_CITY_CODES[regionCode];
    const cityRow = await withTx(async (tx) => {
      const createdCity = await tx.operatingCity.create({
        data: {
          id: newEntityId(),
          regionCode,
          cityCode,
          name,
          nameAr,
          timezone,
          mapCenterLat: lat,
          mapCenterLng: lng,
          mapZoom,
          isCapital: false,
          active: false,
        },
      });

      const capitalMap =
        (await tx.mapSettings.findUnique({
          where: {
            regionCode_cityCode: { regionCode, cityCode: capitalCode },
          },
        })) ??
        (await tx.mapSettings.findUnique({
          where: { regionCode_cityCode: { regionCode, cityCode: "" } },
        }));

      const fallbackMap = defaultMapSettings(regionCode, capitalCode);
      await tx.mapSettings.upsert({
        where: { regionCode_cityCode: { regionCode, cityCode } },
        create: {
          id: newEntityId(),
          regionCode,
          cityCode,
          provider: capitalMap?.provider ?? fallbackMap.provider,
          canvasStyle: capitalMap?.canvasStyle ?? fallbackMap.canvasStyle,
          osmTheme: capitalMap?.osmTheme ?? fallbackMap.osmTheme,
          showStations: capitalMap?.showStations ?? fallbackMap.showStations,
          stationAssignmentMode:
            capitalMap?.stationAssignmentMode ??
            fallbackMap.stationAssignmentMode,
          directPointZoneIds: [],
          stationZoneIds: [],
          showZones: false,
          showZoneLabels: false,
          maskOutsideZones: false,
        },
        update: {},
      });

      const regionalConfigs = await tx.vehicleRegionConfig.findMany({
        where: {
          regionCode,
          cityCode: { in: [capitalCode, ""] },
        },
      });

      const byVehicle = new Map<string, (typeof regionalConfigs)[number]>();
      for (const rc of regionalConfigs) {
        if (!byVehicle.has(rc.vehicleId) || rc.cityCode === capitalCode) {
          byVehicle.set(rc.vehicleId, rc);
        }
      }

      if (byVehicle.size > 0) {
        await tx.vehicleRegionConfig.createMany({
          data: [...byVehicle.values()].map((cap) => ({
            id: newEntityId(),
            vehicleId: cap.vehicleId,
            regionCode,
            cityCode,
            currencyCode: cap.currencyCode,
            pricingConfigured: cap.pricingConfigured,
            active: cap.active,
            rate: cap.rate,
            additionalRate: cap.additionalRate,
            buffer: cap.buffer,
            window: cap.window,
            capacity: cap.capacity,
            occupancy: cap.occupancy,
            minOccupancy: cap.minOccupancy,
            minimumCharge: cap.minimumCharge,
            vehicleTypeNum: cap.vehicleTypeNum,
            tripTypeNum: cap.tripTypeNum,
            sortOrder: cap.sortOrder,
          })),
          skipDuplicates: true,
        });
      }

      return createdCity;
    });

    invalidateVehiclesCache();
    return NextResponse.json(
      { city: mapOperatingCityToDto(cityRow) },
      { status: 201 },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "That City/State code already exists in this Region." },
        { status: 409 },
      );
    }
    console.error("Operating city creation failed:", error);
    return NextResponse.json(
      { error: "Could not create City/State." },
      { status: 500 },
    );
  }
}
