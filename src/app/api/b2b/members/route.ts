import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  isValidClientOrgRole,
  listOrgMembers,
  upsertOrgMember,
} from "@/lib/repositories/b2b.repo";
import { isValidEntityId } from "@/lib/db/ids";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "members:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listOrgMembers(auth.organization.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "members:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!isValidEntityId(body?.userId) || !isValidClientOrgRole(body?.role)) {
    return NextResponse.json(
      {
        error:
          "Valid userId and role (org_admin|hr|accountant|auditor|operations|manager|employee) are required",
      },
      { status: 400 },
    );
  }

  const saved = await upsertOrgMember({
    organizationId: auth.organization.id,
    userId: body.userId,
    role: body.role,
    permissions: Array.isArray(body.permissions) ? body.permissions : undefined,
    deniedPermissions: Array.isArray(body.deniedPermissions)
      ? body.deniedPermissions
      : undefined,
    status:
      body.status === "invited" || body.status === "suspended"
        ? body.status
        : "active",
    actor: auth.actor,
  });

  return NextResponse.json({ data: saved }, { status: 201 });
}
