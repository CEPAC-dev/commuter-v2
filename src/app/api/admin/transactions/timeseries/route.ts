import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Daily revenue + transaction-count series for the Transactions page chart. */
export async function GET(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_REPORTS);
  if (!auth.authorized) return auth.response;

  const searchParams = req.nextUrl.searchParams;
  const dateFromParam = searchParams.get("dateFrom");
  const dateToParam = searchParams.get("dateTo");
  const parsedFrom = dateFromParam
    ? new Date(`${dateFromParam}T00:00:00.000Z`)
    : null;
  const parsedTo = dateToParam
    ? new Date(`${dateToParam}T23:59:59.999Z`)
    : null;
  const hasValidFrom = parsedFrom && !Number.isNaN(parsedFrom.getTime());
  const hasValidTo = parsedTo && !Number.isNaN(parsedTo.getTime());

  const since = hasValidFrom ? new Date(parsedFrom) : new Date();
  if (!hasValidFrom) since.setDate(since.getDate() - 29);
  since.setHours(0, 0, 0, 0);
  const until = hasValidTo ? new Date(parsedTo) : new Date();
  until.setHours(23, 59, 59, 999);
  if (until < since) {
    return NextResponse.json(
      { error: "dateTo must be on or after dateFrom" },
      { status: 400 },
    );
  }
  const days = Math.floor((until.getTime() - since.getTime()) / 86_400_000) + 1;
  if (days > 366) {
    return NextResponse.json(
      { error: "Date range cannot exceed 366 days" },
      { status: 400 },
    );
  }

  const [collectedRows, byTypeRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{ day_key: string; sum_minor: bigint; cnt: number }>
    >`
      SELECT
        TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day_key,
        COALESCE(SUM(amount_minor), 0)::bigint AS sum_minor,
        COUNT(*)::int AS cnt
      FROM public.wallet_transactions
      WHERE created_at >= ${since}
        AND created_at <= ${until}
        AND type = 'payment_captured'
        AND status = 'completed'
      GROUP BY 1
      ORDER BY 1 ASC
    `,
    prisma.walletTransaction.groupBy({
      by: ["type"],
      where: {
        createdAt: { gte: since, lte: until },
      },
      _count: { _all: true },
    }),
  ]);

  const byDate = new Map(
    collectedRows.map((row) => [
      row.day_key,
      {
        sumEgp: fromMinor(BigInt(row.sum_minor)),
        count: Number(row.cnt),
      },
    ]),
  );

  const series: { date: string; sumEgp: number; count: number }[] = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(since);
    d.setDate(d.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    const row = byDate.get(key);
    series.push({
      date: key,
      sumEgp: row?.sumEgp ?? 0,
      count: row?.count ?? 0,
    });
  }

  const byTypeSorted = [...byTypeRows].sort(
    (a, b) => b._count._all - a._count._all,
  );

  return NextResponse.json({
    series,
    byType: byTypeSorted.map((row) => ({
      type: row.type,
      count: row._count._all,
    })),
  });
}
