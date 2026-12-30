import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { listOrganizationTrips } from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "trips:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listOrganizationTrips(auth.organization.id),
  });
}
