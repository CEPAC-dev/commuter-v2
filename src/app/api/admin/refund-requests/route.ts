import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { mapRefundRequestToDto } from "@/lib/repositories/ledger.repo";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get("status") || "pending";

    const rows = await prisma.refundRequest.findMany({
      where: statusParam !== "all" ? { status: statusParam } : {},
      orderBy: { requestedAt: "desc" },
    });

    const passengerIds = Array.from(
      new Set(rows.map((r) => r.passengerId).filter(Boolean)),
    );
    const reviewerIds = Array.from(
      new Set(
        rows
          .map((r) => r.reviewedById)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const allUserIds = Array.from(new Set([...passengerIds, ...reviewerIds]));
    const tripIds = Array.from(
      new Set(rows.map((r) => r.tripId).filter(Boolean)),
    );

    const [users, trips] = await Promise.all([
      allUserIds.length
        ? prisma.user.findMany({
            where: { id: { in: allUserIds } },
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              profilePic: true,
            },
          })
        : Promise.resolve([]),
      tripIds.length
        ? prisma.trip.findMany({
            where: { id: { in: tripIds } },
            select: {
              id: true,
              tripNumber: true,
              date: true,
              pickupAddress: true,
              pickupLat: true,
              pickupLng: true,
              dropoffAddress: true,
              dropoffLat: true,
              dropoffLng: true,
              priceMinor: true,
              status: true,
              cancellation: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const tripMap = new Map(trips.map((t) => [t.id, t]));

    const data = rows.map((row) =>
      mapRefundRequestToDto(row, {
        passenger: userMap.get(row.passengerId) ?? null,
        trip: tripMap.get(row.tripId) ?? null,
        reviewedBy: row.reviewedById
          ? (userMap.get(row.reviewedById) ?? null)
          : null,
      }),
    );

    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    console.error("Error fetching refund requests:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Internal server error",
      },
      { status: 500 },
    );
  }
}
