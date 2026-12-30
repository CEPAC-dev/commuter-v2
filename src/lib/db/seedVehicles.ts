import "server-only";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { VEHICLE_LIST } from "@/lib/config/vehicles";
import {
  CAPITAL_CITY_CODES,
  getCurrencyConfig,
  REGION_CODES,
  VEHICLE_REGIONS,
} from "@/lib/config/regions";

/** One-time-compatible seed. Existing admin edits are never overwritten. */
export async function ensureVehicleSeed() {
  const seeded = await prisma.vehicleCatalogState.findUnique({
    where: { key: "default-v1" },
    select: { id: true },
  });

  if (!seeded) {
    for (let sortOrder = 0; sortOrder < VEHICLE_LIST.length; sortOrder++) {
      const vehicle = VEHICLE_LIST[sortOrder];
      const existing = await prisma.vehicle.findUnique({
        where: { key: vehicle.key },
        select: { id: true },
      });
      if (existing) continue;

      const regions = VEHICLE_REGIONS[vehicle.key];
      const regionCodes =
        regions === "all" ? [...REGION_CODES] : [...(regions ?? [])];
      const vehicleId = newEntityId();

      await prisma.vehicle.create({
        data: {
          id: vehicleId,
          key: vehicle.key,
          label: vehicle.label,
          rate: vehicle.rate,
          additionalRate: vehicle.additional_rate ?? 0,
          ride: vehicle.ride,
          buffer: vehicle.buffer,
          window: vehicle.window,
          capacity: vehicle.capacity,
          occupancy: vehicle.occupancy,
          minOccupancy: vehicle.min_occupancy,
          minimumCharge: vehicle.minimum_charge ?? 0,
          vehicleTypeNum: vehicle.vehicle_type ?? 0,
          tripTypeNum: vehicle.trip_type ?? 0,
          regionCodes,
          sortOrder,
          active: true,
          regionConfigs: {
            create: regionCodes.map((regionCode) => ({
              id: newEntityId(),
              regionCode,
              cityCode: CAPITAL_CITY_CODES[regionCode],
              currencyCode: getCurrencyConfig(regionCode).code,
              pricingConfigured: false,
              active: true,
              rate: vehicle.rate,
              additionalRate: vehicle.additional_rate ?? 0,
              buffer: vehicle.buffer,
              window: vehicle.window,
              capacity: vehicle.capacity,
              occupancy: vehicle.occupancy,
              minOccupancy: vehicle.min_occupancy,
              minimumCharge: vehicle.minimum_charge ?? 0,
              vehicleTypeNum: vehicle.vehicle_type ?? 0,
              tripTypeNum: vehicle.trip_type ?? 0,
              sortOrder,
            })),
          },
        },
      });
    }

    await prisma.vehicleCatalogState.upsert({
      where: { key: "default-v1" },
      create: { id: newEntityId(), key: "default-v1" },
      update: {},
    });
  }

  // Upgrade any vehicle missing regional configs without overwriting existing values.
  const withoutConfigs = await prisma.vehicle.findMany({
    where: { regionConfigs: { none: {} } },
  });
  for (const v of withoutConfigs) {
    if (!v.regionCodes.length) continue;
    await prisma.vehicleRegionConfig.createMany({
      data: v.regionCodes.map((regionCode) => ({
        id: newEntityId(),
        vehicleId: v.id,
        regionCode,
        cityCode: CAPITAL_CITY_CODES[regionCode],
        currencyCode: getCurrencyConfig(regionCode).code,
        pricingConfigured: false,
        active: v.active,
        rate: v.rate,
        additionalRate: v.additionalRate,
        buffer: v.buffer,
        window: v.window,
        capacity: v.capacity,
        occupancy: v.occupancy,
        minOccupancy: v.minOccupancy,
        minimumCharge: v.minimumCharge,
        vehicleTypeNum: v.vehicleTypeNum,
        tripTypeNum: v.tripTypeNum,
        sortOrder: v.sortOrder,
      })),
      skipDuplicates: true,
    });
  }

  // Upgrade any regional config with blank cityCode to the region's capital city.
  const blankCityConfigs = await prisma.vehicleRegionConfig.findMany({
    where: { cityCode: "" },
  });
  for (const rc of blankCityConfigs) {
    const cap = CAPITAL_CITY_CODES[rc.regionCode];
    const alreadyExists = await prisma.vehicleRegionConfig.findUnique({
      where: {
        vehicleId_regionCode_cityCode: {
          vehicleId: rc.vehicleId,
          regionCode: rc.regionCode,
          cityCode: cap,
        },
      },
      select: { id: true },
    });
    if (alreadyExists) {
      await prisma.vehicleRegionConfig.delete({ where: { id: rc.id } });
    } else {
      await prisma.vehicleRegionConfig.update({
        where: { id: rc.id },
        data: { cityCode: cap },
      });
    }
  }
}
