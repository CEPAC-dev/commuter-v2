import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { getOrCreateReferralSettings } from "@/lib/referral";

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const query = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (!query) {
    return NextResponse.json({ data: [] });
  }

  let whereFilter;
  if (query.startsWith("#")) {
    const cleanQuery = query.replace(/^#\s*/, "").trim();
    if (!/^\d+$/.test(cleanQuery)) {
      return NextResponse.json({ data: [] });
    }
    whereFilter = { userNumber: Number.parseInt(cleanQuery, 10) };
  } else {
    whereFilter = {
      OR: [
        { name: { contains: query, mode: "insensitive" as const } },
        { phone: { contains: query, mode: "insensitive" as const } },
      ],
    };
  }

  const users = await prisma.user.findMany({
    where: whereFilter,
    select: {
      id: true,
      userNumber: true,
      name: true,
      role: true,
      phone: true,
      referralCode: true,
      referralUnlimited: true,
    },
    take: 20,
  });

  const [passengerSettings, driverSettings] = await Promise.all([
    getOrCreateReferralSettings("passenger"),
    getOrCreateReferralSettings("driver"),
  ]);

  const userIds = users.map((u) => u.id);
  const [totals, crediteds] = userIds.length
    ? await Promise.all([
        prisma.referralUsage.groupBy({
          by: ["referrerId"],
          where: { referrerId: { in: userIds } },
          _count: { _all: true },
        }),
        prisma.referralUsage.groupBy({
          by: ["referrerId"],
          where: { referrerId: { in: userIds }, status: "credited" },
          _count: { _all: true },
        }),
      ])
    : [[], []];

  const totalMap = new Map(totals.map((t) => [t.referrerId, t._count._all]));
  const creditedMap = new Map(
    crediteds.map((t) => [t.referrerId, t._count._all]),
  );

  const results = users.map((u) => ({
    id: u.id,
    userNumber: u.userNumber ?? null,
    name: u.name,
    role: u.role,
    phone: u.phone,
    referralCode: u.referralCode ?? null,
    referralUnlimited: Boolean(u.referralUnlimited),
    usageCount: totalMap.get(u.id) ?? 0,
    creditedCount: creditedMap.get(u.id) ?? 0,
    maxUsersPerCode:
      u.role === "driver"
        ? driverSettings.maxUsersPerCode
        : passengerSettings.maxUsersPerCode,
  }));

  return NextResponse.json({ data: results });
}
