import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapRideToDto, rideInclude } from "@/lib/repositories/booking.repo";
import { validateLocationInput } from "@/lib/liveShare/logic";
import { validateMutationRequest } from "@/lib/security/request";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { createNotification } from "@/lib/notifications/createNotification";
import { fetchDirections } from "@/app/api/directions/route";
import { normalizeSharedRidePassengers } from "@/lib/services/sharedRideManifest";
import {
  getNextPickupGroup,
  isPickupEtaWithinNotificationWindow,
  type PickupEtaPassenger,
} from "@/lib/liveLocation/pickupEta";
import {
  publishTripDriverLocation,
  publishTripDriverLocationStopped,
} from "./ably";
import {
  deleteDriverLocation,
  saveDriverLocation,
  saveRideLocationSample,
  type DriverLocationSubject,
} from "./store";

type ResourceType = "ride" | "trip";
type PickupEtaRide = Record<string, unknown> & { _id: string; id: string };

const PICKUP_ETA_CHECK_INTERVAL_MS = 60_000;

async function getRoadEtaMinutes(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
) {
  const route = await fetchDirections(
    `${origin.lat},${origin.lng}`,
    `${destination.lat},${destination.lng}`,
    undefined,
    { signal: AbortSignal.timeout(5_000) },
  );
  const etaMinutes = route[0]?.duration_minutes;
  return typeof etaMinutes === "number" && Number.isFinite(etaMinutes)
    ? etaMinutes
    : null;
}

