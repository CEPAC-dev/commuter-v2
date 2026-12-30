import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import { reviewProviderPayout } from "@/lib/repositories/fleet-finance.repo";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // Commuter Platform finance / super_admin only (`contracts:write` is platform-only)
  const auth = await requireFleetProviderPermission({
    permission: "contracts:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const action = body?.action;
  if (action !== "approve" && action !== "settle" && action !== "reject") {
    return NextResponse.json(
      { error: 'Invalid action; expected "approve", "settle", or "reject"' },
      { status: 400 },
    );
  }

  try {
    const data = await reviewProviderPayout({
      providerId: auth.provider.id,
      payoutId: id,
      action,
      bankReference:
        typeof body.bankReference === "string" ? body.bankReference : undefined,
      rejectionReason:
        typeof body.rejectionReason === "string"
          ? body.rejectionReason
          : undefined,
      actor: auth.actor,
    });
    return NextResponse.json({ data });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Payout update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
