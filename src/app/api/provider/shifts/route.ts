import { NextRequest, NextResponse } from "next/server";
import type { ProviderShiftStatus } from "@prisma/client";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  listProviderShifts,
  upsertProviderShift,
} from "@/lib/repositories/fleet.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "shifts:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listProviderShifts(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "shifts:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (
    !body?.name ||
    typeof body.startTime !== "string" ||
    typeof body.endTime !== "string"
  ) {
    return NextResponse.json(
      { error: "name, startTime, and endTime are required" },
      { status: 400 },
    );
  }

  const validStatuses = new Set<ProviderShiftStatus>([
    "planned",
    "live",
    "completed",
    "cancelled",
  ]);
  const status =
    body.status && validStatuses.has(body.status as ProviderShiftStatus)
      ? (body.status as ProviderShiftStatus)
      : undefined;

  const saved = await upsertProviderShift(
    auth.provider.id,
    {
      name: String(body.name),
      nameAr: typeof body.nameAr === "string" ? body.nameAr : undefined,
      startTime: body.startTime,
      endTime: body.endTime,
      coverageZone:
        typeof body.coverageZone === "string" ? body.coverageZone : undefined,
      targetDrivers:
        body.targetDrivers !== undefined
          ? Number(body.targetDrivers)
          : undefined,
      status,
    },
    auth.actor,
  );

  return NextResponse.json({ data: saved }, { status: 201 });
}
