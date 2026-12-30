import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  getProviderWalletSummary,
  listProviderPayoutRequests,
  listProviderWalletTransactions,
} from "@/lib/repositories/fleet-finance.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "wallet:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const take = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const [wallet, transactions, payouts] = await Promise.all([
    getProviderWalletSummary(auth.provider.id),
    listProviderWalletTransactions(
      auth.provider.id,
      Number.isFinite(take) ? take : 50,
    ),
    listProviderPayoutRequests(auth.provider.id),
  ]);

  return NextResponse.json({
    provider: auth.provider,
    wallet,
    transactions,
    payouts,
  });
}
