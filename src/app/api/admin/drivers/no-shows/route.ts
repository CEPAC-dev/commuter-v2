import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function noStoreJson(body: unknown, init?: { status?: number }): NextResponse {
  return NextResponse.json(body, {
    ...init,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: NextRequest) {
  const authorization = await adminAuth();
  if (!authorization.authorized) {
    authorization.response.headers.set("Cache-Control", "no-store");
    return authorization.response;
  }

  const rawDays = request.nextUrl.searchParams.get("days");
  const days = rawDays === null ? 30 : Number(rawDays);
  if (
    (rawDays !== null && !/^[1-9]\d*$/.test(rawDays)) ||
    !Number.isSafeInteger(days) ||
    days < 1
  ) {
    return noStoreJson(
      { error: "days must be a positive integer." },
      { status: 400 },
    );
  }
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(since.getTime())) {
    return noStoreJson(
      { error: "days is outside the supported range." },
      { status: 400 },
    );
  }

  try {
    const rows = await prisma.$queryRaw<
      Array<{
        driverId: string;
        name: string | null;
        noShowTripCount: bigint;
        totalRideCount: bigint;
      }>
    >`
      SELECT
        t.driver_id AS "driverId",
        u.name AS "name",
        COUNT(*)::bigint AS "noShowTripCount",
        COUNT(DISTINCT t.ride_id)::bigint AS "totalRideCount"
      FROM public.trips t
      LEFT JOIN public.users u ON u.id = t.driver_id
      WHERE t.status = 'no_show'
        AND t.no_show_at >= ${since}
        AND t.driver_id IS NOT NULL
        AND t.ride_id IS NOT NULL
      GROUP BY t.driver_id, u.name
      ORDER BY COUNT(*) DESC, t.driver_id ASC
    `;

    const drivers = rows.map((r) => ({
      driverId: r.driverId,
      ...(r.name ? { name: r.name } : {}),
      noShowTripCount: Number(r.noShowTripCount),
      totalRideCount: Number(r.totalRideCount),
    }));

    return noStoreJson({ days, drivers });
  } catch (error) {
    console.error("[GET /api/admin/drivers/no-shows]", error);
    return noStoreJson(
      { error: "Failed to load driver no-show counts." },
      { status: 500 },
    );
  }
}
