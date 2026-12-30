import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  approvePurchaseOrder,
  fundPurchaseOrder,
} from "@/lib/repositories/b2b-finance.repo";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const action = body?.action;

  if (action !== "approve" && action !== "fund") {
    return NextResponse.json(
      { error: 'Invalid action; expected "approve" or "fund"' },
      { status: 400 },
    );
  }

  const requiredPermission = action === "approve" ? "po:approve" : "po:fund";
  const auth = await requireClientOrgPermission({
    permission: requiredPermission,
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  try {
    if (action === "approve") {
      const data = await approvePurchaseOrder({
        organizationId: auth.organization.id,
        poId: id,
        actorUserId: auth.actor.userId,
        actorRole: auth.actor.tenantRole,
        isPlatformOverride: auth.actor.isPlatformOverride,
      });
      return NextResponse.json({ data });
    }

    const result = await fundPurchaseOrder({
      organizationId: auth.organization.id,
      poId: id,
      actorUserId: auth.actor.userId,
      actorRole: auth.actor.tenantRole,
      isPlatformOverride: auth.actor.isPlatformOverride,
    });
    return NextResponse.json({ data: result });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Purchase order update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
