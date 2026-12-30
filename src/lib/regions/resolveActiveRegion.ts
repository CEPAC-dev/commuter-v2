import "server-only";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  DEFAULT_REGION,
  getRegionBySlug,
  isRegionKey,
  normalizeRegion,
  REGION_CODES,
  REGIONS,
  type RegionCode,
  type RegionConfig,
} from "@/lib/config/regions";
import {
  capitalCityCode,
  ensureOperatingCitySeed,
} from "@/lib/regions/cities";

export class RegionAccessError extends Error {
  constructor(
    public readonly status: 400 | 403,
    message: string,
  ) {
    super(message);
  }
}

export interface ActiveRegion {
  code: RegionCode;
  config: RegionConfig;
  allowedRegionCodes: RegionCode[];
  cityCode: string;
  city: {
    name: string;
    nameAr: string;
    timezone: string;
    mapCenter: { lat: number; lng: number };
    mapZoom: number;
    active: boolean;
  };
}

function requestedRegion(value: string | null | undefined): RegionCode | null {
  if (!value) return null;
  if (isRegionKey(value)) return normalizeRegion(value);
  return getRegionBySlug(value)?.code ?? null;
}

export async function resolveActiveRegion({
  userId,
  requested,
  requestedCity,
  allowInactiveCity = false,
}: {
  userId: string;
  requested?: string | null;
  requestedCity?: string | null;
  allowInactiveCity?: boolean;
}): Promise<ActiveRegion> {
  const requestedCode = requestedRegion(requested);
  if (requested && !requestedCode) {
    throw new RegionAccessError(400, "Invalid region.");
  }
  if (!isValidEntityId(userId)) {
    throw new RegionAccessError(403, "Region access denied.");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      region: true,
      defaultRegionCode: true,
      defaultCityCode: true,
      allowedRegionCodes: true,
    },
  });
  if (!user) throw new RegionAccessError(403, "Region access denied.");

  const configuredAllowed = Array.isArray(user.allowedRegionCodes)
    ? [
        ...new Set(
          user.allowedRegionCodes
            .filter(isRegionKey)
            .map((code) => normalizeRegion(code)),
        ),
      ]
    : [];
  const defaultRegionCode = isRegionKey(user.defaultRegionCode)
    ? normalizeRegion(user.defaultRegionCode)
    : isRegionKey(user.region)
      ? normalizeRegion(user.region)
      : DEFAULT_REGION;

  const allowedRegionCodes =
    user.role === "admin" && configuredAllowed.length === 0
      ? [...REGION_CODES]
      : configuredAllowed.length > 0
        ? configuredAllowed
        : [defaultRegionCode];
  const activeCode = requestedCode ?? defaultRegionCode;
  const effectiveAllowedRegionCodes =
    user.role === "driver" && configuredAllowed.length === 0 && activeCode
      ? [activeCode]
      : allowedRegionCodes;

  if (!activeCode) {
    throw new RegionAccessError(403, "No default region configured.");
  }
  if (!effectiveAllowedRegionCodes.includes(activeCode)) {
    throw new RegionAccessError(403, "Region access denied.");
  }

  const hasRegionCity = await prisma.operatingCity.findFirst({
    where: { regionCode: activeCode },
    select: { id: true },
  });
  if (!hasRegionCity) {
    await ensureOperatingCitySeed();
  }

  const requestedCityCode =
    requestedCity?.trim().toLowerCase() ||
    (typeof user.defaultCityCode === "string" ? user.defaultCityCode : null);

  const savedCity = requestedCityCode
    ? await prisma.operatingCity.findUnique({
        where: {
          regionCode_cityCode: {
            regionCode: activeCode,
            cityCode: requestedCityCode,
          },
        },
      })
    : null;

  if (requestedCity && !savedCity) {
    throw new RegionAccessError(400, "Invalid City/State for this Region.");
  }
  if (savedCity && !savedCity.active && !allowInactiveCity) {
    throw new RegionAccessError(403, "The selected City/State is inactive.");
  }

  const city =
    (savedCity && (savedCity.active || allowInactiveCity) ? savedCity : null) ??
    (await prisma.operatingCity.findFirst({
      where: {
        regionCode: activeCode,
        isCapital: true,
        ...(allowInactiveCity ? {} : { active: true }),
      },
    }));

  if (!city) {
    throw new RegionAccessError(403, "No active City/State is configured.");
  }

  const mapCenter = { lat: city.mapCenterLat, lng: city.mapCenterLng };
  const cityBounds =
    city.boundsMinLat !== null &&
    city.boundsMaxLat !== null &&
    city.boundsMinLng !== null &&
    city.boundsMaxLng !== null
      ? {
          minLat: city.boundsMinLat,
          maxLat: city.boundsMaxLat,
          minLng: city.boundsMinLng,
          maxLng: city.boundsMaxLng,
        }
      : REGIONS[activeCode].map.bounds;

  return {
    code: activeCode,
    config: {
      ...REGIONS[activeCode],
      timezone: city.timezone,
      map: {
        ...REGIONS[activeCode].map,
        defaultCenter: mapCenter,
        defaultZoom: city.mapZoom,
        bounds: cityBounds,
      },
    },
    allowedRegionCodes: effectiveAllowedRegionCodes,
    cityCode: city.cityCode || capitalCityCode(activeCode),
    city: {
      name: city.name,
      nameAr: city.nameAr,
      timezone: city.timezone,
      mapCenter,
      mapZoom: city.mapZoom,
      active: city.active,
    },
  };
}

export function legacyDefaultRegion(): RegionCode {
  return DEFAULT_REGION;
}
