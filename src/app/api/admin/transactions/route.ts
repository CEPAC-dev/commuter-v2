import { NextRequest, NextResponse } from "next/server";
import type { Prisma, WalletTxStatus, WalletTxType } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor, fromOptionalMinor, toMinor } from "@/lib/db/money";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import {
  isReferralDescriptionCategory,
  type ReferralDescriptionCategory,
} from "@/lib/admin/transactionDescriptionFilters";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface TxFilters {
  search?: string;
  status?: string[];
  type?: string[];
  descriptionCategory?: ReferralDescriptionCategory;
  descriptionSearch?: string;
  paymentMethod?: "wallet" | "kashier" | "mixed" | null;
  financialView?: "all" | "refundable" | "net_collected" | null;
  dateFrom?: Date | null;
  dateTo?: Date | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  userId?: string | null;
  bookingId?: string | null;
}

const VALID_TX_STATUSES = new Set<string>([
  "pending",
  "completed",
  "failed",
  "cancelled",
]);
const VALID_TX_TYPES = new Set<string>([
  "topup",
  "payment",
  "refund",
  "earning",
  "withdrawal",
  "referral_bonus",
  "compensation",
  "payment_reserved",
  "payment_captured",
  "payment_released",
  "kashier_payment",
  "payment_refund_partial",
  "cancellation_penalty",
  "debt_repayment",
]);

function descriptionCategoryClause(
  category: ReferralDescriptionCategory,
): Prisma.WalletTransactionWhereInput {
  const base =
    category === "referrer_bonus"
      ? "Referral bonus"
      : category === "welcome_referral_bonus"
        ? "Welcome referral bonus"
        : "Admin referral welcome bonus";
  return {
    OR: [
      { description: { equals: base, mode: "insensitive" } },
      { description: { equals: `${base} (reconciled)`, mode: "insensitive" } },
    ],
  };
}

