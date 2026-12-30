import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { listTenantAuditLogs } from "@/lib/b2b/audit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "audit:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const take = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const entityType = req.nextUrl.searchParams.get("entityType") ?? undefined;

  const data = await listTenantAuditLogs({
    tenantType: "client_org",
    tenantId: auth.organization.id,
    entityType,
    take: Number.isFinite(take) ? take : 50,
  });

  return NextResponse.json({
    organization: auth.organization,
    data,
  });
}
