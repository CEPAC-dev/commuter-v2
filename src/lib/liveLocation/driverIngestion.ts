import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { validateLocationInput } from "@/lib/liveShare/logic";
import { validateMutationRequest } from "@/lib/security/request";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { Ride } from "@/models/Ride";
import { RideLocationSample } from "@/models/RideLocationSample";
import { Trip } from "@/models/Trip";
import { DriverLocation } from "@/models/DriverLocation";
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
import { saveDriverLocation, type DriverLocationSubject } from "./store";

type ResourceType = "ride" | "trip";
type PickupEtaRide = Record<string, unknown> & { _id: Types.ObjectId };

const PICKUP_ETA_CHECK_INTERVAL_MS = 60_000;
const RIDE_LOCATION_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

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
  const claimedCheck = await DriverLocation.updateOne(
    {
      subjectType: "ride",
      subjectId: ride._id,
      driverId: new Types.ObjectId(driverId),
      $or: [
        { pickupEtaCheckedAt: { $exists: false } },
        { pickupEtaCheckedAt: null },
        {
          pickupEtaCheckedAt: {
            $lte: new Date(now.getTime() - PICKUP_ETA_CHECK_INTERVAL_MS),
          },
        },
      ],
    },
    { $set: { pickupEtaCheckedAt: now } },
  );
  if (claimedCheck.modifiedCount !== 1) return;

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
    if (!Types.ObjectId.isValid(passenger.tripId)) continue;
    const tripId = new Types.ObjectId(passenger.tripId);
    const notifiedTrip = await Trip.findOneAndUpdate(
      {
        _id: tripId,
        rideId: ride._id,
        driverId: new Types.ObjectId(driverId),
        status: { $in: ["pickup_in_progress", "confirmed"] },
        pickupEtaNotifiedRideId: { $ne: ride._id },
      },
      {
        $set: {
          pickupEtaNotifiedRideId: ride._id,
          pickupEtaNotifiedAt: now,
        },
      },
      { returnDocument: "after" },
    )
      .select("_id userId")
      .lean<{ _id: Types.ObjectId; userId: Types.ObjectId } | null>();
    if (!notifiedTrip) continue;

    const notification = await createNotification({
      userId: String(notifiedTrip.userId),
      type: "pickup_eta_15m",
      title: "Driver approaching your pickup",
      body: `The driver is estimated to reach your pickup in about ${etaMinutes} minutes. Follow their live location.`,
      titleAr: "السائق يقترب من نقطة الالتقاط",
      bodyAr: `من المتوقع وصول السائق إلى نقطة الالتقاط خلال ${etaMinutes} دقيقة تقريبًا. تابع موقعه المباشر.`,
      data: {
        tripId: String(notifiedTrip._id),
        rideId,
        etaMinutes,
        linkUrl: `/my-trips/${notifiedTrip._id}`,
      },
    });

    if (!notification) {
      await Trip.updateOne(
        {
          _id: notifiedTrip._id,
          pickupEtaNotifiedRideId: ride._id,
        },
        {
          $unset: {
            pickupEtaNotifiedRideId: 1,
            pickupEtaNotifiedAt: 1,
          },
        },
      );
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
  if (!Types.ObjectId.isValid(resourceId)) {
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
    await connectDB();

    let subjectType: DriverLocationSubject;
    let subjectId: string;
    let tripIds: string[];
    let pickupEtaRide: PickupEtaRide | null = null;

    if (resourceType === "ride") {
      const ride = await Ride.findOne({
        _id: resourceId,
        driverId: session.userId,
        status: "active",
      })
        .select("_id rideType route passengers")
        .lean<PickupEtaRide | null>();
      if (!ride) return jsonError("Active ride not found.", 404);

      pickupEtaRide = ride;
      subjectType = "ride";
      subjectId = String(ride._id);
      const trips = await Trip.find({
        rideId: ride._id,
        driverId: session.userId,
        status: { $in: ["pickup_in_progress", "active"] },
      })
        .select("_id")
        .lean();
      tripIds = trips.map((trip) => String(trip._id));
    } else {
      const trip = await Trip.findOne({
        _id: resourceId,
        driverId: session.userId,
        status: { $in: ["pickup_in_progress", "active"] },
      })
        .select("_id rideId")
        .lean<{ _id: unknown; rideId?: unknown | null }>();
      if (!trip) return jsonError("Active trip not found.", 404);

      if (trip.rideId) {
        const ride = await Ride.findOne({
          _id: trip.rideId,
          driverId: session.userId,
          status: "active",
        })
          .select("_id rideType route passengers")
          .lean<PickupEtaRide | null>();
        if (!ride) return jsonError("Active ride not found.", 409);

        pickupEtaRide = ride;
        subjectType = "ride";
        subjectId = String(ride._id);
        const trips = await Trip.find({
          rideId: ride._id,
          driverId: session.userId,
          status: { $in: ["pickup_in_progress", "active"] },
        })
          .select("_id")
          .lean();
        tripIds = trips.map((item) => String(item._id));
      } else {
        subjectType = "trip";
        subjectId = String(trip._id);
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
      await RideLocationSample.create({
        rideId: new Types.ObjectId(subjectId),
        driverId: new Types.ObjectId(session.userId),
        ...location,
        expiresAt: new Date(now.getTime() + RIDE_LOCATION_HISTORY_RETENTION_MS),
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
  if (!Types.ObjectId.isValid(resourceId)) {
    return jsonError("Trip not found.", 404);
  }

  try {
    await connectDB();
    let subjectType: DriverLocationSubject;
    let subjectId: string;
    let tripIds: string[];

    if (resourceType === "ride") {
      const ride = await Ride.findOne({
        _id: resourceId,
        driverId: session.userId,
        status: "active",
      })
        .select("_id")
        .lean();
      if (!ride) return jsonError("Active ride not found.", 404);
      subjectType = "ride";
      subjectId = String(ride._id);
      const trips = await Trip.find({
        rideId: ride._id,
        driverId: session.userId,
        status: { $in: ["pickup_in_progress", "active"] },
      })
        .select("_id")
        .lean();
      tripIds = trips.map((trip) => String(trip._id));
    } else {
      const trip = await Trip.findOne({
        _id: resourceId,
        driverId: session.userId,
        status: { $in: ["pickup_in_progress", "active"] },
      })
        .select("_id rideId")
        .lean<{ _id: unknown; rideId?: unknown | null }>();
      if (!trip) return jsonError("Active trip not found.", 404);
      if (trip.rideId) {
        const ride = await Ride.findOne({
          _id: trip.rideId,
          driverId: session.userId,
          status: "active",
        })
          .select("_id")
          .lean();
        if (!ride) return jsonError("Active ride not found.", 409);
        subjectType = "ride";
        subjectId = String(ride._id);
        const trips = await Trip.find({
          rideId: ride._id,
          driverId: session.userId,
          status: { $in: ["pickup_in_progress", "active"] },
        })
          .select("_id")
          .lean();
        tripIds = trips.map((item) => String(item._id));
      } else {
        subjectType = "trip";
        subjectId = String(trip._id);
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

    await DriverLocation.deleteOne({ subjectType, subjectId });
    let realtimeAvailable = true;
    try {
      await publishTripDriverLocationStopped(tripIds, new Date().toISOString());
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
