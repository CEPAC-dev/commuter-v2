import { NextRequest, NextResponse } from "next/server";
import type { PurchaseOrderStatus } from "@prisma/client";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  createPurchaseOrder,
  listPurchaseOrders,
} from "@/lib/repositories/b2b-finance.repo";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "po:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const statusParam = req.nextUrl.searchParams.get("status");
  const validStatuses = new Set<PurchaseOrderStatus>([
    "draft",
    "pending_approval",
    "approved",
    "rejected",
    "funded",
    "cancelled",
  ]);
  const status =
    statusParam && validStatuses.has(statusParam as PurchaseOrderStatus)
      ? (statusParam as PurchaseOrderStatus)
      : undefined;

  return NextResponse.json({
    organization: auth.organization,
    data: await listPurchaseOrders(auth.organization.id, status),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "po:create",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const amount = Number(body?.amount);
  if (
    !body?.poNumber ||
    typeof body.poNumber !== "string" ||
    !body?.title ||
    typeof body.title !== "string" ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return NextResponse.json(
      { error: "poNumber, title, and a positive amount are required" },
      { status: 400 },
    );
  }

  try {
    const data = await createPurchaseOrder({
      organizationId: auth.organization.id,
      poNumber: body.poNumber,
      amountMajor: amount,
      currencyCode: auth.organization.currencyCode,
      title: body.title,
      description:
        typeof body.description === "string" ? body.description : undefined,
      billingReference:
        typeof body.billingReference === "string"
          ? body.billingReference
          : null,
      submitForApproval: Boolean(body.submitForApproval ?? true),
      actorUserId: auth.actor.userId,
      actorRole: auth.actor.tenantRole,
      isPlatformOverride: auth.actor.isPlatformOverride,
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      return NextResponse.json(
        { error: "Purchase order number already exists for this organization" },
        { status: 409 },
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to create purchase order";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
