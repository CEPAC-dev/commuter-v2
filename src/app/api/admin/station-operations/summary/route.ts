import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/prisma";
import { mapStationDatasetToDto } from "@/lib/repositories/catalog.repo";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const regionWhere = {
    regionCode: auth.region.code,
    cityCode: auth.region.cityCode,
  };

  const [state, total, active, byTypeRows, byDirRows, byZoneRows, pending, failed] =
    await Promise.all([
      prisma.stationRegionState.findUnique({
        where: {
          regionCode_cityCode: regionWhere,
        },
      }),
      prisma.station.count({ where: regionWhere }),
      prisma.station.count({ where: { ...regionWhere, active: true } }),
      prisma.station.groupBy({
        by: ["stationType"],
        where: regionWhere,
        _count: { _all: true },
      }),
      prisma.station.groupBy({
        by: ["direction"],
        where: regionWhere,
        _count: { _all: true },
      }),
      prisma.station.groupBy({
        by: ["zones"],
        where: regionWhere,
        _count: { _all: true },
        orderBy: { _count: { zones: "desc" } },
        take: 20,
      }),
      prisma.stationDataset.count({
        where: {
          ...regionWhere,
          status: { in: ["UPLOADED", "VALIDATING", "VALID"] },
        },
      }),
      prisma.stationDataset.count({
        where: {
          ...regionWhere,
          status: "INVALID",
        },
      }),
    ]);

  const activeDatasetRow = state?.activeDatasetVersionId
    ? await prisma.stationDataset.findFirst({
        where: {
          id: state.activeDatasetVersionId,
          ...regionWhere,
        },
      })
    : null;

  return NextResponse.json({
    region: auth.region.config,
    activeDataset: activeDatasetRow
      ? mapStationDatasetToDto(activeDatasetRow)
      : null,
    statistics: {
      total,
      active,
      inactive: total - active,
      byType: byTypeRows.map((g) => ({
        _id: g.stationType,
        count: g._count._all,
      })),
      byDirection: byDirRows.map((g) => ({
        _id: g.direction,
        count: g._count._all,
      })),
      byZone: byZoneRows.map((g) => ({
        _id: g.zones,
        count: g._count._all,
      })),
      pending,
      failed,
    },
  });
}
