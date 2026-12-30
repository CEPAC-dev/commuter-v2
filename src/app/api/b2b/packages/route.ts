import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { listPackages, upsertPackage } from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "packages:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listPackages(auth.organization.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "packages:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const monthlyBudget = Number(body?.monthlyBudget);
  if (
    !body?.name ||
    typeof body.name !== "string" ||
    !body.name.trim() ||
    !Number.isFinite(monthlyBudget) ||
    monthlyBudget < 0
  ) {
    return NextResponse.json(
      { error: "Package name and valid monthlyBudget are required" },
      { status: 400 },
    );
  }

  const data = await upsertPackage(
    auth.organization.id,
    {
      name: body.name,
      nameAr: typeof body.nameAr === "string" ? body.nameAr : undefined,
      monthlyBudget,
      monthlyKmLimit:
        body.monthlyKmLimit !== undefined
          ? Number(body.monthlyKmLimit)
          : undefined,
      dailyTripLimit:
        body.dailyTripLimit === null
          ? null
          : body.dailyTripLimit !== undefined
            ? Number(body.dailyTripLimit)
            : undefined,
      allowedVehicleKeys: Array.isArray(body.allowedVehicleKeys)
        ? body.allowedVehicleKeys
        : undefined,
      allowScheduled:
        typeof body.allowScheduled === "boolean"
          ? body.allowScheduled
          : undefined,
      allowAirport:
        typeof body.allowAirport === "boolean" ? body.allowAirport : undefined,
      active: typeof body.active === "boolean" ? body.active : undefined,
    },
    auth.actor,
  );
  return NextResponse.json({ data }, { status: 201 });
}
