import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapPromoCodeUsageToDto } from "@/lib/repositories/growth.repo";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Invalid promo code id." },
      { status: 400 },
    );
  }

  const [rows, totalCount] = await Promise.all([
    prisma.promoCodeUsage.findMany({
      where: { promoCodeId: id },
      orderBy: { createdAt: "desc" },
    }),
    prisma.promoCodeUsage.count({ where: { promoCodeId: id } }),
  ]);

  const userIds = Array.from(new Set(rows.map((r) => r.userId).filter(Boolean)));
  const tripIds = Array.from(new Set(rows.map((r) => r.tripId).filter(Boolean)));

  const [users, trips] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, phone: true },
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
          },
        })
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const tripMap = new Map(trips.map((t) => [t.id, t]));

  return NextResponse.json({
    totalCount,
    items: rows.map((row) =>
      mapPromoCodeUsageToDto(row, {
        user: userMap.get(row.userId) ?? null,
        trip: tripMap.get(row.tripId) ?? null,
      }),
    ),
  });
}
