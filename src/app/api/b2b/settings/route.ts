import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  normalizeOrgPolicyConfig,
  updateOrgSettings,
} from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "org:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const org = await prisma.organization.findUnique({
    where: { id: auth.organization.id },
    select: { policyConfig: true },
  });

  return NextResponse.json({
    organization: auth.organization,
    policyConfig: normalizeOrgPolicyConfig(org?.policyConfig),
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "org:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const policyConfig = await updateOrgSettings(
    auth.organization.id,
    {
      ...(typeof body.unusedAllowanceRollover === "boolean"
        ? { unusedAllowanceRollover: body.unusedAllowanceRollover }
        : {}),
      ...(body.allowScheduleEditMinutesBeforePickup !== undefined &&
      Number.isFinite(Number(body.allowScheduleEditMinutesBeforePickup))
        ? {
            allowScheduleEditMinutesBeforePickup: Number(
              body.allowScheduleEditMinutesBeforePickup,
            ),
          }
        : {}),
      ...(typeof body.requireManagerPoApproval === "boolean"
        ? { requireManagerPoApproval: body.requireManagerPoApproval }
        : {}),
      ...(typeof body.allowAirportOverrideForLeadership === "boolean"
        ? {
            allowAirportOverrideForLeadership:
              body.allowAirportOverrideForLeadership,
          }
        : {}),
    },
    auth.actor,
  );

  return NextResponse.json({ organization: auth.organization, policyConfig });
}
