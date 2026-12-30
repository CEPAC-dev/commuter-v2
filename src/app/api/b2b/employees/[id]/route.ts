import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { updateEmployee } from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireClientOrgPermission({
    permission: "employees:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const data = await updateEmployee(auth.organization.id, id, body, auth.actor);
  if (!data) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }
  return NextResponse.json({ data });
}
