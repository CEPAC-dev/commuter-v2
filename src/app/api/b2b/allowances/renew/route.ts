import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  B2bAllowanceError,
  renewOrganizationAllowancePeriods,
} from "@/lib/services/b2b/allowanceEngine";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "allowances:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const now = new Date();
  const year =
    body?.year !== undefined ? Number(body.year) : now.getUTCFullYear();
  const month =
    body?.month !== undefined ? Number(body.month) : now.getUTCMonth() + 1;

  try {
    const data = await renewOrganizationAllowancePeriods({
      organizationId: auth.organization.id,
      year,
      month,
      actor: auth.actor,
    });
    return NextResponse.json({ organization: auth.organization, data });
  } catch (err) {
    if (err instanceof B2bAllowanceError) {
      return NextResponse.json(
        { errorCode: err.errorCode, error: err.message },
        { status: err.httpStatus },
      );
    }
    throw err;
  }
}
