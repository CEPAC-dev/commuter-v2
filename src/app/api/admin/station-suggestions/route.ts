import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/prisma";
import { mapStationSuggestionToDto } from "@/lib/repositories/catalog.repo";
import { findZoneAtPoint, getZoneName } from "@/lib/geo/zones";
import { loadServiceZones } from "@/lib/geo/zones.server";
import type { Prisma } from "@prisma/client";

const PAGE_SIZE = 20;
const STATUSES = new Set(["pending", "processing", "approved", "rejected"]);

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  await prisma.stationSuggestion.updateMany({
    where: {
      status: "processing",
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
      updatedAt: { lt: new Date(Date.now() - 15 * 60 * 1000) },
    },
    data: {
      status: "pending",
      reviewedById: null,
      reviewedAt: null,
    },
  });

  const requestedPage = Number(req.nextUrl.searchParams.get("page") ?? "1");
  const page =
    Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const status = req.nextUrl.searchParams.get("status") ?? "pending";
  if (status !== "all" && !STATUSES.has(status)) {
    return NextResponse.json(
      { error: "Invalid status filter." },
      { status: 400 },
    );
  }

  const search = (req.nextUrl.searchParams.get("search") ?? "")
    .trim()
    .slice(0, 100);

  let matchingIds: string[] | null = null;
  if (search) {
    const likePattern = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
    const parsedNum = Number(search);
    const numFilter = Number.isSafeInteger(parsedNum) ? parsedNum : -1;
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
        FROM public.station_suggestions
       WHERE region_code = ${auth.region.code}::"RegionCode"
         AND city_code = ${auth.region.cityCode}
         AND (
           description ILIKE ${likePattern}
           OR COALESCE(requester_snapshot->>'name', '') ILIKE ${likePattern}
           OR COALESCE(requester_snapshot->>'email', '') ILIKE ${likePattern}
           OR COALESCE(requester_snapshot->>'phone', '') ILIKE ${likePattern}
           OR COALESCE(target_location->>'address', '') ILIKE ${likePattern}
           OR request_number = ${numFilter}
           OR COALESCE((requester_snapshot->>'userNumber')::int, -2) = ${numFilter}
         )
    `;
    matchingIds = rows.map((r) => r.id);
  }

  const where: Prisma.StationSuggestionWhereInput = {
    regionCode: auth.region.code,
    cityCode: auth.region.cityCode,
    ...(status !== "all" ? { status } : {}),
    ...(matchingIds !== null ? { id: { in: matchingIds } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.stationSuggestion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.stationSuggestion.count({ where }),
  ]);

  const dtos = rows.map(mapStationSuggestionToDto);
  const zones = dtos.some((r) => !r.zoneName)
    ? await loadServiceZones(auth.region.code, auth.region.cityCode)
    : [];

  return NextResponse.json({
    requests: dtos.map((request) => ({
      ...request,
      zoneName:
        request.zoneName ||
        getZoneName(
          findZoneAtPoint(
            [request.suggestedPoint.lng, request.suggestedPoint.lat],
            zones,
          ),
        ),
    })),
    page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  });
}
