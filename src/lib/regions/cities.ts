import "server-only";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { mapOperatingCityToDto } from "@/lib/mappers/dto";
import {
  CAPITAL_CITY_CODES,
  REGIONS,
  type RegionCode,
} from "@/lib/config/regions";

export const CAPITAL_CITIES: Record<
  RegionCode,
  {
    cityCode: string;
    name: string;
    nameAr: string;
  }
> = {
  EGY: { cityCode: "cairo", name: "Cairo", nameAr: "القاهرة" },
  KSA: { cityCode: "riyadh", name: "Riyadh", nameAr: "الرياض" },
  UAE: {
    cityCode: "abu-dhabi",
    name: "Abu Dhabi",
    nameAr: "أبوظبي",
  },
};

export function capitalCityCode(regionCode: RegionCode) {
  return CAPITAL_CITY_CODES[regionCode];
}

export async function ensureOperatingCitySeed() {
  await Promise.all(
    Object.values(REGIONS).map((region) => {
      const capital = CAPITAL_CITIES[region.code];
      const bounds = region.map.bounds;
      return prisma.operatingCity.upsert({
        where: {
          regionCode_cityCode: {
            regionCode: region.code,
            cityCode: capital.cityCode,
          },
        },
        create: {
          id: newEntityId(),
          regionCode: region.code,
          cityCode: capital.cityCode,
          name: capital.name,
          nameAr: capital.nameAr,
          isCapital: true,
          active: true,
          timezone: region.timezone,
          mapCenterLat: region.map.defaultCenter.lat,
          mapCenterLng: region.map.defaultCenter.lng,
          mapZoom: region.map.defaultZoom,
          boundsMinLat: bounds?.minLat ?? null,
          boundsMaxLat: bounds?.maxLat ?? null,
          boundsMinLng: bounds?.minLng ?? null,
          boundsMaxLng: bounds?.maxLng ?? null,
        },
        update: {},
      });
    }),
  );
}

export async function getOperatingCities(
  regionCode?: RegionCode,
  includeInactive = false,
) {
  await ensureOperatingCitySeed();
  const rows = await prisma.operatingCity.findMany({
    where: {
      ...(includeInactive ? {} : { active: true }),
      ...(regionCode ? { regionCode } : {}),
    },
    orderBy: [{ regionCode: "asc" }, { isCapital: "desc" }, { name: "asc" }],
  });
  return rows.map(mapOperatingCityToDto);
}

export async function isOperatingCityInRegion(
  regionCode: RegionCode,
  cityCode: unknown,
) {
  if (typeof cityCode !== "string" || !cityCode.trim()) return false;
  await ensureOperatingCitySeed();
  const found = await prisma.operatingCity.findFirst({
    where: {
      regionCode,
      cityCode: cityCode.trim().toLowerCase(),
      active: true,
    },
    select: { id: true },
  });
  return Boolean(found);
}
