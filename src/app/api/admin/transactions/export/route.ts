import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { parseFilters, buildTxWhere } from "../route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = [
  "Transaction Reference",
  "Date",
  "User ID",
  "User Name",
  "User Email",
  "User Phone",
  "Trip ID",
  "Booking ID",
  "Payment ID",
  "Type",
  "Amount",
  "Currency",
  "Status",
  "Kashier Order",
  "Kashier Transactions",
  "Description",
];

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_EXPORT);
  if (!auth.authorized) return auth.response;

  const filters = parseFilters(req.nextUrl.searchParams);
  const where = await buildTxWhere(filters);

  const encoder = new TextEncoder();
  const userCache = new Map<
    string,
    { name?: string | null; email?: string | null; phone?: string | null }
  >();

  async function hydrateUsers(ids: string[]) {
    const missing = ids.filter((id) => id && !userCache.has(id));
    if (missing.length === 0) return;
    const rows = await prisma.user.findMany({
      where: { id: { in: missing } },
      select: { id: true, name: true, email: true, phone: true },
    });
    for (const u of rows) {
      userCache.set(u.id, u);
    }
    for (const id of missing) {
      if (!userCache.has(id)) userCache.set(id, {});
    }
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(
          encoder.encode(HEADERS.map(csvCell).join(",") + "\n"),
        );
        const batchSize = 500;
        let skip = 0;

        while (true) {
          const batch = await prisma.walletTransaction.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: batchSize,
          });
          if (batch.length === 0) break;

          await hydrateUsers(
            Array.from(new Set(batch.map((b) => b.userId).filter(Boolean))),
          );

          for (const doc of batch) {
            const u = userCache.get(doc.userId) ?? {};
            const row = [
              doc.id,
              doc.createdAt.toISOString(),
              doc.userId ?? "",
              u.name ?? "",
              u.email ?? "",
              u.phone ?? "",
              doc.tripId ?? "",
              doc.bookingId ?? "",
              doc.paymentId ?? "",
              doc.type ?? "",
              fromMinor(doc.amountMinor),
              "EGP",
              doc.status ?? "",
              doc.kashierOrderId ?? "",
              Array.isArray(doc.kashierTransactionIds)
                ? doc.kashierTransactionIds.join(";")
                : "",
              doc.description ?? "",
            ];
            controller.enqueue(
              encoder.encode(row.map(csvCell).join(",") + "\n"),
            );
          }

          if (batch.length < batchSize) break;
          skip += batchSize;
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  const fname = `transactions-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(stream as unknown as BodyInit, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fname}"`,
    },
  });
}
