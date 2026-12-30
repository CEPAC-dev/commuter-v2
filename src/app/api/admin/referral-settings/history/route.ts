import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const logs = await prisma.referralAuditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const referralGroups = new Map<
    string,
    {
      id: string;
      eventType: "referral_added";
      createdAt: Date;
      actorUserId: string;
      actor: Prisma.JsonValue;
      targets: Prisma.JsonValue[];
    }
  >();

  const unlimited = logs.filter(
    (log) =>
      log.eventType === "unlimited_activated" ||
      log.eventType === "unlimited_deactivated",
  );

  for (const log of logs.filter((item) => item.eventType === "referral_added")) {
    const createdAt = new Date(log.createdAt);
    const key = log.actorId;
    const existing = referralGroups.get(key);
    if (existing) {
      existing.targets.push(log.targetSnapshot);
      if (createdAt.getTime() > new Date(existing.createdAt).getTime()) {
        existing.createdAt = log.createdAt;
        existing.id = log.id;
      }
    } else {
      referralGroups.set(key, {
        id: log.id,
        eventType: "referral_added",
        createdAt: log.createdAt,
        actorUserId: log.actorId,
        actor: log.actorSnapshot,
        targets: [log.targetSnapshot],
      });
    }
  }

  return NextResponse.json({
    referralAdded: Array.from(referralGroups.values()),
    unlimitedActivated: unlimited.map((log) => ({
      id: log.id,
      eventType: log.eventType,
      createdAt: log.createdAt,
      targetUserId: log.targetUserId,
      actor: log.actorSnapshot,
      target: log.targetSnapshot,
    })),
  });
}
