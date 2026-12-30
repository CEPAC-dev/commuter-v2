/**
 * Phase C5 live integration verification against migrated PostgreSQL 16 + PostGIS data.
 * Verifies:
 *   1. Migrated counts for all Phase C5 tables (comms, notifications, support, ratings, reports, incidents, logs)
 *   2. Repository DTO mappers on real rows where present
 *   3. Dashboard raw SQL aggregation query (`TO_CHAR` + `COUNT(*)::bigint`)
 *   4. Transactional CRUD invariants inside a rolled-back transaction (zero DB mutation)
 */

import assert from "node:assert/strict";
import { prisma, withTx } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import {
  mapAdminActivityNotificationToDto,
  mapAuditLogToDto,
  mapChatReportToDto,
  mapNotificationTemplateToDto,
  mapNotificationToDto,
  mapPushSubscriptionToDto,
  mapRatingToDto,
  mapRideIncidentToDto,
  mapSupportConversationToDto,
  mapSupportMessageToDto,
  mapTripMessageToDto,
  mapTripReportToDto,
} from "../../src/lib/repositories/comms.repo";

class RollbackTestTx extends Error {
  constructor() {
    super("INTENTIONAL_TEST_ROLLBACK");
  }
}

async function main() {
  // 1. Collect counts across all Phase C5 tables
  const counts = {
    notifications: await prisma.notification.count(),
    notificationTemplates: await prisma.notificationTemplate.count(),
    pushSubscriptions: await prisma.pushSubscription.count(),
    adminActivityNotifications: await prisma.adminActivityNotification.count(),
    tripMessages: await prisma.tripMessage.count(),
    chatReadStates: await prisma.chatReadState.count(),
    chatReports: await prisma.chatReport.count(),
    supportConversations: await prisma.supportConversation.count(),
    supportMessages: await prisma.supportMessage.count(),
    ratings: await prisma.rating.count(),
    rideIncidents: await prisma.rideIncident.count(),
    tripReports: await prisma.tripReport.count(),
    auditLogs: await prisma.auditLog.count(),
  };
  console.log("PHASE_C5_COUNTS:", JSON.stringify(counts));

  // 2. Spot-check DTO mappers on existing rows
  const [
    notif,
    tpl,
    push,
    activity,
    tripMsg,
    chatRep,
    supportConv,
    supportMsg,
    rating,
    incident,
    tripRep,
    auditLog,
  ] = await Promise.all([
    prisma.notification.findFirst(),
    prisma.notificationTemplate.findFirst(),
    prisma.pushSubscription.findFirst(),
    prisma.adminActivityNotification.findFirst(),
    prisma.tripMessage.findFirst(),
    prisma.chatReport.findFirst(),
    prisma.supportConversation.findFirst(),
    prisma.supportMessage.findFirst(),
    prisma.rating.findFirst(),
    prisma.rideIncident.findFirst({ include: { trips: true } }),
    prisma.tripReport.findFirst(),
    prisma.auditLog.findFirst(),
  ]);

  if (notif) assert.equal(mapNotificationToDto(notif)._id, notif.id);
  if (tpl) assert.equal(mapNotificationTemplateToDto(tpl)._id, tpl.id);
  if (push) assert.equal(mapPushSubscriptionToDto(push)._id, push.id);
  if (activity)
    assert.equal(
      mapAdminActivityNotificationToDto(activity)._id,
      activity.id,
    );
  if (tripMsg) assert.equal(mapTripMessageToDto(tripMsg)._id, tripMsg.id);
  if (chatRep) assert.equal(mapChatReportToDto(chatRep)._id, chatRep.id);
  if (supportConv)
    assert.equal(
      mapSupportConversationToDto(supportConv)._id,
      supportConv.id,
    );
  if (supportMsg)
    assert.equal(mapSupportMessageToDto(supportMsg)._id, supportMsg.id);
  if (rating) assert.equal(mapRatingToDto(rating)._id, rating.id);
  if (incident) assert.equal(mapRideIncidentToDto(incident)._id, incident.id);
  if (tripRep) assert.equal(mapTripReportToDto(tripRep)._id, tripRep.id);
  if (auditLog) assert.equal(mapAuditLogToDto(auditLog)._id, auditLog.id);

  // 3. Verify dashboard raw SQL aggregation queries
  const since = new Date();
  since.setDate(since.getDate() - 13);
  since.setHours(0, 0, 0, 0);

  const [tripsByDay, usersByDay, ridesByStatus] = await Promise.all([
    prisma.$queryRaw<Array<{ day: string; count: bigint }>>`
      SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
      FROM trips
      WHERE created_at >= ${since}
      GROUP BY day
    `,
    prisma.$queryRaw<Array<{ day: string; count: bigint }>>`
      SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
      FROM users
      WHERE created_at >= ${since}
      GROUP BY day
    `,
    prisma.ride.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
  ]);
  assert.ok(Array.isArray(tripsByDay));
  assert.ok(Array.isArray(usersByDay));
  assert.ok(Array.isArray(ridesByStatus));

  // 4. Transactional CRUD smoke tests inside a rolled-back transaction
  const sampleTrip = await prisma.trip.findFirst({
    select: { id: true, userId: true },
  });
  assert.ok(sampleTrip, "Expected at least one migrated trip");

  let rolledBack = false;
  try {
    await withTx(async (tx) => {
      const log = await tx.auditLog.create({
        data: {
          id: newEntityId(),
          tripId: sampleTrip.id,
          userId: sampleTrip.userId,
          status: "submitted",
          action: "phase_c5_verify",
          description: "Rolled-back verification entry",
          metadata: { ok: true },
          actorType: "system",
        },
      });
      assert.equal(mapAuditLogToDto(log).action, "phase_c5_verify");

      const report = await tx.tripReport.create({
        data: {
          id: newEntityId(),
          tripId: sampleTrip.id,
          userId: sampleTrip.userId,
          category: "other",
          description: "Rolled-back verification report",
          status: "open",
        },
      });
      assert.equal(mapTripReportToDto(report).status, "open");

      const conv = await tx.supportConversation.create({
        data: {
          id: newEntityId(),
          userId: sampleTrip.userId,
          contactName: "Verification User",
          category: "general",
          status: "open",
          lastMessage: "hello",
          lastMessageAt: new Date(),
        },
      });
      const msg = await tx.supportMessage.create({
        data: {
          id: newEntityId(),
          conversationId: conv.id,
          senderId: sampleTrip.userId,
          senderRole: "user",
          text: "hello",
        },
      });
      assert.equal(mapSupportMessageToDto(msg).conversationId, conv.id);

      throw new RollbackTestTx();
    });
  } catch (err) {
    if (err instanceof RollbackTestTx) {
      rolledBack = true;
    } else {
      throw err;
    }
  }
  assert.ok(rolledBack, "Expected intentional rollback");

  console.log("PHASE_C5_COMMS_AND_LOGS_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
