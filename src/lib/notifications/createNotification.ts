import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { sendPushPayloadToUser } from "@/lib/notifications/webPush";
import type { Prisma } from "@prisma/client";

export interface CreateNotificationPayload {
  userId: string;
  type: string;
  title: string;
  body: string;
  titleAr?: string;
  bodyAr?: string;
  data?: Record<string, unknown>;
}

export async function createNotification(payload: CreateNotificationPayload) {
  if (!payload?.userId) return null;

  try {
    const dataObj = payload.data ?? {};
    const doc = await prisma.notification.create({
      data: {
        id: newEntityId(),
        userId: String(payload.userId),
        type: payload.type,
        title: payload.title,
        body: payload.body,
        titleAr: payload.titleAr ?? "",
        bodyAr: payload.bodyAr ?? "",
        data: dataObj as Prisma.InputJsonValue,
      },
    });

    try {
      await sendPushPayloadToUser(doc.userId, {
        id: doc.id,
        title: doc.title,
        body: doc.body,
        titleAr: doc.titleAr ?? "",
        bodyAr: doc.bodyAr ?? "",
        data: dataObj,
        url:
          typeof dataObj.linkUrl === "string"
            ? dataObj.linkUrl
            : "/user/notifications",
      });
    } catch (pushError) {
      console.error(
        "Notification push failed; record was still created:",
        pushError,
      );
    }

    return {
      _id: doc.id,
      id: doc.id,
      type: doc.type,
      title: doc.title,
      body: doc.body,
      data: dataObj,
      isRead: Boolean(doc.isRead),
      createdAt: doc.createdAt.toISOString(),
    };
  } catch (error) {
    console.error("Could not create notification:", error);
    return null;
  }
}

export async function createNotifications(
  payloads: CreateNotificationPayload[],
) {
  if (payloads.length === 0) return [];

  try {
    const rows = payloads.map((payload) => ({
      id: newEntityId(),
      userId: String(payload.userId),
      type: payload.type,
      title: payload.title,
      body: payload.body,
      titleAr: payload.titleAr ?? "",
      bodyAr: payload.bodyAr ?? "",
      data: (payload.data ?? {}) as Prisma.InputJsonValue,
    }));
    await prisma.notification.createMany({ data: rows });
    return rows.map((r) => ({ ...r, _id: r.id, isRead: false }));
  } catch (error) {
    console.error("Could not create notifications:", error);
    return [];
  }
}
