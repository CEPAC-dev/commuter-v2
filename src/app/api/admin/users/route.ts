import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapUserToDto } from "@/lib/mappers/dto";

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { searchParams } = new URL(req.url);
  const page = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const limit = Number.parseInt(searchParams.get("limit") ?? "20", 10);
  const safePage = Number.isFinite(page) && page > 0 ? page : 1;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? limit : 20;
  const skip = (safePage - 1) * safeLimit;

  const [users, totalCount] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      skip,
      take: safeLimit,
      include: { savedAddresses: { orderBy: { sortOrder: "asc" } } },
    }),
    prisma.user.count(),
  ]);

  const userIds = users.map((u) => u.id);
  const grouped = userIds.length
    ? await prisma.referralUsage.groupBy({
        by: ["referrerId"],
        where: { referrerId: { in: userIds } },
        _count: { _all: true },
      })
    : [];

  const referralUsageMap = new Map(
    grouped.map((g) => [g.referrerId, g._count._all]),
  );

  return NextResponse.json({
    users: users.map((user) => ({
      ...mapUserToDto(user),
      referralUsageCount: referralUsageMap.get(user.id) ?? 0,
    })),
    totalCount,
    page: safePage,
    limit: safeLimit,
  });
}
