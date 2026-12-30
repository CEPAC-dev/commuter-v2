import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import {
  mapRefundRequestToDto,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!isValidEntityId(id)) {
      return NextResponse.json(
        { error: "Invalid refund request ID." },
        { status: 400 },
      );
    }
    const body = await req.json().catch(() => ({}));
    const reason = body.reason || "Rejected by administrator";

    const updated = await prisma.refundRequest.updateMany({
      where: { id, status: "pending" },
      data: {
        status: "rejected",
        rejectionReason: reason,
        reviewedAt: new Date(),
        reviewedById: session.userId,
      },
    });

    if (updated.count !== 1) {
      return NextResponse.json(
        { error: "Refund request not found or has already been reviewed." },
        { status: 400 },
      );
    }

    const refundReq = await prisma.refundRequest.findUniqueOrThrow({
      where: { id },
    });

    if (refundReq.tripId) {
      const trip = await prisma.trip.findUnique({
        where: { id: refundReq.tripId },
        select: { cancellation: true },
      });
      if (trip) {
        await prisma.trip.update({
          where: { id: refundReq.tripId },
          data: {
            cancellation: mergeJsonRecord(trip.cancellation, {
              refundStatus: "rejected",
            }),
          },
        });
      }
    }

    try {
      await prisma.auditLog.create({
        data: {
          id: newEntityId(),
          tripId: refundReq.tripId,
          userId: refundReq.passengerId,
          status: "rejected",
          action: "refund_request_rejected",
          description: reason,
          actorType: "admin",
          actorId: session.userId,
          metadata: {
            refundRequestId: refundReq.id,
            tripId: refundReq.tripId,
            passengerId: refundReq.passengerId,
            refundAmount: fromMinor(refundReq.refundMinor),
            tier: refundReq.tier,
            reason,
          },
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: "Refund request rejected.",
      refundRequest: mapRefundRequestToDto(refundReq),
    });
  } catch (error: unknown) {
    console.error("Error rejecting refund request:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Internal server error",
      },
      { status: 500 },
    );
  }
}
