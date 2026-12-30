import "server-only";
import { randomBytes } from "crypto";
import { prisma, withTx, lockOrCreateWallet, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { notifyAdminsOfAdminCampaignClaim } from "@/lib/notifications/adminActivity";
import { sendPushToUserNotification } from "@/lib/notifications/webPush";
import { Prisma } from "@prisma/client";

export const REFERRAL_SETTINGS_ROLES = ["passenger", "driver"] as const;
export type ReferralSettingsRole = (typeof REFERRAL_SETTINGS_ROLES)[number];

export const ADMIN_REFERRAL_ROLES = ["passenger", "driver"] as const;
export type AdminReferralRole = (typeof ADMIN_REFERRAL_ROLES)[number];

const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CODE_ATTEMPTS = 10;

export function generateAdminReferralToken(): string {
  const bytes = randomBytes(6);
  const suffix = Array.from(
    bytes,
    (byte) => REFERRAL_ALPHABET[byte % REFERRAL_ALPHABET.length],
  ).join("");
  return `INVITATION-${suffix}`;
}

export async function getOrCreateAdminReferralCampaign(
  role: AdminReferralRole,
  actorId: string | { toString(): string },
) {
  const existing = await prisma.adminReferralCampaign.findUnique({
    where: { role },
  });
  const row =
    existing ??
    (await prisma.adminReferralCampaign.create({
      data: {
        id: newEntityId(),
        role,
        token: generateAdminReferralToken(),
        rewardAmountMinor: toMinor(100),
        maxUses: 5,
        isActive: false,
        createdById: String(actorId),
      },
    }));

  return {
    _id: row.id,
    id: row.id,
    role: row.role,
    token: row.token,
    rewardAmount: fromMinor(row.rewardAmountMinor),
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    isActive: row.isActive,
    createdBy: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ReferralResult {
  success: boolean;
  message: string;
}

async function creditReferralWallet(
  tx: TxClient,
  userId: string,
  amountEgp: number,
  description: string,
  reference: {
    referralUsageId?: string;
    adminReferralUsageId?: string;
  },
): Promise<number> {
  const amountMinor = toMinor(amountEgp);
  const locked = await lockOrCreateWallet(tx, userId);
  const nextBalanceMinor = locked.balance_minor + amountMinor;

  await tx.wallet.update({
    where: { userId },
    data: {
      balanceMinor: nextBalanceMinor,
      totalCreditedMinor: locked.total_credited_minor + amountMinor,
      lastTransactionAt: new Date(),
    },
  });

  await tx.walletTransaction.create({
    data: {
      id: newEntityId(),
      userId,
      type: "referral_bonus",
      amountMinor,
      status: "completed",
      description,
      balanceAfterMinor: nextBalanceMinor,
      referralUsageId: reference.referralUsageId ?? null,
      adminReferralUsageId: reference.adminReferralUsageId ?? null,
    },
  });

  return fromMinor(nextBalanceMinor);
}

export async function getOrCreateReferralSettings(
  role: ReferralSettingsRole = "passenger",
  tx?: TxClient,
) {
  const client = tx ?? prisma;
  let row = await client.referralSettings.findUnique({
    where: { singletonKey: role },
  });

  if (!row) {
    const legacy =
      role === "passenger"
        ? await client.referralSettings.findUnique({
            where: { singletonKey: "global" },
          })
        : null;

    row = await client.referralSettings.upsert({
      where: { singletonKey: role },
      create: {
        id: newEntityId(),
        singletonKey: role,
        referrerBonusMinor: legacy?.referrerBonusMinor ?? toMinor(50),
        refereeBonusMinor: legacy?.refereeBonusMinor ?? toMinor(100),
        maxUsersPerCode: legacy?.maxUsersPerCode ?? 5,
        isActive: legacy?.isActive ?? true,
      },
      update: {},
    });
  }

  return {
    _id: row.id,
    id: row.id,
    singletonKey: row.singletonKey,
    referrerBonusAmount: fromMinor(row.referrerBonusMinor),
    refereeBonusAmount: fromMinor(row.refereeBonusMinor),
    maxUsersPerCode: row.maxUsersPerCode,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function generateReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const bytes = randomBytes(6);
    const suffix = Array.from(
      bytes,
      (byte) => REFERRAL_ALPHABET[byte % REFERRAL_ALPHABET.length],
    ).join("");
    const referralCode = `REF-${suffix}`;
    const exists = await prisma.user.findUnique({
      where: { referralCode },
      select: { id: true },
    });
    if (!exists) return referralCode;
  }

  throw new Error("Unable to generate a unique referral code");
}

export async function applyReferralOnSignup(
  referralCode: string,
  newUserId: string | { toString(): string },
): Promise<ReferralResult> {
  const referredUserId = String(newUserId);
  if (!isValidEntityId(referredUserId)) {
    return { success: false, message: "Invalid new user." };
  }

  const normalizedCode = referralCode.trim().toUpperCase();
  const adminCampaign = await prisma.adminReferralCampaign.findUnique({
    where: { token: normalizedCode },
    select: { id: true },
  });
  if (adminCampaign) {
    return applyAdminReferralOnSignup(adminCampaign.id, referredUserId);
  }

  const referrer = await prisma.user.findUnique({
    where: { referralCode: normalizedCode },
    select: { id: true, name: true, userNumber: true, phone: true },
  });
  if (!referrer) {
    return { success: false, message: "Referral code is invalid." };
  }

  if (referrer.id === referredUserId) {
    return {
      success: false,
      message: "You cannot use your own referral code.",
    };
  }

  const referredUser = await prisma.user.findUnique({
    where: { id: referredUserId },
    select: {
      referredById: true,
      referralClaimedAt: true,
      name: true,
      userNumber: true,
      phone: true,
    },
  });
  if (
    !referredUser ||
    referredUser.referredById ||
    referredUser.referralClaimedAt
  ) {
    return {
      success: false,
      message: "This account cannot use a referral code.",
    };
  }

  try {
    let pushNotificationIds: string[] = [];
    const result = await withTx(async (tx) => {
      pushNotificationIds = [];

      // Row-lock referrer to serialize concurrent signups using the same code.
      const lockedReferrer = await tx.user.update({
        where: { id: referrer.id },
        data: { referralLockVersion: { increment: 1 } },
        select: { id: true, role: true, referralUnlimited: true },
      });

      if (
        lockedReferrer.role !== "passenger" &&
        lockedReferrer.role !== "driver"
      ) {
        throw new Error("INVALID_REFERRER");
      }

      const settings = await getOrCreateReferralSettings(
        lockedReferrer.role,
        tx,
      );
      if (!settings.isActive) {
        throw new Error("REFERRALS_INACTIVE");
      }

      const usageCount = await tx.referralUsage.count({
        where: { referrerId: lockedReferrer.id },
      });
      if (
        !lockedReferrer.referralUnlimited &&
        usageCount >= settings.maxUsersPerCode
      ) {
        throw new Error("REFERRAL_LIMIT_REACHED");
      }

      const updated = await tx.user.updateMany({
        where: {
          id: referredUserId,
          referredById: null,
          referralClaimedAt: null,
        },
        data: {
          referredById: referrer.id,
          referralClaimedAt: new Date(),
          referralClaimType: "user",
        },
      });
      if (updated.count !== 1) {
        throw new Error("ALREADY_REFERRED");
      }

      const usage = await tx.referralUsage.create({
        data: {
          id: newEntityId(),
          referrerId: referrer.id,
          referredUserId,
          referrerBonusMinor: toMinor(settings.referrerBonusAmount),
          refereeBonusMinor: toMinor(settings.refereeBonusAmount),
          status: "credited",
          creditedAt: new Date(),
          firstTripId: null,
        },
      });

      const referrerNewBalance = await creditReferralWallet(
        tx,
        referrer.id,
        settings.referrerBonusAmount,
        "Referral bonus",
        { referralUsageId: usage.id },
      );
      const refereeNewBalance = await creditReferralWallet(
        tx,
        referredUserId,
        settings.refereeBonusAmount,
        "Welcome referral bonus",
        { referralUsageId: usage.id },
      );

      const n1 = await tx.notification.create({
        data: {
          id: newEntityId(),
          userId: referrer.id,
          type: "referral_bonus",
          title: "Referral bonus received",
          body: `Someone signed up with your referral code — your wallet is now ${referrerNewBalance} EGP (+${settings.referrerBonusAmount}).`,
          data: {
            amount: settings.referrerBonusAmount,
            newBalanceEgp: referrerNewBalance,
            referralUsageId: usage.id,
          },
        },
      });
      const n2 = await tx.notification.create({
        data: {
          id: newEntityId(),
          userId: referredUserId,
          type: "referral_bonus",
          title: "Welcome bonus credited",
          body: `Your referral bonus has been credited — your wallet is now ${refereeNewBalance} EGP (+${settings.refereeBonusAmount}).`,
          data: {
            amount: settings.refereeBonusAmount,
            newBalanceEgp: refereeNewBalance,
            referralUsageId: usage.id,
          },
        },
      });
      pushNotificationIds = [n1.id, n2.id];

      await tx.referralAuditLog.create({
        data: {
          id: newEntityId(),
          eventType: "referral_added",
          actorId: referrer.id,
          targetUserId: referredUserId,
          actorSnapshot: {
            name: referrer.name ?? "Unknown user",
            userNumber: referrer.userNumber ?? null,
            phone: referrer.phone ?? "",
          },
          targetSnapshot: {
            name: referredUser.name ?? "Unknown user",
            userNumber: referredUser.userNumber ?? null,
            phone: referredUser.phone ?? "",
          },
        },
      });

      return {
        success: true,
        message: "Referral applied successfully.",
      } satisfies ReferralResult;
    });

    await Promise.all(pushNotificationIds.map(sendPushToUserNotification));
    return result;
  } catch (error) {
    const message = (error as { message?: string }).message;
    if (message === "INVALID_REFERRER") {
      return { success: false, message: "Referral code is invalid." };
    }
    if (message === "REFERRALS_INACTIVE") {
      return { success: false, message: "Referrals are not currently active." };
    }
    if (message === "REFERRAL_LIMIT_REACHED") {
      return {
        success: false,
        message: "This referral code has reached its usage limit.",
      };
    }
    if (
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002") ||
      message === "ALREADY_REFERRED"
    ) {
      return {
        success: false,
        message: "This account already used a referral code.",
      };
    }
    console.error("Referral instant crediting failed:", error);
    return { success: false, message: "Failed to apply referral code." };
  }
}

async function applyAdminReferralOnSignup(
  campaignId: string,
  referredUserId: string,
): Promise<ReferralResult> {
  try {
    let pushNotificationIds: string[] = [];
    const result = await withTx(async (tx) => {
      pushNotificationIds = [];

      const claimed = await tx.user.updateMany({
        where: {
          id: referredUserId,
          referredById: null,
          referralClaimedAt: null,
        },
        data: {
          referralClaimedAt: new Date(),
          referralClaimType: "admin_campaign",
        },
      });
      if (claimed.count !== 1) throw new Error("ALREADY_REFERRED");

      const recipient = await tx.user.findUniqueOrThrow({
        where: { id: referredUserId },
        select: { id: true, name: true, userNumber: true, phone: true },
      });

      const updatedRows = await tx.$queryRaw<
        Array<{
          id: string;
          reward_amount_minor: bigint;
          created_by_id: string;
        }>
      >`
        UPDATE public.admin_referral_campaigns
           SET used_count = used_count + 1,
               updated_at = NOW()
         WHERE id = ${campaignId}
           AND is_active = true
           AND (max_uses IS NULL OR used_count < max_uses)
        RETURNING id, reward_amount_minor, created_by_id
      `;
      const campaign = updatedRows[0];
      if (!campaign) throw new Error("ADMIN_REFERRAL_UNAVAILABLE");

      const rewardAmount = fromMinor(campaign.reward_amount_minor);
      const usage = await tx.adminReferralUsage.create({
        data: {
          id: newEntityId(),
          campaignId,
          recipientUserId: referredUserId,
          rewardAmountMinor: campaign.reward_amount_minor,
          status: "credited",
        },
      });

      const balance = await creditReferralWallet(
        tx,
        referredUserId,
        rewardAmount,
        "Admin referral welcome bonus",
        { adminReferralUsageId: usage.id },
      );

      const notif = await tx.notification.create({
        data: {
          id: newEntityId(),
          userId: referredUserId,
          type: "referral_bonus",
          title: "Welcome bonus credited",
          body: `Your welcome bonus has been credited — your wallet is now ${balance} EGP (+${rewardAmount}).`,
          data: {
            amount: rewardAmount,
            newBalanceEgp: balance,
            adminReferralUsageId: usage.id,
          },
        },
      });
      pushNotificationIds = [notif.id];

      const creator = await tx.user.findUnique({
        where: { id: campaign.created_by_id },
        select: { id: true, name: true, userNumber: true, phone: true },
      });
      if (creator) {
        await tx.adminReferralAuditLog.create({
          data: {
            id: newEntityId(),
            campaignId,
            eventType: "redeemed",
            actorId: creator.id,
            recipientUserId: recipient.id,
            actorSnapshot: {
              name: creator.name,
              userNumber: creator.userNumber ?? null,
              phone: creator.phone,
            },
            recipientSnapshot: {
              name: recipient.name,
              userNumber: recipient.userNumber ?? null,
              phone: recipient.phone,
            },
            metadata: { rewardAmount },
          },
        });
      }

      return {
        success: true,
        message: "Referral applied successfully.",
      } satisfies ReferralResult;
    });

    await Promise.all(pushNotificationIds.map(sendPushToUserNotification));
    if (result.success) {
      try {
        await notifyAdminsOfAdminCampaignClaim(referredUserId);
      } catch (notificationError) {
        console.error(
          "Admin campaign alert creation failed:",
          notificationError,
        );
      }
    }
    return result;
  } catch (error) {
    const message = (error as { message?: string }).message;
    if (message === "ALREADY_REFERRED")
      return {
        success: false,
        message: "This account already used a referral code.",
      };
    if (message === "ADMIN_REFERRAL_UNAVAILABLE")
      return {
        success: false,
        message:
          "This admin referral link is inactive or has reached its usage limit.",
      };
    console.error("Admin referral application failed:", error);
    return { success: false, message: "Failed to apply referral code." };
  }
}

export async function creditReferralBonusIfEligible(
  referredUserId: string,
  tripId: string,
): Promise<boolean> {
  console.log(
    `[ReferralCheck] Trip completion check for referee [${referredUserId}], trip [${tripId}] — instant crediting active, skipped.`,
  );
  return false;
}

export async function reconcileReferralUsage(
  referralUsageId: string | { toString(): string },
): Promise<{
  success: boolean;
  message: string;
  referrerNewBalance?: number;
  refereeNewBalance?: number;
  status?: string;
}> {
  const usageId = String(referralUsageId);
  if (!isValidEntityId(usageId)) {
    return { success: false, message: "Invalid referral usage ID." };
  }

  const usage = await prisma.referralUsage.findUnique({
    where: { id: usageId },
  });
  if (!usage) {
    return { success: false, message: "Referral usage record not found." };
  }

  if (usage.status === "credited") {
    return {
      success: true,
      message: "Referral has already been credited.",
      status: "credited",
    };
  }

  try {
    let pushNotificationIds: string[] = [];
    const result = await withTx(async (tx) => {
      pushNotificationIds = [];
      const claimed = await tx.referralUsage.updateMany({
        where: { id: usage.id, status: "pending" },
        data: { status: "credited", creditedAt: new Date() },
      });
      if (claimed.count !== 1) throw new Error("ALREADY_CREDITED");

      const referrerBonus = fromMinor(usage.referrerBonusMinor);
      const refereeBonus = fromMinor(usage.refereeBonusMinor);

      const referrerNewBalance = await creditReferralWallet(
        tx,
        usage.referrerId,
        referrerBonus,
        "Referral bonus (reconciled)",
        { referralUsageId: usage.id },
      );
      const refereeNewBalance = await creditReferralWallet(
        tx,
        usage.referredUserId,
        refereeBonus,
        "Welcome referral bonus (reconciled)",
        { referralUsageId: usage.id },
      );

      const n1 = await tx.notification.create({
        data: {
          id: newEntityId(),
          userId: usage.referrerId,
          type: "referral_bonus",
          title: "Referral bonus received",
          body: `Someone signed up with your referral code — your wallet is now ${referrerNewBalance} EGP (+${referrerBonus}).`,
          data: {
            amount: referrerBonus,
            newBalanceEgp: referrerNewBalance,
            referralUsageId: usage.id,
          },
        },
      });
      const n2 = await tx.notification.create({
        data: {
          id: newEntityId(),
          userId: usage.referredUserId,
          type: "referral_bonus",
          title: "Welcome bonus credited",
          body: `Your referral bonus has been credited — your wallet is now ${refereeNewBalance} EGP (+${refereeBonus}).`,
          data: {
            amount: refereeBonus,
            newBalanceEgp: refereeNewBalance,
            referralUsageId: usage.id,
          },
        },
      });
      pushNotificationIds = [n1.id, n2.id];

      return {
        success: true,
        message: "Referral bonus successfully reconciled and credited.",
        referrerNewBalance,
        refereeNewBalance,
        status: "credited",
      };
    });

    await Promise.all(pushNotificationIds.map(sendPushToUserNotification));
    return result;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    if (message === "ALREADY_CREDITED") {
      return {
        success: true,
        message: "Referral has already been credited.",
        status: "credited",
      };
    }
    console.error(
      `[ReferralReconciliationError] Failed for usage [${usageId}] referrer [${usage.referrerId}] referee [${usage.referredUserId}]:`,
      error,
    );
    return {
      success: false,
      message: `Reconciliation failed: ${message}`,
    };
  }
}
