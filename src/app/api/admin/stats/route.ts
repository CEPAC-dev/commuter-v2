import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { adminAuth } from "@/lib/middleware/adminAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live counts for sidebar quick-stat badges. Kept lightweight (no time-series here). */
export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const [users, trips, rides, availability] = await Promise.all([
    prisma.user.count(),
    prisma.trip.count(),
    prisma.ride.count(),
    prisma.availability.count(),
  ]);

  return NextResponse.json({ users, trips, rides, availability });
}
