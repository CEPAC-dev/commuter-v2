import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Financial reports. All aggregates are computed from COMPLETED / SUCCESS
 * statuses only — reserved and pending money is reported separately.
 */
export async function GET(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_REPORTS);
  if (!auth.authorized) return auth.response;

  const sp = req.nextUrl.searchParams;
  const financialView = (sp.get("financialView") ?? "all") as
    | "all"
    | "refundable"
    | "net_collected";
  const rawFrom = sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : null;
  const rawTo = sp.get("dateTo") ? new Date(sp.get("dateTo")!) : null;
  const dateFrom =
    rawFrom && !Number.isNaN(rawFrom.getTime()) ? rawFrom : null;
  const dateTo = rawTo && !Number.isNaN(rawTo.getTime()) ? rawTo : null;

  const createdAtFilter: Prisma.DateTimeFilter | undefined =
    dateFrom || dateTo
      ? {
          ...(dateFrom ? { gte: dateFrom } : {}),
          ...(dateTo ? { lte: dateTo } : {}),
        }
      : undefined;

  const txDateWhere: Prisma.WalletTransactionWhereInput = createdAtFilter
    ? { createdAt: createdAtFilter }
    : {};
  const payDateWhere: Prisma.PaymentWhereInput = createdAtFilter
    ? { createdAt: createdAtFilter }
    : {};

  const [
    walletCollected,
    kashierCollected,
    walletRefunded,
    kashierRefunded,
    refunds,
    reservationsHeld,
    pending,
    failed,
    byType,
    paidPayments,
    refundableCandidates,
  ] = await Promise.all([
    prisma.walletTransaction.aggregate({
      where: { ...txDateWhere, type: "payment_captured", status: "completed" },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.payment.aggregate({
      where: { ...payDateWhere, overallStatus: "paid" },
      _sum: { gatewayAmountMinor: true },
      _count: { _all: true },
    }),
    prisma.walletTransaction.aggregate({
      where: { ...txDateWhere, type: "refund", status: "completed" },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.walletTransaction.aggregate({
      where: {
        ...txDateWhere,
        type: "payment_refund_partial",
        status: "completed",
      },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.walletTransaction.aggregate({
      where: {
        ...txDateWhere,
        type: { in: ["refund", "payment_refund_partial"] },
        status: "completed",
      },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.walletTransaction.aggregate({
      where: { ...txDateWhere, type: "payment_reserved", status: "pending" },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.walletTransaction.count({
      where: { ...txDateWhere, status: "pending" },
    }),
    prisma.walletTransaction.count({
      where: { ...txDateWhere, status: "failed" },
    }),
    prisma.walletTransaction.groupBy({
      by: ["type", "status"],
      where: txDateWhere,
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
    prisma.payment.aggregate({
      where: { ...payDateWhere, overallStatus: "paid" },
      _sum: {
        totalMinor: true,
        walletAmountMinor: true,
        gatewayAmountMinor: true,
      },
      _count: { _all: true },
    }),
    prisma.payment.findMany({
      where: {
        ...payDateWhere,
        overallStatus: { in: ["paid", "partially_refunded"] },
      },
      select: { totalMinor: true, refundedMinor: true },
    }),
  ]);

  let refundableMinor = BigInt(0);
  for (const p of refundableCandidates) {
    const diff = p.totalMinor - p.refundedMinor;
    if (diff > BigInt(0)) {
      refundableMinor += diff;
    }
  }

  const totalCollectedEgp = fromMinor(
    paidPayments._sum.totalMinor ?? BigInt(0),
  );
  const totalRefundedEgp = fromMinor(refunds._sum.amountMinor ?? BigInt(0));
  const totalWalletRefundedEgp = fromMinor(
    walletRefunded._sum.amountMinor ?? BigInt(0),
  );
  const totalKashierRefundedEgp = fromMinor(
    kashierRefunded._sum.amountMinor ?? BigInt(0),
  );
  const netCollectedEgp = totalCollectedEgp - totalRefundedEgp;

  return NextResponse.json({
    view: financialView,
    dateFrom: dateFrom?.toISOString() ?? null,
    dateTo: dateTo?.toISOString() ?? null,
    completed: {
      walletVolumeEgp: fromMinor(
        walletCollected._sum.amountMinor ?? BigInt(0),
      ),
      walletTxCount: walletCollected._count._all,
      kashierVolumeEgp: fromMinor(
        kashierCollected._sum.gatewayAmountMinor ?? BigInt(0),
      ),
      kashierTxCount: kashierCollected._count._all,
      totalCollectedEgp,
      paidPaymentsCount: paidPayments._count._all,
    },
    refunds: {
      totalWalletRefundedEgp,
      totalKashierRefundedEgp,
      totalRefundedEgp,
      refundCount: refunds._count._all,
    },
    refundable: {
      refundableEgp: fromMinor(refundableMinor),
      refundablePaymentsCount: refundableCandidates.length,
    },
    inflight: {
      reservedEgp: fromMinor(reservationsHeld._sum.amountMinor ?? BigInt(0)),
      reservationCount: reservationsHeld._count._all,
      pendingTxCount: pending,
    },
    failures: { failedTxCount: failed },
    net: {
      netCollectedEgp,
    },
    breakdown: byType.map((b) => ({
      type: b.type,
      status: b.status,
      sumEgp: fromMinor(b._sum.amountMinor ?? BigInt(0)),
      count: b._count._all,
    })),
  });
}
