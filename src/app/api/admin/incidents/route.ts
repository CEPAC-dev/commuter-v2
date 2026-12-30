import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

const INCIDENT_STATUSES = ["open", "resolved"] as const;

export async function GET(request: Request) {
  const authorization = await adminAuth();
  if (!authorization.authorized) return authorization.response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") ?? "open";
  if (!INCIDENT_STATUSES.includes(status as (typeof INCIDENT_STATUSES)[number])) {
    return NextResponse.json(
      { errorCode: "INVALID_STATUS", error: "Status must be open or resolved." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const page = Math.max(
    1,
    Number.parseInt(searchParams.get("page") ?? "1", 10) || 1,
  );
  const requestedLimit =
    Number.parseInt(searchParams.get("limit") ?? "20", 10) || 20;
  const limit = Math.min(50, Math.max(1, requestedLimit));

  const where = { status };
  const [incidents, total, openCount] = await Promise.all([
    prisma.rideIncident.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        rideId: true,
        driverId: true,
        type: true,
        rideStatusAtReport: true,
        status: true,
        createdAt: true,
        resolution: true,
        resolvedAt: true,
      },
    }),
    prisma.rideIncident.count({ where }),
    prisma.rideIncident.count({ where: { status: "open" } }),
  ]);

  const rideIds = Array.from(new Set(incidents.map((i) => i.rideId)));
  const rides = rideIds.length
    ? await prisma.ride.findMany({
        where: { id: { in: rideIds } },
        select: { id: true, rideNumber: true },
      })
    : [];
  const rideNumbers = new Map(
    rides.map((ride) => [ride.id, ride.rideNumber ?? null]),
  );

  return NextResponse.json(
    {
      incidents: incidents.map((incident) => ({
        id: incident.id,
        rideId: incident.rideId,
        rideNumber: rideNumbers.get(incident.rideId) ?? null,
        driverId: incident.driverId,
        type: incident.type,
        rideStatusAtReport: incident.rideStatusAtReport,
        status: incident.status,
        createdAt: incident.createdAt,
        resolution: incident.resolution,
        resolvedAt: incident.resolvedAt,
      })),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      openCount,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
