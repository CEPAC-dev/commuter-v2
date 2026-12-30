import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { lockOrCreateWallet, prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  computeWalletAdjustment,
  isAdminWalletAdjustmentAuthorized,
  type WalletAdjustmentType,
} from "@/lib/walletPenalty";

function isAdjustmentType(value: unknown): value is WalletAdjustmentType {
  return value === "waive_debt" || value === "refund_penalty";
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ driverId: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  if (!isAdminWalletAdjustmentAuthorized("admin")) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }

  const { driverId } = await params;
  if (!isValidEntityId(driverId)) {
    return NextResponse.json({ error: "Invalid driver ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Invalid adjustment body." },
      { status: 400 },
    );
  }

  const input = body as Record<string, unknown>;
  const type = input.type;
  const amountEgp = input.amountEgp;
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isAdjustmentType(type)) {
    return NextResponse.json(
      { error: "Invalid adjustment type." },
      { status: 400 },
    );
  }
  if (
    typeof amountEgp !== "number" ||
    !Number.isFinite(amountEgp) ||
    amountEgp <= 0 ||
    Math.abs(amountEgp * 100 - Math.round(amountEgp * 100)) > 1e-7
  ) {
    return NextResponse.json(
      {
        error:
          "amountEgp must be a positive amount with at most two decimals.",
      },
      { status: 400 },
    );
  }
  if (!note || note.length > 500) {
    return NextResponse.json(
      { error: "A note of 1 to 500 characters is required." },
      { status: 400 },
    );
  }

  const driver = await prisma.user.findFirst({
    where: { id: driverId, role: "driver" },
    select: { id: true },
  });
  if (!driver) {
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }

  try {
    const result = await withTx(async (tx) => {
      const locked = await lockOrCreateWallet(tx, driverId);
      const adjustment = computeWalletAdjustment({
        type,
        balanceEgp: fromMinor(locked.balance_minor),
        owedEgp: fromMinor(locked.owed_minor),
        amountEgp,
      });

      const appliedAt = new Date();
      const newBalanceMinor = toMinor(adjustment.newBalanceEgp);
      const newOwedMinor = toMinor(adjustment.newOwedEgp);
      const balanceCreditMinor = toMinor(adjustment.balanceCreditEgp);

      const wallet = await tx.wallet.update({
        where: { userId: driverId },
        data: {
          balanceMinor: newBalanceMinor,
          owedMinor: newOwedMinor,
          totalCreditedMinor: locked.total_credited_minor + balanceCreditMinor,
          lastTransactionAt: appliedAt,
        },
      });

      if (balanceCreditMinor > BigInt(0)) {
        await tx.walletTransaction.create({
          data: {
            id: newEntityId(),
            userId: driverId,
            type: "refund",
            amountMinor: balanceCreditMinor,
            status: "completed",
            description: "Admin refunded a driver cancellation penalty.",
            balanceAfterMinor: newBalanceMinor,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          id: newEntityId(),
          userId: auth.userId,
          driverId,
          status: "completed",
          action: "admin_wallet_adjusted",
          description: note,
          actorType: "admin",
          actorId: auth.userId,
          actionTimestamp: appliedAt,
          metadata: {
            type,
            requestedAmountEgp: amountEgp,
            appliedAmountEgp: adjustment.appliedAmountEgp,
            debtReductionEgp: adjustment.debtReductionEgp,
            balanceCreditEgp: adjustment.balanceCreditEgp,
          },
        },
      });

      return {
        balanceEgp: fromMinor(wallet.balanceMinor),
        owedEgp: fromMinor(wallet.owedMinor),
        appliedAmountEgp: adjustment.appliedAmountEgp,
        debtReductionEgp: adjustment.debtReductionEgp,
        balanceCreditEgp: adjustment.balanceCreditEgp,
      };
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Wallet adjustment failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
