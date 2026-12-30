import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/prisma";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const limit = Math.min(
    Math.max(Number(req.nextUrl.searchParams.get("limit") ?? 25), 1),
    100,
  );

  const rows = await prisma.stationAuditLog.findMany({
    where: {
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  const actorIds = Array.from(
    new Set(rows.map((r) => r.actorId).filter(Boolean)),
  );
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const actorMap = new Map(actors.map((a) => [a.id, a]));

  const logs = rows.map((r) => {
    const actor = actorMap.get(r.actorId);
    return {
      _id: r.id,
      action: r.action,
      regionCode: r.regionCode,
      cityCode: r.cityCode,
      datasetVersionId: r.datasetVersionId,
      stationId: r.stationId,
      actorId: actor
        ? { _id: actor.id, name: actor.name, email: actor.email }
        : r.actorId,
      metadata: r.metadata,
      createdAt: r.createdAt,
    };
  });

  return NextResponse.json({ logs });
}
