import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { toMinor } from "@/lib/db/money";
import {
  ADMIN_REFERRAL_ROLES,
  getOrCreateAdminReferralCampaign,
  type AdminReferralRole,
} from "@/lib/referral";

function parseRole(value: unknown): AdminReferralRole | null {
  return ADMIN_REFERRAL_ROLES.includes(value as AdminReferralRole)
    ? (value as AdminReferralRole)
    : null;
}

function requestOrigin(req: NextRequest) {
  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const forwardedProtocol = req.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost ?? req.headers.get("host") ?? req.nextUrl.host;
  const protocol = forwardedProtocol ?? req.nextUrl.protocol.replace(":", "");
  return `${protocol}://${host}`;
}

function serializeCampaign(
  campaign: {
    id: string;
    role: string;
    token: string;
    rewardAmount: number;
    maxUses: number | null;
    usedCount: number;
    isActive: boolean;
  },
  origin: string,
) {
  const link = new URL("/login", origin);
  link.searchParams.set("redirect", "/create");
  link.searchParams.set("ref", campaign.token);
  link.searchParams.set("refRole", campaign.role);
  return {
    id: campaign.id,
    role: campaign.role,
    token: campaign.token,
    rewardAmount: campaign.rewardAmount,
    maxUses: campaign.maxUses,
    usedCount: campaign.usedCount,
    isActive: campaign.isActive,
    shareUrl: link.toString(),
  };
}

async function snapshotUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, userNumber: true, phone: true },
  });
  return {
    name: user?.name ?? "Unknown admin",
    userNumber: user?.userNumber ?? null,
    phone: user?.phone ?? "",
  };
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const campaigns = await Promise.all(
    ADMIN_REFERRAL_ROLES.map((role) =>
      getOrCreateAdminReferralCampaign(role, auth.userId),
    ),
  );

  const [usageCounts, auditLogs, usages] = await Promise.all([
    prisma.adminReferralUsage.groupBy({
      by: ["campaignId"],
      _count: { _all: true },
    }),
    prisma.adminReferralAuditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.adminReferralUsage.findMany({
      where: { status: "credited" },
      orderBy: { createdAt: "desc" },
      select: {
        campaignId: true,
        recipientUserId: true,
        createdAt: true,
      },
    }),
  ]);

  const countMap = new Map(
    usageCounts.map((item) => [item.campaignId, item._count._all]),
  );
  const recipientIds = Array.from(
    new Set(usages.map((u) => u.recipientUserId).filter(Boolean)),
  );
  const recipients = recipientIds.length
    ? await prisma.user.findMany({
        where: { id: { in: recipientIds } },
        select: { id: true, name: true, userNumber: true, phone: true },
      })
    : [];
  const recipientMap = new Map(recipients.map((r) => [r.id, r]));

  const registrantsByCampaign = new Map<
    string,
    Array<{
      name: string;
      userNumber: number;
      phone: string;
      registeredAt: Date;
    }>
  >();

  for (const usage of usages) {
    const recipient = recipientMap.get(usage.recipientUserId);
    if (!recipient) continue;
    const registrants = registrantsByCampaign.get(usage.campaignId) ?? [];
    registrants.push({
      name: recipient.name,
      userNumber: recipient.userNumber ?? registrants.length + 1,
      phone: recipient.phone,
      registeredAt: usage.createdAt,
    });
    registrantsByCampaign.set(usage.campaignId, registrants);
  }

  const origin = requestOrigin(req);
  return NextResponse.json({
    campaigns: campaigns.map((campaign) => ({
      ...serializeCampaign(campaign, origin),
      usedCount: countMap.get(campaign.id) ?? campaign.usedCount,
      registrants: registrantsByCampaign.get(campaign.id) ?? [],
      history: auditLogs
        .filter((log) => log.campaignId === campaign.id)
        .map((log) => ({
          id: log.id,
          eventType: log.eventType,
          createdAt: log.createdAt,
          actor: log.actorSnapshot,
          recipient: log.recipientSnapshot,
          metadata: log.metadata,
        })),
    })),
  });
}

export async function PUT(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const role = parseRole(body.role);
  const rewardAmount = Number(body.rewardAmount);
  const maxUses =
    body.unlimited === true || body.maxUses === null
      ? null
      : Number(body.maxUses);
  const isActive = body.isActive;

  if (!role) {
    return NextResponse.json(
      { error: "Role must be passenger or driver." },
      { status: 400 },
    );
  }
  if (!Number.isFinite(rewardAmount) || rewardAmount < 0.01) {
    return NextResponse.json(
      { error: "Reward must be at least 0.01 EGP." },
      { status: 400 },
    );
  }
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
    return NextResponse.json(
      { error: "Maximum uses must be a positive integer or unlimited." },
      { status: 400 },
    );
  }
  if (typeof isActive !== "boolean") {
    return NextResponse.json(
      { error: "isActive must be a boolean." },
      { status: 400 },
    );
  }

  const existing = await prisma.adminReferralCampaign.findUnique({
    where: { role },
  });
  if (!existing) {
    return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  }

  const previousActive = existing.isActive;
  const updated = await prisma.adminReferralCampaign.update({
    where: { id: existing.id },
    data: {
      rewardAmountMinor: toMinor(rewardAmount),
      maxUses,
      isActive,
    },
  });

  const actorSnapshot = await snapshotUser(auth.userId);
  const eventType =
    previousActive !== isActive
      ? isActive
        ? "activated"
        : "deactivated"
      : "updated";

  await prisma.adminReferralAuditLog.create({
    data: {
      id: newEntityId(),
      campaignId: updated.id,
      eventType,
      actorId: auth.userId,
      actorSnapshot,
      metadata: { rewardAmount, maxUses, isActive },
    },
  });

  return NextResponse.json({
    data: serializeCampaign(
      {
        id: updated.id,
        role: updated.role,
        token: updated.token,
        rewardAmount,
        maxUses: updated.maxUses,
        usedCount: updated.usedCount,
        isActive: updated.isActive,
      },
      requestOrigin(req),
    ),
  });
}