async function maybeNotifyUpcomingPickup(
  ride: PickupEtaRide,
  driverId: string,
  location: { lat: number; lng: number },
  now: Date,
) {
  const rideId = String(ride._id);
  const claimedCheck = await prisma.driverLocation.updateMany({
    where: {
      subjectType: "ride",
      subjectId: rideId,
      driverId,
      expiresAt: { gt: now },
      OR: [
        { pickupEtaCheckedAt: null },
        {
          pickupEtaCheckedAt: {
            lte: new Date(now.getTime() - PICKUP_ETA_CHECK_INTERVAL_MS),
          },
        },
      ],
    },
    data: { pickupEtaCheckedAt: now },
  });
  if (claimedCheck.count !== 1) return;

  const passengers = normalizeSharedRidePassengers(
    ride as Record<string, unknown>,
  ) as PickupEtaPassenger[];
  const upcomingPickup = getNextPickupGroup(
    (Array.isArray(ride.route) ? ride.route : []) as Array<{
      point?: { lat?: unknown; lng?: unknown } | null;
    }>,
    passengers,
  );
  if (!upcomingPickup) return;

  const etaMinutes = await getRoadEtaMinutes(location, upcomingPickup.point);
  if (etaMinutes === null || !isPickupEtaWithinNotificationWindow(etaMinutes)) {
    return;
  }

  for (const passenger of upcomingPickup.passengers) {
    if (!isValidEntityId(passenger.tripId)) continue;
    const tripId = passenger.tripId;
    const claimedTrip = await prisma.trip.updateMany({
      where: {
        id: tripId,
        rideId,
        driverId,
        status: { in: ["pickup_in_progress", "confirmed"] },
        OR: [
          { pickupEtaNotifiedRideId: null },
          { pickupEtaNotifiedRideId: { not: rideId } },
        ],
      },
      data: {
        pickupEtaNotifiedRideId: rideId,
        pickupEtaNotifiedAt: now,
      },
    });
    if (claimedTrip.count !== 1) continue;

    const notifiedTrip = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { id: true, userId: true },
    });
    if (!notifiedTrip) continue;

    const notification = await createNotification({
      userId: String(notifiedTrip.userId),
      type: "pickup_eta_15m",
      title: "Driver approaching your pickup",
      body: `The driver is estimated to reach your pickup in about ${etaMinutes} minutes. Follow their live location.`,
      titleAr: "السائق يقترب من نقطة الالتقاط",
      bodyAr: `من المتوقع وصول السائق إلى نقطة الالتقاط خلال ${etaMinutes} دقيقة تقريبًا. تابع موقعه المباشر.`,
      data: {
        tripId: notifiedTrip.id,
        rideId,
        etaMinutes,
        linkUrl: `/my-trips/${notifiedTrip.id}`,
      },
    });

    if (!notification) {
      await prisma.trip.updateMany({
        where: {
          id: notifiedTrip.id,
          pickupEtaNotifiedRideId: rideId,
        },
        data: {
          pickupEtaNotifiedRideId: null,
          pickupEtaNotifiedAt: null,
        },
      });
    }
  }
}

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function ingestDriverLocation(
  request: NextRequest,
  resourceType: ResourceType,
  resourceId: string,
) {
  const invalidRequest = validateMutationRequest(request);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "driver") return jsonError("Forbidden", 403);
  if (!isValidEntityId(resourceId)) {
    return jsonError("Trip not found.", 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid location body.", 400);
  }

  const now = new Date();
  const validation = validateLocationInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      {
        error: validation.reason,
        ...(validation.errorCode ? { errorCode: validation.errorCode } : {}),
      },
      { status: 400 },
    );
  }

  try {
    let subjectType: DriverLocationSubject;
    let subjectId: string;
    let tripIds: string[];
    let pickupEtaRide: PickupEtaRide | null = null;

    if (resourceType === "ride") {
      const rideRow = await prisma.ride.findFirst({
        where: {
          id: resourceId,
          driverId: session.userId,
          status: "active",
        },
        include: rideInclude,
      });
      if (!rideRow) return jsonError("Active ride not found.", 404);

      pickupEtaRide = mapRideToDto(rideRow) as unknown as PickupEtaRide;
      subjectType = "ride";
      subjectId = rideRow.id;
      const trips = await prisma.trip.findMany({
        where: {
          rideId: rideRow.id,
          driverId: session.userId,
          status: { in: ["pickup_in_progress", "active"] },
        },
        select: { id: true },
      });
      tripIds = trips.map((trip) => trip.id);
    } else {
      const trip = await prisma.trip.findFirst({
        where: {
          id: resourceId,
          driverId: session.userId,
          status: { in: ["pickup_in_progress", "active"] },
        },
        select: { id: true, rideId: true },
      });
      if (!trip) return jsonError("Active trip not found.", 404);

      if (trip.rideId) {
        const rideRow = await prisma.ride.findFirst({
          where: {
            id: trip.rideId,
            driverId: session.userId,
            status: "active",
          },
          include: rideInclude,
        });
        if (!rideRow) return jsonError("Active ride not found.", 409);

        pickupEtaRide = mapRideToDto(rideRow) as unknown as PickupEtaRide;
        subjectType = "ride";
        subjectId = rideRow.id;
        const trips = await prisma.trip.findMany({
          where: {
            rideId: rideRow.id,
            driverId: session.userId,
            status: { in: ["pickup_in_progress", "active"] },
          },
          select: { id: true },
        });
        tripIds = trips.map((item) => item.id);
      } else {
        subjectType = "trip";
        subjectId = trip.id;
        tripIds = [subjectId];
      }
    }

    const limited = await enforceRateLimitByIdentity(
      "driver-location",
      `${session.userId}:${subjectType}:${subjectId}`,
      { limit: 25, windowMs: 60_000 },
      "DRIVER_LOCATION_RATE_LIMIT",
    );
    if (limited) return limited;

    const location = {
      ...validation.value,
      receivedAt: now,
    };
    await saveDriverLocation({
      subjectType,
      subjectId,
      driverId: session.userId,
      location,
      now,
    });
    if (subjectType === "ride") {
      await saveRideLocationSample({
        rideId: subjectId,
        driverId: session.userId,
        location,
        now,
      });
    }
    let realtimeAvailable = true;
    try {
      await publishTripDriverLocation(tripIds, {
        lat: location.lat,
        lng: location.lng,
        accuracy: location.accuracy,
        heading: location.heading,
        speed: location.speed,
        recordedAt: location.recordedAt.toISOString(),
        receivedAt: now.toISOString(),
      });
    } catch (error) {
      realtimeAvailable = false;
      logLiveShareFailure("[driver location realtime publish]", error);
    }

    if (pickupEtaRide) {
      try {
        await maybeNotifyUpcomingPickup(
          pickupEtaRide,
          session.userId,
          location,
          now,
        );
      } catch (error) {
        console.error("[driver pickup ETA notification]", error);
      }
    }

    return NextResponse.json({
      ok: true,
      realtimeAvailable,
      receivedAt: now.toISOString(),
    });
  } catch (error) {
    logLiveShareFailure("[driver location ingestion]", error);
    return jsonError("Live location updates are temporarily unavailable.", 503);
  }
}

