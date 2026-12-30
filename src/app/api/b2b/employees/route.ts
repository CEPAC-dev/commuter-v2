import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { createEmployee, listEmployees } from "@/lib/repositories/b2b.repo";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "employees:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listEmployees(auth.organization.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "employees:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!body?.employeeCode || !body?.name || !body?.phone) {
    return NextResponse.json(
      { error: "employeeCode, name and phone are required" },
      { status: 400 },
    );
  }
  try {
    const data = await createEmployee(auth.organization.id, body, auth.actor);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      return NextResponse.json(
        { error: "Employee code already exists" },
        { status: 409 },
      );
    }
    throw err;
  }
}
