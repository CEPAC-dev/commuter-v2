import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import {
  generateReferralCode,
  getOrCreateReferralSettings,
} from "@/lib/referral";

export async function GET() {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      referralCode: true,
      referralUnlimited: true,
    },
  });
  if (!user)
    return NextResponse.json({ error: "User not found." }, { status: 404 });

  if (!user.referralCode) {
    const newCode = await generateReferralCode();
    user = await prisma.user.update({
      where: { id: user.id },
      data: { referralCode: newCode },
      select: {
        id: true,
        referralCode: true,
        referralUnlimited: true,
      },
    });
  }

  const [total, pending, credited, wallet, settings] = await Promise.all([
    prisma.referralUsage.count({ where: { referrerId: user.id } }),
    prisma.referralUsage.count({
      where: { referrerId: user.id, status: "pending" },
    }),
    prisma.referralUsage.count({
      where: { referrerId: user.id, status: "credited" },
    }),
    prisma.wallet.findUnique({
      where: { userId: user.id },
      select: { balanceMinor: true },
    }),
    getOrCreateReferralSettings(
      session.role === "driver" ? "driver" : "passenger",
    ),
  ]);

  const shareUrl = new URL("https://www.commuter.site/login");
  shareUrl.searchParams.set("redirect", "/create");
  shareUrl.searchParams.set("ref", user.referralCode!);
  shareUrl.searchParams.set(
    "refRole",
    session.role === "driver" ? "driver" : "passenger",
  );

  return NextResponse.json({
    data: {
      referralCode: user.referralCode,
      referrerRole: session.role === "driver" ? "driver" : "passenger",
      shareUrl: shareUrl.toString(),
      balanceEgp: wallet ? fromMinor(wallet.balanceMinor) : 0,
      referrerBonusAmount: settings.referrerBonusAmount,
      maxUsersPerCode: settings.maxUsersPerCode,
      isActive: settings.isActive,
      referralUnlimited: Boolean(user.referralUnlimited),
      stats: {
        total,
        pending,
        credited,
      },
    },
  });
}
