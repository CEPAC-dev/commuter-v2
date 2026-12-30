import "server-only";
import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";

let configurationState: "unchecked" | "valid" | "invalid" = "unchecked";

function configureWebPush() {
  if (configurationState === "valid") return true;
  if (configurationState === "invalid") return false;

  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;
  try {
    setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:support@commuter.site",
      publicKey,
      privateKey,
    );
    configurationState = "valid";
    return true;
  } catch (error) {
    configurationState = "invalid";
    console.error(
      "Web Push is disabled because VAPID configuration is invalid. Check VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

export function getVapidPublicKey() {
  return configureWebPush() ? (process.env.VAPID_PUBLIC_KEY ?? null) : null;
}

export async function sendPushPayloadToUser(
  userId: string,
  payload: {
    id: string;
    title: string;
    body: string;
    titleAr?: string;
    bodyAr?: string;
    data?: Record<string, unknown>;
    url?: string;
  },
) {
  if (!configureWebPush() || !isValidEntityId(userId)) return;

  try {
    const subscriptions = await prisma.pushSubscription.findMany({
      where: { userId },
    });
    if (!subscriptions.length) return;

    const serializedPayload = JSON.stringify(payload);

    await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          await sendNotification(
            {
              endpoint: subscription.endpoint,
              expirationTime: subscription.expirationTime ?? null,
              keys: {
                p256dh: subscription.keyP256dh,
                auth: subscription.keyAuth,
              },
            },
            serializedPayload,
            { TTL: 60 * 60 * 24 * 7 },
          );
        } catch (error) {
          const statusCode =
            typeof error === "object" && error !== null && "statusCode" in error
              ? Number((error as { statusCode?: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            await prisma.pushSubscription.deleteMany({
              where: { id: subscription.id },
            });
          } else {
            console.error("Web Push delivery failed:", error);
          }
        }
      }),
    );
  } catch (error) {
    console.error("Could not dispatch Web Push notification:", error);
  }
}

export async function sendPushToUserNotification(notificationId: string) {
  if (!isValidEntityId(notificationId)) return;
  try {
    const notification = await prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) return;
    const dataObj =
      notification.data &&
      typeof notification.data === "object" &&
      !Array.isArray(notification.data)
        ? (notification.data as Record<string, unknown>)
        : {};
    await sendPushPayloadToUser(notification.userId, {
      id: notification.id,
      title: notification.title,
      body: notification.body,
      titleAr: notification.titleAr ?? "",
      bodyAr: notification.bodyAr ?? "",
      data: dataObj,
      url:
        typeof dataObj.linkUrl === "string"
          ? dataObj.linkUrl
          : "/user/notifications",
    });
  } catch (error) {
    console.error("Could not load notification for Web Push:", error);
  }
}
