import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import { getNoShowTripNotificationPayload } from "@/lib/notifications/noShowTripPayload";

export async function notifyPassengersOfNoShowTrips(tripIds: string[]) {
  try {
    const validTripIds = tripIds.filter(isValidEntityId);
    if (validTripIds.length === 0) return;
    const trips = await prisma.trip.findMany({
      where: {
        id: { in: validTripIds },
        status: "no_show",
      },
      select: { id: true, userId: true },
    });

    const results = await Promise.allSettled(
      trips.map((trip) =>
        createNotification({
          userId: trip.userId,
          ...getNoShowTripNotificationPayload(trip.id),
        }),
      ),
    );
    for (const result of results) {
      if (
        result.status === "rejected" &&
        !isPrismaUniqueViolation(result.reason) &&
        !(
          typeof result.reason === "object" &&
          result.reason !== null &&
          "code" in result.reason &&
          result.reason.code === 11000
        )
      ) {
        console.error("[no-show] Passenger notification failed");
      }
    }
  } catch {
    console.error("[no-show] Notification processing failed");
  }
}
