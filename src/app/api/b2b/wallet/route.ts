import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  getOrgWalletSummary,
  listOrgWalletTransactions,
} from "@/lib/repositories/b2b-finance.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "wallet:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const take = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const [wallet, transactions] = await Promise.all([
    getOrgWalletSummary(auth.organization.id),
    listOrgWalletTransactions(
      auth.organization.id,
      Number.isFinite(take) ? take : 50,
    ),
  ]);

  return NextResponse.json({
    organization: auth.organization,
    wallet,
    transactions,
  });
}
