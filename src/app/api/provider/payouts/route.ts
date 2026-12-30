import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  listProviderPayoutRequests,
  requestProviderPayout,
} from "@/lib/repositories/fleet-finance.repo";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "wallet:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listProviderPayoutRequests(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "wallet:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const amount = Number(body?.amount);
  if (
    !body?.payoutNumber ||
    typeof body.payoutNumber !== "string" ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return NextResponse.json(
      { error: "payoutNumber and positive amount are required" },
      { status: 400 },
    );
  }

  try {
    const data = await requestProviderPayout({
      providerId: auth.provider.id,
      payoutNumber: body.payoutNumber,
      amountMajor: amount,
      note: typeof body.note === "string" ? body.note : undefined,
      actor: auth.actor,
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      return NextResponse.json(
        { error: "Payout number already exists for this provider" },
        { status: 409 },
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to request payout";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
