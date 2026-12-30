import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import {
  notifyAdminsOfRideIncident,
  notifyAdminsOfRideIncidentWithdrawn,
} from "@/lib/notifications/adminActivity";
import {
  getRideIncidentOutcomeNotificationPayload,
  getRideIncidentPassengerNotificationPayload,
  type RideIncidentOutcome,
} from "@/lib/notifications/rideIncidentPayload";

export async function notifyRideIncidentCreated(incidentId: string) {
  try {
    if (!isValidEntityId(incidentId)) return;
    const incident = await prisma.rideIncident.findUnique({
      where: { id: incidentId },
      include: { trips: { select: { tripId: true } } },
    });
    if (!incident) return;

    const ride = await prisma.ride.findUnique({
      where: { id: incident.rideId },
      select: { rideNumber: true },
    });
    if (ride) {
      try {
        await notifyAdminsOfRideIncident({
          incidentId,
          rideId: incident.rideId,
          rideNumber: Number(ride.rideNumber ?? 0),
          incidentType: incident.type,
          rideStatusAtReport: incident.rideStatusAtReport as
            | "confirmed"
            | "active",
        });
      } catch {
        console.error("[ride-incident] Admin notification failed");
      }
    }

    const affectedTripIds = incident.trips.map((t) => t.tripId);
    const trips = affectedTripIds.length
      ? await prisma.trip.findMany({
          where: { id: { in: affectedTripIds } },
          select: { id: true, userId: true },
        })
      : [];
    const recipients = new Map<string, string>();
    for (const trip of trips) {
      if (!recipients.has(trip.userId)) recipients.set(trip.userId, trip.id);
    }
    await Promise.all(
      [...recipients.entries()].map(async ([userId, tripId]) => {
        try {
          await createNotification({
            userId,
            ...getRideIncidentPassengerNotificationPayload({
              incidentId,
              tripId,
            }),
          });
        } catch (error) {
          if (isPrismaUniqueViolation(error)) return;
          console.error("[ride-incident] Passenger notification failed");
        }
      }),
    );
  } catch {
    console.error("[ride-incident] Notification processing failed");
  }
}

export async function notifyRideIncidentOutcome(input: {
  incidentId: string;
  outcome: RideIncidentOutcome;
  driverId?: string;
  tripIds: string[];
}) {
  try {
    const validTripIds = input.tripIds.filter(isValidEntityId);
    const trips = validTripIds.length
      ? await prisma.trip.findMany({
          where: {
            id: { in: validTripIds },
            status: { not: "cancelled" },
          },
          select: { id: true, userId: true },
        })
      : [];
    const recipients = new Map<string, string>();
    for (const trip of trips) {
      if (!recipients.has(trip.userId)) recipients.set(trip.userId, trip.id);
    }

    const notifications: Promise<unknown>[] = [];
    if (input.driverId && isValidEntityId(input.driverId)) {
      notifications.push(
        createNotification({
          userId: input.driverId,
          ...getRideIncidentOutcomeNotificationPayload({
            dedupeKey: `${input.incidentId}:${input.outcome}`,
            outcome: input.outcome,
            recipient: "driver",
          }),
        }),
      );
    }
    for (const [userId, tripId] of recipients) {
      notifications.push(
        createNotification({
          userId,
          ...getRideIncidentOutcomeNotificationPayload({
            dedupeKey: `${input.incidentId}:${input.outcome}`,
            outcome: input.outcome,
            tripId,
            recipient: "passenger",
          }),
        }),
      );
    }
    const results = await Promise.allSettled(notifications);
    for (const result of results) {
      if (result.status === "rejected" && !isPrismaUniqueViolation(result.reason)) {
        console.error("[ride-incident] Outcome notification failed");
      }
    }
  } catch {
    console.error("[ride-incident] Outcome notification processing failed");
  }
}

export async function notifyRideCancellationPassengers(input: {
  rideId: string;
  tripIds: string[];
}) {
  await notifyRideIncidentOutcome({
    incidentId: `ride:${input.rideId}`,
    outcome: "cancelled",
    tripIds: input.tripIds,
  });
}

export async function notifyRideIncidentWithdrawn(input: {
  incidentId: string;
  rideId: string;
  rideNumber: number;
  driverId: string;
  tripIds: string[];
}) {
  try {
    await Promise.all([
      notifyAdminsOfRideIncidentWithdrawn(input),
      notifyRideIncidentOutcome({
        incidentId: input.incidentId,
        outcome: "continue",
        driverId: input.driverId,
        tripIds: input.tripIds,
      }),
    ]);
  } catch {
    console.error("[ride-incident] Withdrawal notification processing failed");
  }
}
