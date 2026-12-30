import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapReferralUsageToDto } from "@/lib/repositories/growth.repo";

export async function GET(_req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const pending = await prisma.referralUsage.findMany({
    where: { status: "pending" },
    orderBy: { createdAt: "desc" },
  });

  const userIds = Array.from(
    new Set(
      pending
        .flatMap((p) => [p.referrerId, p.referredUserId])
        .filter(Boolean),
    ),
  );

  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          role: true,
        },
      })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  return NextResponse.json({
    data: pending.map((item) => {
      const dto = mapReferralUsageToDto(item, {
        referrer: userMap.get(item.referrerId) ?? null,
        referredUser: userMap.get(item.referredUserId) ?? null,
      });
      return {
        id: dto.id,
        status: dto.status,
        referrerBonusAmount: dto.referrerBonusAmount,
        refereeBonusAmount: dto.refereeBonusAmount,
        referrer: dto.referrer,
        referredUser: dto.referredUser,
        createdAt: dto.createdAt,
      };
    }),
  });
}
