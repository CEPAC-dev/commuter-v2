import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { mapWalletToDto } from "@/lib/repositories/ledger.repo";
import {
  getAdminSettings,
  computeWithdrawableBalance,
} from "@/lib/cancellationPolicy";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const statusFilter = searchParams.get("status");

  const settings = await getAdminSettings();

  const where =
    statusFilter &&
    ["pending", "approved", "rejected", "cancelled"].includes(statusFilter)
      ? { status: statusFilter }
      : {};

  const requests = await prisma.withdrawalRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
  });

  const driverIds = Array.from(new Set(requests.map((r) => r.driverId)));

  const [users, wallets] = await Promise.all([
    driverIds.length
      ? prisma.user.findMany({
          where: { id: { in: driverIds } },
          select: { id: true, name: true, email: true, phone: true },
        })
      : Promise.resolve([]),
    driverIds.length
      ? prisma.wallet.findMany({
          where: { userId: { in: driverIds } },
        })
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const walletMap = new Map(wallets.map((w) => [w.userId, mapWalletToDto(w)]));

  const data = requests.map((r) => {
    const driver = userMap.get(r.driverId);
    const wallet = walletMap.get(r.driverId);

    const balanceEgp = wallet?.balanceEgp ?? 0;
    const reserveAmount =
      wallet?.reserveAmount ?? settings.walletReserveAmount ?? 200;
    const pendingWithdrawalAmount = wallet?.pendingWithdrawalAmount ?? 0;
    const owedEgp = wallet?.owedEgp ?? 0;
    const withdrawableEgp = computeWithdrawableBalance(
      balanceEgp,
      reserveAmount,
      pendingWithdrawalAmount,
      owedEgp,
    );

    return {
      id: r.id,
      driverId: r.driverId,
      driverName: driver?.name ?? "Unknown Driver",
      driverEmail: driver?.email ?? "",
      driverPhone: driver?.phone ?? "",
      amountEgp: fromMinor(r.amountMinor),
      status: r.status,
      payoutMethod: r.payoutMethod,
      payoutDestination: r.payoutDestination,
      rejectionReason: r.rejectionReason ?? null,
      requestedAt: r.requestedAt
        ? r.requestedAt.toISOString()
        : r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      wallet: {
        balanceEgp,
        owedEgp,
        reserveAmount,
        pendingWithdrawalAmount,
        withdrawableEgp,
        withdrawalLimit:
          wallet?.withdrawalLimit ?? settings.defaultWithdrawalLimit ?? null,
      },
    };
  });

  return NextResponse.json({ requests: data });
}
