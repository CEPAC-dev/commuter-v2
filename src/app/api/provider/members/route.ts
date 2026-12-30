import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  isValidFleetProviderRole,
  listProviderMembers,
  upsertProviderMember,
} from "@/lib/repositories/fleet.repo";
import { isValidEntityId } from "@/lib/db/ids";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "members:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listProviderMembers(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "members:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (
    !isValidEntityId(body?.userId) ||
    !isValidFleetProviderRole(body?.role)
  ) {
    return NextResponse.json(
      {
        error:
          "Valid userId and role (provider_admin|hr|accountant|auditor|operations|manager|driver) are required",
      },
      { status: 400 },
    );
  }

  const saved = await upsertProviderMember({
    providerId: auth.provider.id,
    userId: body.userId,
    role: body.role,
    status:
      body.status === "invited" || body.status === "suspended"
        ? body.status
        : "active",
    actor: auth.actor,
  });

  return NextResponse.json({ data: saved }, { status: 201 });
}
