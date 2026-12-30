import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";

const REPORT_STATUSES = ["open", "reviewed", "dismissed"] as const;

function identityOf(
  user:
    | {
        id: string;
        name: string;
        email: string | null;
        phone: string;
        userNumber: number | null;
      }
    | undefined,
) {
  return user
    ? {
        id: user.id,
        name: user.name ?? "",
        email: user.email ?? "",
        phone: user.phone ?? "",
        userNumber: user.userNumber ?? null,
      }
    : null;
}

export async function GET(req: Request) {
  const authorization = await adminAuth();
  if (!authorization.authorized) return authorization.response;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status") ?? "open";
  if (
    status !== "all" &&
    !REPORT_STATUSES.includes(status as (typeof REPORT_STATUSES)[number])
  ) {
    return NextResponse.json(
      { errorCode: "INVALID_STATUS", error: "Invalid report status filter." },
      { status: 400 },
    );
  }
  const page = Math.max(
    1,
    Number.parseInt(searchParams.get("page") ?? "1", 10) || 1,
  );
  const requestedLimit =
    Number.parseInt(searchParams.get("limit") ?? "20", 10) || 20;
  const limit = Math.min(50, Math.max(1, requestedLimit));
  const where = status === "all" ? {} : { status };

  const [reports, total] = await Promise.all([
    prisma.chatReport.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.chatReport.count({ where }),
  ]);

  const tripIds = Array.from(new Set(reports.map((r) => r.tripId).filter(isValidEntityId)));
  const rideIds = Array.from(new Set(reports.map((r) => r.rideId).filter(isValidEntityId)));
  const [trips, rides] = await Promise.all([
    tripIds.length
      ? prisma.trip.findMany({
          where: { id: { in: tripIds } },
          select: { id: true, tripNumber: true, date: true, userId: true },
        })
      : Promise.resolve([]),
    rideIds.length
      ? prisma.ride.findMany({
          where: { id: { in: rideIds } },
          select: { id: true, rideNumber: true, driverId: true },
        })
      : Promise.resolve([]),
  ]);

  const userIds = Array.from(
    new Set(
      [
        ...reports.map((r) => r.reporterId),
        ...trips.map((t) => t.userId),
        ...rides.map((r) => r.driverId ?? ""),
      ].filter(isValidEntityId),
    ),
  );
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          userNumber: true,
        },
      })
    : [];

  const tripById = new Map(trips.map((t) => [t.id, t]));
  const rideById = new Map(rides.map((r) => [r.id, r]));
  const userById = new Map(users.map((u) => [u.id, u]));

  return NextResponse.json(
    {
      reports: reports.map((report) => {
        const trip = tripById.get(report.tripId);
        const ride = rideById.get(report.rideId);
        return {
          id: report.id,
          tripId: report.tripId,
          rideId: report.rideId,
          reporterRole: report.reporterRole,
          reporter: identityOf(userById.get(report.reporterId)),
          passenger: identityOf(
            trip ? userById.get(trip.userId) : undefined,
          ),
          driver: identityOf(
            ride?.driverId ? userById.get(ride.driverId) : undefined,
          ),
          tripNumber: trip?.tripNumber ?? null,
          tripDate: trip?.date ?? null,
          rideNumber: ride?.rideNumber ?? null,
          reason: report.reason,
          note: report.note ?? "",
          status: report.status,
          adminNote: report.adminNote ?? "",
          snapshot: report.snapshot,
          createdAt: report.createdAt,
          reviewedAt: report.reviewedAt ?? null,
        };
      }),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
