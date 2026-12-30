import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapStationDatasetToDto } from "@/lib/repositories/catalog.repo";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const rows = await prisma.stationDataset.findMany({
    where: {
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
    orderBy: { version: "desc" },
    take: 100,
  });

  return NextResponse.json({
    region: auth.region.config,
    datasets: rows.map((ds) => mapStationDatasetToDto(ds)),
  });
}
