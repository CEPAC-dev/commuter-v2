import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapAuditLogToDto } from "@/lib/repositories/comms.repo";
import { getSession } from "@/lib/auth/session";

/**
 * GET /api/logs/trip/:tripId
 * Get all logs for a specific trip
 * Query params:
 *   - limit: number of logs (default 100)
 *   - skip: pagination offset (default 0)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tripId: string }> },
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { tripId } = await params;
    if (session.role !== "admin") {
      if (!isValidEntityId(tripId)) {
        return NextResponse.json(
          { success: false, error: "Forbidden" },
          { status: 403 },
        );
      }
      const ownedTrip = await prisma.trip.findFirst({
        where: {
          id: tripId,
          OR: [{ userId: session.userId }, { driverId: session.userId }],
        },
        select: { id: true },
      });
      if (!ownedTrip) {
        return NextResponse.json(
          { success: false, error: "Forbidden" },
          { status: 403 },
        );
      }
    }
    const searchParams = request.nextUrl.searchParams;
    const limit = parseInt(searchParams.get("limit") || "100");
    const skip = parseInt(searchParams.get("skip") || "0");

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: { tripId },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      prisma.auditLog.count({ where: { tripId } }),
    ]);

    return NextResponse.json(
      {
        success: true,
        tripId,
        data: logs.map(mapAuditLogToDto),
        pagination: {
          total,
          limit,
          skip,
          hasMore: skip + limit < total,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/logs/trip/:tripId]", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch trip logs" },
      { status: 500 },
    );
  }
}
