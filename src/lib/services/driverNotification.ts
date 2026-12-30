import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";

export async function notifyAdminsDriverUpdate(
  driverId: string,
  driverName: string,
  isFirstSubmit: boolean,
) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "admin" },
      select: { id: true },
    });
    if (!admins.length) return;

    const eventType = isFirstSubmit
      ? "driver_verification_submitted"
      : "driver_verification_updated";

    const title = isFirstSubmit
      ? "New driver verification submitted"
      : "Driver verification updated";

    const body = isFirstSubmit
      ? `${driverName} has submitted their profile for verification.`
      : `${driverName} has updated their verification documents and is under review again.`;

    const dedupeKey = `${eventType}:${driverId}:${Date.now()}`;

    await prisma.adminActivityNotification.createMany({
      data: admins.map((admin) => ({
        id: newEntityId(),
        adminId: admin.id,
        eventType,
        dedupeKey,
        title,
        body,
        data: { driverId, driverName },
        isRead: false,
      })),
      skipDuplicates: true,
    });
  } catch (err) {
    console.error("Failed to notify admins:", err);
  }
}
