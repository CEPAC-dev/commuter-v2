import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import { listTenantAuditLogs } from "@/lib/b2b/audit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "audit:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const take = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const entityType = req.nextUrl.searchParams.get("entityType") ?? undefined;

  const data = await listTenantAuditLogs({
    tenantType: "fleet_provider",
    tenantId: auth.provider.id,
    entityType,
    take: Number.isFinite(take) ? take : 50,
  });

  return NextResponse.json({
    provider: auth.provider,
    data,
  });
}
