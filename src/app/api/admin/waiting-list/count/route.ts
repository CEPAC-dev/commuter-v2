import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { countWaitingListRows } from "@/lib/admin/waitingList";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const [requestCount, tripCount] = await Promise.all([
    prisma.request.count({ where: { status: "waiting_list" } }),
    prisma.trip.count({ where: { status: "waiting_list", requestId: null } }),
  ]);
  const count = countWaitingListRows(requestCount, tripCount);
  return NextResponse.json({ count });
}