export async function stopDriverLocation(
  request: NextRequest,
  resourceType: ResourceType,
  resourceId: string,
) {
  const invalidRequest = validateMutationRequest(request, {
    requireJson: false,
  });
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "driver") return jsonError("Forbidden", 403);
  if (!isValidEntityId(resourceId)) {
    return jsonError("Trip not found.", 404);
  }

  try {
    let subjectType: DriverLocationSubject;
    let subjectId: string;
    let tripIds: string[];

    if (resourceType === "ride") {
      const ride = await prisma.ride.findFirst({
        where: {
          id: resourceId,
          driverId: session.userId,
          status: "active",
        },
        select: { id: true },
      });
      if (!ride) return jsonError("Active ride not found.", 404);
      subjectType = "ride";
      subjectId = ride.id;
      const trips = await prisma.trip.findMany({
        where: {
          rideId: ride.id,
          driverId: session.userId,
          status: { in: ["pickup_in_progress", "active"] },
        },
        select: { id: true },
      });
      tripIds = trips.map((trip) => trip.id);
    } else {
      const trip = await prisma.trip.findFirst({
        where: {
          id: resourceId,
          driverId: session.userId,
          status: { in: ["pickup_in_progress", "active"] },
        },
        select: { id: true, rideId: true },
      });
      if (!trip) return jsonError("Active trip not found.", 404);
      if (trip.rideId) {
        const ride = await prisma.ride.findFirst({
          where: {
            id: trip.rideId,
            driverId: session.userId,
            status: "active",
          },
          select: { id: true },
        });
        if (!ride) return jsonError("Active ride not found.", 409);
        subjectType = "ride";
        subjectId = ride.id;
        const trips = await prisma.trip.findMany({
          where: {
            rideId: ride.id,
            driverId: session.userId,
            status: { in: ["pickup_in_progress", "active"] },
          },
          select: { id: true },
        });
        tripIds = trips.map((item) => item.id);
      } else {
        subjectType = "trip";
        subjectId = trip.id;
        tripIds = [subjectId];
      }
    }

    const limited = await enforceRateLimitByIdentity(
      "driver-location-stop",
      `${session.userId}:${subjectType}:${subjectId}`,
      { limit: 5, windowMs: 60_000 },
      "DRIVER_LOCATION_RATE_LIMIT",
    );
    if (limited) return limited;

    const now = new Date();
    await deleteDriverLocation(subjectType, subjectId, now);
    let realtimeAvailable = true;
    try {
      await publishTripDriverLocationStopped(tripIds, now.toISOString());
    } catch (error) {
      realtimeAvailable = false;
      logLiveShareFailure("[driver location stop realtime publish]", error);
    }
    return NextResponse.json({ ok: true, realtimeAvailable });
  } catch (error) {
    logLiveShareFailure("[driver location stop]", error);
    return jsonError("Unable to stop live location sharing.", 503);
  }
}
