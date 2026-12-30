import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapStationToDto } from "@/lib/mappers/dto";
import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Prisma } from "@prisma/client";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const q = req.nextUrl.searchParams.get("q")?.trim();
  const active = req.nextUrl.searchParams.get("active");
  const stationType = req.nextUrl.searchParams.get("stationType")?.trim();
  const zone = req.nextUrl.searchParams.get("zone")?.trim();
  const direction = req.nextUrl.searchParams.get("direction")?.trim();
  const page = Math.max(Number(req.nextUrl.searchParams.get("page") ?? 1), 1);
  const requestedLimit = req.nextUrl.searchParams.get("limit") ?? "40";
  const limit =
    requestedLimit === "all"
      ? 0
      : Math.min(Math.max(Number(requestedLimit), 1), 100);

  const where: Prisma.StationWhereInput = {
    regionCode: auth.region.code,
    cityCode: auth.region.cityCode,
  };
  if (active === "true" || active === "false")
    where.active = active === "true";
  if (stationType) where.stationType = stationType;
  if (zone) where.zones = zone;
  if (direction) where.direction = direction;
  if (q) {
    const number = Number(q);
    where.OR = [
      ...(Number.isInteger(number) ? [{ objectId: number }] : []),
      { name: { contains: q, mode: "insensitive" } },
      { landmark: { contains: q, mode: "insensitive" } },
      { zones: { contains: q, mode: "insensitive" } },
    ];
  }

  const [rows, total, zoneGroups, typeGroups] = await Promise.all([
    prisma.station.findMany({
      where,
      orderBy: { objectId: "asc" },
      ...(limit ? { skip: (page - 1) * limit, take: limit } : {}),
    }),
    prisma.station.count({ where }),
    prisma.station.findMany({
      where: { ...where, NOT: { zones: "" } },
      distinct: ["zones"],
      select: { zones: true },
    }),
    prisma.station.findMany({
      where: { ...where, NOT: { stationType: "" } },
      distinct: ["stationType"],
      select: { stationType: true },
    }),
  ]);

  return NextResponse.json({
    stations: rows.map(mapStationToDto),
    page,
    limit: requestedLimit,
    total,
    totalPages: limit ? Math.ceil(total / limit) : 1,
    filters: {
      zones: zoneGroups.map((z) => z.zones).sort(),
      stationTypes: typeGroups.map((t) => t.stationType).sort(),
    },
  });
}
