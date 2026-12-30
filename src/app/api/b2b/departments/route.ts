import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { listDepartments, upsertDepartment } from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "departments:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listDepartments(auth.organization.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "departments:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!body?.name || typeof body.name !== "string" || !body.name.trim()) {
    return NextResponse.json(
      { error: "Department name is required" },
      { status: 400 },
    );
  }

  const data = await upsertDepartment(
    auth.organization.id,
    {
      name: body.name,
      nameAr: typeof body.nameAr === "string" ? body.nameAr : undefined,
    },
    auth.actor,
  );
  return NextResponse.json({ data }, { status: 201 });
}