export function parseFilters(sp: URLSearchParams): TxFilters {
  const parseNum = (v: string | null) => {
    if (v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const parseDate = (v: string | null) => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const many = (key: string) => sp.getAll(key).filter(Boolean);
  const rawDescriptionCategory = sp.get("descriptionCategory");
  return {
    search: sp.get("search")?.trim() || undefined,
    status: many("status"),
    type: many("type"),
    descriptionCategory: isReferralDescriptionCategory(rawDescriptionCategory)
      ? rawDescriptionCategory
      : undefined,
    descriptionSearch: sp.get("descriptionSearch")?.trim() || undefined,
    paymentMethod:
      (sp.get("paymentMethod") as TxFilters["paymentMethod"]) || null,
    financialView:
      ((sp.get("financialView") as TxFilters["financialView"]) || "all") ===
      "all"
        ? "all"
        : (sp.get("financialView") as TxFilters["financialView"]) || "all",
    dateFrom: parseDate(sp.get("dateFrom")),
    dateTo: parseDate(sp.get("dateTo")),
    minAmount: parseNum(sp.get("minAmount")),
    maxAmount: parseNum(sp.get("maxAmount")),
    userId: sp.get("userId") || null,
    bookingId: sp.get("bookingId") || null,
  };
}

export async function buildTxWhere(
  f: TxFilters,
): Promise<Prisma.WalletTransactionWhereInput> {
  const and: Prisma.WalletTransactionWhereInput[] = [];

  if (f.status && f.status.length) {
    const validStatuses = f.status.filter((s): s is WalletTxStatus =>
      VALID_TX_STATUSES.has(s),
    );
    and.push({ status: { in: validStatuses } });
  }

  const typeConstraints: string[][] = [];
  if (f.type?.length) typeConstraints.push(f.type);
  if (f.descriptionCategory) typeConstraints.push(["referral_bonus"]);

  if (f.userId && isValidEntityId(f.userId)) {
    and.push({ userId: f.userId });
  }
  if (f.bookingId && isValidEntityId(f.bookingId)) {
    and.push({ bookingId: f.bookingId });
  }
  if (f.dateFrom || f.dateTo) {
    and.push({
      createdAt: {
        ...(f.dateFrom ? { gte: f.dateFrom } : {}),
        ...(f.dateTo ? { lte: f.dateTo } : {}),
      },
    });
  }
  if (f.minAmount != null || f.maxAmount != null) {
    and.push({
      amountMinor: {
        ...(f.minAmount != null ? { gte: toMinor(f.minAmount) } : {}),
        ...(f.maxAmount != null ? { lte: toMinor(f.maxAmount) } : {}),
      },
    });
  }

  if (f.search) {
    const s = f.search;
    const or: Prisma.WalletTransactionWhereInput[] = [
      { description: { contains: s, mode: "insensitive" } },
      { kashierOrderId: s },
      { kashierPayoutId: s },
      { kashierTransactionIds: { has: s } },
    ];
    if (isValidEntityId(s)) {
      or.push({ id: s });
      or.push({ paymentId: s });
      or.push({ bookingId: s });
      or.push({ userId: s });
    }
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { email: { contains: s, mode: "insensitive" } },
          { phone: { contains: s, mode: "insensitive" } },
          { name: { contains: s, mode: "insensitive" } },
        ],
      },
      select: { id: true },
      take: 50,
    });
    if (users.length) {
      or.push({ userId: { in: users.map((u) => u.id) } });
    }
    and.push({ OR: or });
  }

  if (f.descriptionCategory) {
    and.push(descriptionCategoryClause(f.descriptionCategory));
  }
  if (f.descriptionSearch) {
    and.push({
      description: { contains: f.descriptionSearch, mode: "insensitive" },
    });
  }

  if (f.paymentMethod) {
    if (f.paymentMethod === "wallet") {
      typeConstraints.push([
        "payment",
        "refund",
        "earning",
        "referral_bonus",
        "payment_captured",
        "payment_released",
        "payment_reserved",
      ]);
    } else if (f.paymentMethod === "kashier") {
      typeConstraints.push([
        "topup",
        "withdrawal",
        "kashier_payment",
        "payment_refund_partial",
      ]);
    } else if (f.paymentMethod === "mixed") {
      and.push({ paymentId: { not: null } });
    }
  }

  if (f.financialView === "refundable") {
    const refundableRows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM public.payments
      WHERE overall_status IN ('paid', 'partially_refunded')
        AND refunded_minor < total_minor
    `;
    and.push({ paymentId: { in: refundableRows.map((p) => p.id) } });
  }

  if (f.financialView === "net_collected") {
    typeConstraints.push([
      "payment_captured",
      "refund",
      "payment_refund_partial",
    ]);
    and.push({ status: "completed" });
  }

  if (typeConstraints.length) {
    const [first, ...remaining] = typeConstraints;
    const allowedTypes = first
      .filter((t) => remaining.every((c) => c.includes(t)))
      .filter((t): t is WalletTxType => VALID_TX_TYPES.has(t));
    and.push({ type: { in: allowedTypes } });
  }

  return and.length > 0 ? { AND: and } : {};
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_VIEW);
  if (!auth.authorized) return auth.response;

  const sp = req.nextUrl.searchParams;
  const filters = parseFilters(sp);
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 25) || 25));

  const where = await buildTxWhere(filters);

  const [total, rows] = await Promise.all([
    prisma.walletTransaction.count({ where }),
    prisma.walletTransaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const userIds = Array.from(
    new Set(rows.map((r) => r.userId).filter(Boolean)),
  );
  const paymentIds = Array.from(
    new Set(rows.map((r) => r.paymentId ?? "").filter(Boolean)),
  );
  const bookingIds = Array.from(
    new Set(rows.map((r) => r.bookingId ?? "").filter(Boolean)),
  );

  const [users, payments, requestTrips, standaloneTrips] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, email: true, phone: true },
        })
      : Promise.resolve([]),
    paymentIds.length
      ? prisma.payment.findMany({
          where: { id: { in: paymentIds } },
          select: {
            id: true,
            totalMinor: true,
            walletAmountMinor: true,
            gatewayAmountMinor: true,
            overallStatus: true,
            bookingId: true,
          },
        })
      : Promise.resolve([]),
    bookingIds.length
      ? prisma.trip.groupBy({
          by: ["requestId"],
          where: { requestId: { in: bookingIds } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    bookingIds.length
      ? prisma.trip.findMany({
          where: { id: { in: bookingIds }, requestId: null },
          select: { id: true },
        })
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const paymentMap = new Map(payments.map((p) => [p.id, p]));
  const tripCountMap = new Map<string, number>();
  for (const g of requestTrips) {
    if (g.requestId) {
      tripCountMap.set(g.requestId, g._count._all);
    }
  }
  for (const st of standaloneTrips) {
    tripCountMap.set(st.id, (tripCountMap.get(st.id) ?? 0) + 1);
  }

  return NextResponse.json({
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
    transactions: rows.map((r) => {
      const u = userMap.get(r.userId);
      const p = r.paymentId ? paymentMap.get(r.paymentId) : null;
      return {
        id: r.id,
        type: r.type,
        status: r.status,
        amountEgp: fromMinor(r.amountMinor),
        currency: "EGP",
        description: r.description,
        balanceAfterEgp: fromOptionalMinor(r.balanceAfterMinor) ?? null,
        createdAt: r.createdAt,
        userId: r.userId || null,
        userName: u?.name ?? null,
        userEmail: u?.email ?? null,
        userPhone: u?.phone ?? null,
        bookingId: r.bookingId ?? null,
        tripCount: r.bookingId ? (tripCountMap.get(r.bookingId) ?? 0) : 0,
        paymentId: r.paymentId ?? null,
        tripId: r.tripId ?? null,
        kashierOrderId: r.kashierOrderId ?? null,
        kashierTransactionIds: r.kashierTransactionIds ?? [],
        payment: p
          ? {
              totalEgp: fromMinor(p.totalMinor),
              walletAmountEgp: fromMinor(p.walletAmountMinor),
              gatewayAmountEgp: fromMinor(p.gatewayAmountMinor),
              overallStatus: p.overallStatus,
            }
          : null,
      };
    }),
  });
}
