import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { fromMinor, fromOptionalMinor } from "@/lib/db/money";
import { getOrCreateWallet } from "@/lib/wallet/wallet";
import { reconcileDriverEarnings } from "@/lib/services/tripEarnings";
import {
  computeWithdrawableBalance,
  getAdminSettings,
} from "@/lib/cancellationPolicy";

export async function GET() {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (session.role === "driver") {
    await reconcileDriverEarnings(session.userId);
  }

  const [wallet, txs, settings] = await Promise.all([
    getOrCreateWallet(session.userId),
    prisma.walletTransaction.findMany({
      where: { userId: session.userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    getAdminSettings(),
  ]);

  const transactions = txs.map((t) => ({
    id: t.id,
    type: t.type,
    amountEgp: fromMinor(t.amountMinor),
    status: t.status,
    description: t.description,
    balanceAfterEgp: fromOptionalMinor(t.balanceAfterMinor) ?? null,
    createdAt: t.createdAt.toISOString(),
  }));

  const reserveAmount =
    session.role === "driver"
      ? (wallet.reserveAmount ?? settings.walletReserveAmount ?? 200)
      : 0;
  const withdrawalLimit =
    session.role === "driver"
      ? (wallet.withdrawalLimit ?? settings.defaultWithdrawalLimit ?? null)
      : null;
  const pendingWithdrawalAmount =
    session.role === "driver" ? (wallet.pendingWithdrawalAmount ?? 0) : 0;

  const withdrawableEgp =
    session.role === "driver"
      ? computeWithdrawableBalance(
          wallet.balanceEgp,
          reserveAmount,
          pendingWithdrawalAmount,
          wallet.owedEgp ?? 0,
        )
      : 0;

  return NextResponse.json({
    balanceEgp: wallet.balanceEgp,
    owedEgp: wallet.owedEgp ?? 0,
    reservedBalanceEgp: wallet.reservedBalanceEgp ?? 0,
    reserveAmount,
    pendingWithdrawalAmount,
    withdrawalLimit,
    availableEgp: Math.max(
      0,
      (wallet.balanceEgp ?? 0) - (wallet.reservedBalanceEgp ?? 0),
    ),
    withdrawableEgp,
    status: wallet.status,
    role: session.role,
    transactions,
  });
}
