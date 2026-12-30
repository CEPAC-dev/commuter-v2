import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  B2bAllowanceError,
  cancelB2bAllowanceTrip,
  rescheduleEmployeeTrip,
} from "@/lib/services/b2b/allowanceEngine";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const auth = await requireClientOrgPermission({
    permission: "trips:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const { tripId } = await params;
  const body = await req.json().catch(() => null);
  const action = body?.action;

  if (action !== "reschedule" && action !== "cancel") {
    return NextResponse.json(
      { error: 'Invalid action; expected "reschedule" or "cancel"' },
      { status: 400 },
    );
  }

  try {
    if (action === "cancel") {
      const data = await cancelB2bAllowanceTrip({
        organizationId: auth.organization.id,
        tripId,
        reason: typeof body.reason === "string" ? body.reason : undefined,
        actor: auth.actor,
      });
      return NextResponse.json({ data });
    }

    const data = await rescheduleEmployeeTrip({
      organizationId: auth.organization.id,
      tripId,
      newDate: typeof body.newDate === "string" ? body.newDate : undefined,
      newArrivalTime:
        typeof body.newArrivalTime === "string"
          ? body.newArrivalTime
          : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      bypassCutoff:
        Boolean(body.bypassCutoff) &&
        (auth.actor.isPlatformOverride || auth.actor.tenantRole === "org_admin"),
      actor: auth.actor,
    });
    return NextResponse.json({ data });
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
