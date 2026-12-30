import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { ensureVehicleSeed } from "@/lib/db/seedVehicles";
import { listVehiclesWithConfigs } from "@/lib/repositories/catalog.repo";
import { isRegionCode, type RegionCode } from "@/lib/config/regions";
import { vehicleForRegion } from "@/lib/vehicles/regionConfig";
import { getSharedRideWaitingListEnabled } from "@/lib/admin/waitingList";
import { isOperatingCityInRegion } from "@/lib/regions/cities";
import type { VehicleConfig } from "@/lib/config/vehicles";

export async function GET(req: NextRequest) {
  await ensureVehicleSeed();
  const region = req.nextUrl.searchParams.get("region");
  const cityCode = req.nextUrl.searchParams.get("cityCode");
  if (region && !isRegionCode(region)) {
    return NextResponse.json({ error: "Invalid region" }, { status: 400 });
  }
  if (region && !cityCode) {
    return NextResponse.json(
      { error: "cityCode is required with region." },
      { status: 400 },
    );
  }
  if (
    region &&
    cityCode &&
    !(await isOperatingCityInRegion(region as RegionCode, cityCode))
  ) {
    return NextResponse.json({ error: "Invalid City/State." }, { status: 400 });
  }

  const vehicles = (await listVehiclesWithConfigs()) as unknown as Array<
    VehicleConfig & { key: string }
  >;
  const scoped = region
    ? vehicles
        .map((vehicle) =>
          vehicleForRegion(
            vehicle,
            region as RegionCode,
            cityCode ?? undefined,
          ),
        )
        .filter(Boolean)
    : vehicles;

  const settings = await prisma.adminSettings.findFirst({
    orderBy: { createdAt: "asc" },
    select: { sharedRideWaitingListEnabled: true },
  });

  return NextResponse.json({
    vehicles: scoped,
    sharedRideWaitingListEnabled: getSharedRideWaitingListEnabled(
      settings?.sharedRideWaitingListEnabled,
    ),
  });
}
