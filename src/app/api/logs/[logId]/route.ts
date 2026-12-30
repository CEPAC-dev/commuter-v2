import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapAuditLogToDto } from "@/lib/repositories/comms.repo";
import { getSession } from "@/lib/auth/session";
import { adminAuth } from "@/lib/middleware/adminAuth";

/**
 * GET /api/logs/:logId
 * Get a specific log by ID
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ logId: string }> },
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { logId } = await params;
    if (!isValidEntityId(logId)) {
      return NextResponse.json(
        { success: false, error: "Log not found" },
        { status: 404 },
      );
    }

    const log = await prisma.auditLog.findFirst({
      where:
        session.role === "admin"
          ? { id: logId }
          : {
              id: logId,
              OR: [{ userId: session.userId }, { driverId: session.userId }],
            },
    });

    if (!log) {
      return NextResponse.json(
        { success: false, error: "Log not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { success: true, data: mapAuditLogToDto(log) },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/logs/:logId]", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch log" },
      { status: 500 },
    );
  }
}

/**
 * DELETE /api/logs/:logId
 * Delete a specific log by ID (admin only)
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ logId: string }> },
) {
  try {
    const auth = await adminAuth();
    if (!auth.authorized) return auth.response;

    const { logId } = await params;
    if (!isValidEntityId(logId)) {
      return NextResponse.json(
        { success: false, error: "Log not found" },
        { status: 404 },
      );
    }

    const deleted = await prisma.auditLog.deleteMany({
      where: { id: logId },
    });

    if (deleted.count === 0) {
      return NextResponse.json(
        { success: false, error: "Log not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { success: true, message: "Log deleted successfully" },
      { status: 200 },
    );
  } catch (error) {
    console.error("[DELETE /api/logs/:logId]", error);
    return NextResponse.json(
      { success: false, error: "Failed to delete log" },
      { status: 500 },
    );
  }
}
