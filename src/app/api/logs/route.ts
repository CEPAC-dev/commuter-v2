import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { mapAuditLogToDto } from "@/lib/repositories/comms.repo";
import { getSession } from "@/lib/auth/session";
import { adminAuth } from "@/lib/middleware/adminAuth";

/**
 * GET /api/logs
 * Get logs with optional filters
 * Query params:
 *   - tripId: filter by tripId
 *   - userId: filter by userId
 *   - driverId: filter by driverId
 *   - action: filter by action
 *   - status: filter by status
 *   - limit: number of logs (default 50)
 *   - skip: pagination offset (default 0)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await adminAuth();
    if (!auth.authorized) return auth.response;

    const searchParams = request.nextUrl.searchParams;
    const tripId = searchParams.get("tripId");
    const userId = searchParams.get("userId");
    const driverId = searchParams.get("driverId");
    const action = searchParams.get("action");
    const status = searchParams.get("status");
    const limit = parseInt(searchParams.get("limit") || "50");
    const skip = parseInt(searchParams.get("skip") || "0");

    // Build filter object
    const where: Prisma.AuditLogWhereInput = {};
    if (tripId) where.tripId = tripId;
    if (userId) where.userId = userId;
    if (driverId) where.driverId = driverId;
    if (action) where.action = action;
    if (status) where.status = status;

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return NextResponse.json(
      {
        success: true,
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
    console.error("[GET /api/logs]", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch logs" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/logs
 * Create a new log entry
 * Body:
 *   - tripId: ObjectId
 *   - userId: ObjectId
 *   - driverId?: ObjectId
 *   - status: string (new status)
 *   - previousStatus?: string
 *   - action: string
 *   - description: string
 *   - metadata?: object
 *   - actorType: 'system' | 'user' | 'driver' | 'admin'
 *   - actorId?: ObjectId
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const body = await request.json();
    const {
      tripId,
      userId,
      driverId,
      status,
      previousStatus,
      action,
      description,
      metadata,
    } = body;

    // Validate required fields
    if (!tripId || !userId || !status || !action || !description) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Missing required fields: tripId, userId, status, action, description",
        },
        { status: 400 },
      );
    }

    if (!isValidEntityId(tripId)) {
      return NextResponse.json(
        { success: false, error: "Trip not found" },
        { status: 404 },
      );
    }

    // Verify trip exists
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { userId: true, driverId: true },
    });
    if (!trip) {
      return NextResponse.json(
        { success: false, error: "Trip not found" },
        { status: 404 },
      );
    }

    const ownsTrip =
      trip.userId === session.userId ||
      (trip.driverId ?? "") === session.userId;
    if (session.role !== "admin" && !ownsTrip) {
      return NextResponse.json(
        { success: false, error: "Forbidden" },
        { status: 403 },
      );
    }

    const actorType = session.role === "passenger" ? "user" : session.role;

    // Create log
    const log = await prisma.auditLog.create({
      data: {
        id: newEntityId(),
        tripId,
        userId: trip.userId,
        driverId: trip.driverId ?? driverId ?? null,
        status,
        previousStatus: previousStatus || null,
        action,
        description,
        metadata: (metadata || {}) as unknown as Prisma.InputJsonValue,
        actorType,
        actorId: session.userId,
      },
    });

    return NextResponse.json(
      { success: true, data: mapAuditLogToDto(log) },
      { status: 201 },
    );
  } catch (error) {
    console.error("[POST /api/logs]", error);
    return NextResponse.json(
      { success: false, error: "Failed to create log" },
      { status: 500 },
    );
  }
}
