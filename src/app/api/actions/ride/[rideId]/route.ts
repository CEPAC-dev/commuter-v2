import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { toMinor } from "@/lib/db/money";
import {
  appendRideLog,
  findRideDto,
  findRideRow,
  mapRideToDto,
  withTxRetry,
  type RideWithRelations,
} from "@/lib/repositories/booking.repo";
import { getVehiclePassengerCapacity } from "@/lib/config/vehicles";
import { getSession } from "@/lib/auth/session";
import * as rideActions from "@/lib/services/rideActionHelpers";
import { creditReferralBonusIfEligible } from "@/lib/referral";
import { normalizeSharedRidePassengers } from "@/lib/services/sharedRideManifest";
import { notifyAdminsOfCompletedPaidTrip } from "@/lib/notifications/adminActivity";
import { notifyPassengersOfNoShowTrips } from "@/lib/notifications/noShowTrip";
import { createNotification } from "@/lib/notifications/createNotification";
import {
  getRideActionStatusDecision,
  shouldBlockRideActionForOpenIncident,
} from "@/lib/rideActionGuards";
import {
  areRidePassengersTerminal,
  getCompletableTripIds,
  getNoShowTripIds,
} from "@/lib/rideTripCompletion";
import {
  canMarkNoShow,
  NO_SHOW_MIN_WAIT_MINUTES,
} from "@/lib/noShowRules";
import {
  assertPickupPinSecret,
  verifyPin,
  PickupPinConfigError,
} from "@/lib/pickupPin";
import { decidePickupPinAttempt } from "@/lib/pickupPinAttempts";
import {
  createPickupPinAuditRecord,
  sanitizePickupPinFields,
} from "@/lib/pickupPinSafety";
import {
  planBoardingSeatAssignments,
} from "@/lib/seatAllocation";

interface RideRouteStop {
  address?: string;
  point: { address: string; lat: number; lng: number };
  alighting?: unknown;
  boarding?: unknown;
  boardingNumber?: number;
  alightingNumber?: number;
  waitingMinutes: number;
}

interface RidePassengerLike {
  tripId?: string | { toString(): string } | null;
  tripNumber?: number | null;
  userId?: string | { toString(): string } | null;
  passengerNumber?: number | null;
  pickup?: { address?: string; lat?: number; lng?: number } | null;
  dropoff?: { address?: string; lat?: number; lng?: number } | null;
  status?: string | null;
  arrivedAt?: Date | string | null;
  noShowAt?: Date | string | null;
  numberOfPassengers?: number | null;
  tripCost?: number | null;
  pickupOrder?: number | null;
  dropoffOrder?: number | null;
  pickupStation?: {
    id?: number | null;
    name?: string | null;
    address?: string | null;
  } | null;
  dropoffStation?: {
    id?: number | null;
    name?: string | null;
    address?: string | null;
  } | null;
  seatNumbers?: number[] | null;
}

interface RideDocLike {
  passengers?: RidePassengerLike[];
  route?: RideRouteStop[];
  vehicleType?: string;
  vehicleCapacity?: number;
  driverId?: string | null;
  rideType?: string;
  status?: string;
}

type PendingRideLogEntry = {
  action: string;
  tripId?: string | null;
  userId?: string | null;
  stationIndex?: number | null;
  stationName?: string | null;
  previousStatus?: string | null;
  newStatus?: string | null;
  metadata?: Record<string, unknown> | null;
};

class ActionResponseAbort extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;

  constructor(status: number, payload: Record<string, unknown>) {
    super("ACTION_RESPONSE_ABORT");
    this.name = "ActionResponseAbort";
    this.status = status;
    this.payload = payload;
  }
}

function parseDriverLocation(value: unknown): RideRouteStop["point"] | null {
  if (!value || typeof value !== "object") return null;
  const location = value as Record<string, unknown>;
  const { lat, lng } = location;
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    typeof lng !== "number" ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  const address =
    typeof location.address === "string" && location.address.trim()
      ? location.address.trim().slice(0, 500)
      : "Driver final location";
  return { lat, lng, address };
}

function noShowTooEarlyPayload(
  arrivedAt: Date | string | null | undefined,
  tripId?: string,
): Record<string, unknown> {
  const decision = canMarkNoShow({
    arrivedAt,
    now: new Date(),
    minWaitMinutes: NO_SHOW_MIN_WAIT_MINUTES,
  });
  return {
    success: false,
    errorCode: "NO_SHOW_TOO_EARLY",
    error: "Wait at the pickup before marking the passenger as not present.",
    remainingSeconds: decision.remainingSeconds,
    arrivedAt:
      arrivedAt instanceof Date
        ? arrivedAt.toISOString()
        : typeof arrivedAt === "string" && Number.isFinite(Date.parse(arrivedAt))
          ? new Date(arrivedAt).toISOString()
          : null,
    ...(tripId ? { tripId } : {}),
  };
}

function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed) : null;
  }
  return null;
}

function parseOptionalInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    Number.isFinite(Number(value))
  ) {
    return Math.trunc(Number(value));
  }
  return null;
}

function buildWorkingRidePassengers(
  rideDto: ReturnType<typeof mapRideToDto>,
): RidePassengerLike[] {
  if (rideDto.rideType === "shared") {
    return normalizeSharedRidePassengers(
      rideDto as unknown as Record<string, unknown>,
    ) as unknown as RidePassengerLike[];
  }
  return rideDto.passengers.map((passenger) => ({
    ...passenger,
    seatNumbers: Array.isArray(passenger.seatNumbers)
      ? [...passenger.seatNumbers]
      : [],
  })) as unknown as RidePassengerLike[];
}

async function persistRidePassengers(
  tx: TxClient,
  rideId: string,
  existingRows: RideWithRelations["passengers"],
  passengers: RidePassengerLike[],
): Promise<void> {
  const existingByTripId = new Map(
    existingRows.map((row) => [row.tripId, row]),
  );

  for (const passenger of passengers) {
    const passengerTripId = String(passenger.tripId ?? "");
    if (!isValidEntityId(passengerTripId)) continue;

    const existing = existingByTripId.get(passengerTripId);
    const nextStatus = String(passenger.status ?? "waiting");
    const nextSeats = Array.isArray(passenger.seatNumbers)
      ? passenger.seatNumbers
      : [];
    const nextArrivedAt = toNullableDate(passenger.arrivedAt);
    const nextNoShowAt = toNullableDate(passenger.noShowAt);

    if (existing) {
      const nextPickupOrder =
        Number(passenger.pickupOrder ?? existing.pickupOrder) ||
        existing.pickupOrder;
      const nextDropoffOrder =
        Number(passenger.dropoffOrder ?? existing.dropoffOrder) ||
        existing.dropoffOrder;

      await tx.ridePassenger.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          seatNumbers: nextSeats,
          arrivedAt: nextArrivedAt,
          noShowAt: nextNoShowAt,
          pickupOrder: nextPickupOrder,
          dropoffOrder: nextDropoffOrder,
        },
      });
      continue;
    }

    const tripRow = await tx.trip.findUnique({
      where: { id: passengerTripId },
      select: {
        id: true,
        tripNumber: true,
        userId: true,
        pickupAddress: true,
        pickupLat: true,
        pickupLng: true,
        dropoffAddress: true,
        dropoffLat: true,
        dropoffLng: true,
        numberOfPassengers: true,
        priceMinor: true,
        pickupStation: true,
        dropoffStation: true,
      },
    });
    if (!tripRow) continue;

    const pickup = passenger.pickup;
    const dropoff = passenger.dropoff;
    const pickupOrder = Number(passenger.pickupOrder ?? 1) || 1;
    const dropoffOrder = Number(passenger.dropoffOrder ?? 1) || 1;
    const numberOfPassengers =
      Number(
        passenger.numberOfPassengers ?? tripRow.numberOfPassengers ?? 1,
      ) || 1;
    const tripCostMinor =
      typeof passenger.tripCost === "number" &&
      Number.isFinite(passenger.tripCost)
        ? toMinor(passenger.tripCost)
        : tripRow.priceMinor ?? BigInt(0);

    await tx.ridePassenger.upsert({
      where: { rideId_tripId: { rideId, tripId: passengerTripId } },
      create: {
        id: newEntityId(),
        rideId,
        tripId: passengerTripId,
        tripNumber:
          typeof passenger.tripNumber === "number"
            ? passenger.tripNumber
            : tripRow.tripNumber,
        userId:
          typeof passenger.userId === "string" && passenger.userId
            ? passenger.userId
            : tripRow.userId,
        passengerNumber:
          typeof passenger.passengerNumber === "number"
            ? passenger.passengerNumber
            : null,
        pickupAddress:
          typeof pickup?.address === "string"
            ? pickup.address
            : tripRow.pickupAddress,
        pickupLat:
          typeof pickup?.lat === "number" ? pickup.lat : tripRow.pickupLat,
        pickupLng:
          typeof pickup?.lng === "number" ? pickup.lng : tripRow.pickupLng,
        dropoffAddress:
          typeof dropoff?.address === "string"
            ? dropoff.address
            : tripRow.dropoffAddress,
        dropoffLat:
          typeof dropoff?.lat === "number" ? dropoff.lat : tripRow.dropoffLat,
        dropoffLng:
          typeof dropoff?.lng === "number" ? dropoff.lng : tripRow.dropoffLng,
        pickupOrder,
        dropoffOrder,
        numberOfPassengers,
        tripCostMinor,
        ...(passenger.pickupStation !== undefined &&
        passenger.pickupStation !== null
          ? {
              pickupStation:
                passenger.pickupStation as unknown as Prisma.InputJsonValue,
            }
          : tripRow.pickupStation !== null
            ? {
                pickupStation:
                  tripRow.pickupStation as Prisma.InputJsonValue,
              }
            : {}),
        ...(passenger.dropoffStation !== undefined &&
        passenger.dropoffStation !== null
          ? {
              dropoffStation:
                passenger.dropoffStation as unknown as Prisma.InputJsonValue,
            }
          : tripRow.dropoffStation !== null
            ? {
                dropoffStation:
                  tripRow.dropoffStation as Prisma.InputJsonValue,
              }
            : {}),
        seatNumbers: nextSeats,
        arrivedAt: nextArrivedAt,
        noShowAt: nextNoShowAt,
        status: nextStatus,
      },
      update: {
        status: nextStatus,
        seatNumbers: nextSeats,
        arrivedAt: nextArrivedAt,
        noShowAt: nextNoShowAt,
        pickupOrder,
        dropoffOrder,
      },
    });
  }
}

interface RideLogLike {
  action?: string;
  stationIndex?: number | null;
  createdAt?: Date;
}

function getPassengerStatus(
  passenger: RidePassengerLike | null | undefined,
): string {
  return String(passenger?.status ?? "waiting").toLowerCase();
}

function normalizeStationValue(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

type PickupPinTrip = {
  id: string;
  userId: string;
  status: string;
  pinVersion: number;
  pinFailedAttempts: number;
  pinLockedUntil: Date | null;
};

async function logPickupPinEvent(
  trip: PickupPinTrip,
  rideId: string,
  driverId: string,
  action: "pickup_pin_ok" | "pickup_pin_failed" | "pickup_pin_lockout",
  failedAttempts?: number,
) {
  const auditRecord = createPickupPinAuditRecord({
    tripId: trip.id as unknown as Parameters<
      typeof createPickupPinAuditRecord
    >[0]["tripId"],
    rideId,
    userId: trip.userId as unknown as Parameters<
      typeof createPickupPinAuditRecord
    >[0]["userId"],
    driverId,
    status: trip.status,
    action,
    failedAttempts,
  });

  await prisma.auditLog.create({
    data: {
      id: newEntityId(),
      tripId: String(auditRecord.tripId),
      rideId: auditRecord.rideId,
      userId: String(auditRecord.userId),
      driverId: auditRecord.driverId,
      status: auditRecord.status,
      previousStatus: auditRecord.previousStatus,
      action: auditRecord.action,
      description: auditRecord.description,
      metadata: (auditRecord.metadata ?? {}) as Prisma.InputJsonValue,
      actorType: auditRecord.actorType,
      actorId: auditRecord.actorId,
    },
  });
}

function pickupPinAttemptWhere(
  trip: PickupPinTrip,
  rideId: string,
): Prisma.TripWhereInput {
  return {
    id: trip.id,
    rideId,
    status: { in: ["confirmed", "pickup_in_progress", "active"] },
    pinLockedUntil: trip.pinLockedUntil ?? null,
    pinVersion: trip.pinVersion ?? 0,
    pinFailedAttempts: trip.pinFailedAttempts ?? 0,
  };
}

async function recordPickupPinFailure(
  tripId: string,
  rideId: string,
  driverId: string,
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const trip = await prisma.trip.findFirst({
      where: { id: tripId, rideId },
      select: {
        id: true,
        userId: true,
        status: true,
        pinVersion: true,
        pinFailedAttempts: true,
        pinLockedUntil: true,
      },
    });
    if (!trip) return { kind: "trip_changed" as const };

    const now = new Date();
    const decision = decidePickupPinAttempt(
      {
        failedAttempts: trip.pinFailedAttempts ?? 0,
        lockedUntil: trip.pinLockedUntil,
      },
      false,
      now,
    );
    if (decision.kind === "locked" && !decision.lockoutStarted) {
      return decision;
    }

    const nextLockedUntil =
      decision.kind === "locked" ? decision.lockedUntil : null;

    const updated = await prisma.trip.updateMany({
      where: pickupPinAttemptWhere(trip, rideId),
      data: {
        pinFailedAttempts: decision.failedAttempts,
        pinLockedUntil: nextLockedUntil,
      },
    });
    if (updated.count !== 1) continue;

    const updatedTrip: PickupPinTrip = {
      ...trip,
      pinFailedAttempts: decision.failedAttempts,
      pinLockedUntil: nextLockedUntil,
    };

    await logPickupPinEvent(
      updatedTrip,
      rideId,
      driverId,
      "pickup_pin_failed",
      decision.failedAttempts,
    );
    if (decision.kind === "locked" && decision.lockoutStarted) {
      await logPickupPinEvent(
        updatedTrip,
        rideId,
        driverId,
        "pickup_pin_lockout",
        decision.failedAttempts,
      );
    }
    return decision;
  }
  return { kind: "trip_changed" as const };
}

async function resetPickupPinAttempts(
  trip: PickupPinTrip,
  rideId: string,
): Promise<"reset" | "locked" | "changed"> {
  const now = new Date();
  if (trip.pinLockedUntil && trip.pinLockedUntil.getTime() > now.getTime()) {
    return "locked";
  }

  const updated = await prisma.trip.updateMany({
    where: pickupPinAttemptWhere(trip, rideId),
    data: {
      pinFailedAttempts: 0,
      pinLockedUntil: null,
    },
  });
  if (updated.count === 1) return "reset";

  const current = await prisma.trip.findUnique({
    where: { id: trip.id },
    select: { pinLockedUntil: true },
  });
  return current?.pinLockedUntil &&
    current.pinLockedUntil.getTime() > now.getTime()
    ? "locked"
    : "changed";
}

function getPassengerStationKey(
  passenger: RidePassengerLike | null | undefined,
  direction: "pickup" | "dropoff",
) {
  const orderValue =
    direction === "pickup"
      ? Number(passenger?.pickupOrder ?? 0)
      : Number(passenger?.dropoffOrder ?? 0);

  if (orderValue > 0) {
    return { type: "order" as const, value: orderValue };
  }

  const station =
    direction === "pickup"
      ? passenger?.pickupStation
      : passenger?.dropoffStation;

  if (
    typeof station?.id === "number" &&
    Number.isFinite(station.id) &&
    station.id > 0
  ) {
    return { type: "id" as const, value: station.id };
  }

  const stationName = station?.name ?? station?.address ?? null;
  if (stationName) {
    return { type: "name" as const, value: stationName };
  }

  return null;
}

function stationMatchesPassenger(
  passenger: RidePassengerLike | null | undefined,
  stationIndex: number,
  stationName: string | null | undefined,
  direction: "pickup" | "dropoff",
) {
  const stationReference = getPassengerStationKey(passenger, direction);
  if (!stationReference) {
    return false;
  }

  if (stationReference.type === "order") {
    return stationIndex === stationReference.value;
  }

  if (stationReference.type === "id") {
    return false;
  }

  const normalizedStationName = normalizeStationValue(stationName);
  const normalizedPassengerStation = normalizeStationValue(
    stationReference.value,
  );

  return (
    Boolean(normalizedStationName) &&
    normalizedStationName === normalizedPassengerStation
  );
}

function getRemainingStations(ride: RideDocLike | null | undefined) {
  const route = Array.isArray(ride?.route) ? ride.route : [];
  const remainingStationKeys = new Set<number>();

  for (const passenger of ride?.passengers ?? []) {
    const status = getPassengerStatus(passenger);

    if (status === "waiting") {
      const pickupKey = getPassengerStationKey(passenger, "pickup");
      if (!pickupKey) {
        continue;
      }

      for (const [index, stop] of route.entries()) {
        const stationIndex = index + 1;
        const stationName = stop?.point?.address ?? stop?.address ?? null;

        if (
          (pickupKey.type === "order" && stationIndex === pickupKey.value) ||
          (pickupKey.type === "name" &&
            normalizeStationValue(stationName) ===
              normalizeStationValue(pickupKey.value))
        ) {
          remainingStationKeys.add(stationIndex);
        }
      }
    }

    if (["picked_up", "boarding", "on_board"].includes(status)) {
      const dropoffKey = getPassengerStationKey(passenger, "dropoff");
      if (!dropoffKey) {
        continue;
      }

      for (const [index, stop] of route.entries()) {
        const stationIndex = index + 1;
        const stationName = stop?.point?.address ?? stop?.address ?? null;

        if (
          (dropoffKey.type === "order" && stationIndex === dropoffKey.value) ||
          (dropoffKey.type === "name" &&
            normalizeStationValue(stationName) ===
              normalizeStationValue(dropoffKey.value))
        ) {
          remainingStationKeys.add(stationIndex);
        }
      }
    }
  }

  return route
    .map((stop: RideRouteStop, index: number) => {
      const stationIndex = index + 1;
      if (!remainingStationKeys.has(stationIndex)) {
        return null;
      }
      return {
        stationIndex,
        stationName: stop?.point?.address ?? `Station ${stationIndex}`,
      };
    })
    .filter(Boolean) as Array<{ stationIndex: number; stationName: string }>;
}

function getSeatCapacity(ride: RideDocLike): number {
  return getVehiclePassengerCapacity(ride.vehicleType ?? "");
}

/**
 * GET /api/actions/ride/:rideId
 * Get the next action/prompt for the driver based on current ride state
 * Returns:
 * - For shared rides: station information and boarding/alighting counts
 * - For private rides: pickup/stop point information
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ rideId: string }> },
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { rideId } = await context.params;

    const ride = await findRideDto(rideId);

    if (!ride) {
      return NextResponse.json(
        { success: false, error: "Ride not found" },
        { status: 404 },
      );
    }

    // Verify driver owns this ride
    if (ride.driverId !== session.userId) {
      return NextResponse.json(
        { success: false, error: "Forbidden - not your ride" },
        { status: 403 },
      );
    }

    // Get ride logs to determine current progress
    const logs = await prisma.auditLog.findMany({
      where: { rideId },
      orderBy: { createdAt: "desc" },
    });

    const lastLog = logs[0];

    // Determine next action based on ride type and current state
    let nextAction: Record<string, unknown> = {};

    if (ride.rideType === "shared") {
      nextAction = getNextSharedRideAction(ride as unknown as Parameters<typeof getNextSharedRideAction>[0], logs, lastLog);
    } else if (ride.rideType === "private") {
      nextAction = getNextPrivateRideAction(ride as unknown as Parameters<typeof getNextPrivateRideAction>[0], logs, lastLog);
    }

    return NextResponse.json(
      {
        success: true,
        rideId,
        currentStatus: ride.status,
        rideType: ride.rideType,
        nextAction,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/actions/ride/:rideId]", error);
    return NextResponse.json(
      { success: false, error: "Failed to get next action" },
      { status: 500 },
    );
  }
}

/**
 * Determine next action for shared rides
 */
function getNextSharedRideAction(
  ride: RideDocLike & { route?: RideRouteStop[] },
  logs: RideLogLike[],
  lastLog?: RideLogLike,
) {
  const route = (ride.route ?? []) as RideRouteStop[];

  if (ride.status === "completed") {
    return {
      type: "completed",
      label: "Ride completed",
      timestamp: new Date(),
    };
  }

  // Check if ride hasn't started yet
  if (!lastLog || lastLog.action === "matched") {
    return {
      type: "start_ride",
      label: "Start Ride",
      description: "Press to begin the ride",
      timestamp: new Date(),
    };
  }

  // Find last station arrived at
  let lastStationIndex = -1;
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].action === "station_arrived") {
      lastStationIndex = logs[i].stationIndex || -1;
      break;
    }
  }

  // If no station arrived yet, prompt first station
  if (lastStationIndex === -1 && route.length > 0) {
    return {
      type: "station_arrived",
      stationIndex: 0,
      stationName: route[0].point.address,
      requiresBoardingAlighting: true,
      allowBoarding: true,
      allowAlighting: false, // First station: no alighting
      nextStationIndex: 0,
      timestamp: new Date(),
    };
  }

  // If we've arrived at the last station, prompt end ride
  if (lastStationIndex === route.length - 1) {
    return {
      type: "end_ride",
      label: "End Ride",
      description: "Press to complete the ride",
      timestamp: new Date(),
    };
  }

  // Otherwise, prompt next station
  const nextStationIndex = lastStationIndex + 1;
  if (nextStationIndex < route.length) {
    const isLastStation = nextStationIndex === route.length - 1;

    return {
      type: "station_arrived",
      stationIndex: nextStationIndex,
      stationName: route[nextStationIndex].point.address,
      requiresBoardingAlighting: true,
      allowBoarding: !isLastStation, // Last station: no boarding
      allowAlighting: true,
      nextStationIndex,
      timestamp: new Date(),
    };
  }

  // Default: end ride
  return {
    type: "end_ride",
    label: "End Ride",
    description: "Press to complete the ride",
    timestamp: new Date(),
  };
}

/**
 * Determine next action for private rides
 */
function getNextPrivateRideAction(
  ride: RideDocLike & { route?: RideRouteStop[] },
  logs: RideLogLike[],
  lastLog?: RideLogLike,
) {
  const route = (ride.route ?? []) as RideRouteStop[];

  if (ride.status === "completed") {
    return {
      type: "completed",
      label: "Ride completed",
      timestamp: new Date(),
    };
  }

  // Check if ride hasn't started yet
  if (!lastLog || lastLog.action === "matched") {
    return {
      type: "start_ride",
      label: "Start Ride",
      description: "Press to begin the ride",
      timestamp: new Date(),
    };
  }

  // Check if we need to go to first passenger pickup
  const firstPickupLog = logs.find(
    (log) => log.action === "pickup_arrived" && (log.stationIndex ?? -1) === 0,
  );

  if (!firstPickupLog && route.length > 0) {
    return {
      type: "pickup_arrived",
      pickupAddress: route[0].point.address,
      passengerIndex: 0,
      requiresPickupConfirmation: true,
      options: ["Passenger picked up", "No show"],
      timestamp: new Date(),
    };
  }

  // Find last stop point we've handled
  let lastStopIndex = -1;
  for (let i = logs.length - 1; i >= 0; i--) {
    if (
      logs[i].action === "stop_point_arrived" ||
      logs[i].action === "passenger_picked_up"
    ) {
      lastStopIndex = (logs[i].stationIndex ?? -1) + 1;
      break;
    }
  }

  // Check if there are more stop points
  if (lastStopIndex < route.length) {
    const isLastStop = lastStopIndex === route.length - 1;

    return {
      type: "stop_point_arrived",
      stationIndex: lastStopIndex,
      stationName: route[lastStopIndex].point.address,
      isLastStop,
      requiresBoardingAlighting: true,
      allowBoarding: !isLastStop,
      allowAlighting: true,
      timestamp: new Date(),
    };
  }

  // All stops handled - prompt end ride
  return {
    type: "end_ride",
    label: "End Ride",
    description: "Press to complete the ride",
    timestamp: new Date(),
  };
}

/**
 * POST /api/actions/ride/:rideId
 * Process a driver action and create corresponding log
 */
function stripDriverRidePrices(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDriverRidePrices);
  }
  if (!value || typeof value !== "object" || value instanceof Date) {
    return value;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    if (key !== "totalCost" && key !== "tripCost") {
      sanitized[key] = stripDriverRidePrices(nestedValue);
    }
  }
  return sanitized;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ rideId: string }> },
) {
  let actionForLogging = "unknown";
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { rideId } = await context.params;
    const body = await request.json();

    // Fetch ride
    const initialRideRow = await findRideRow(rideId);

    if (!initialRideRow) {
      return NextResponse.json(
        { success: false, error: "Ride not found" },
        { status: 404 },
      );
    }

    const ride = mapRideToDto(initialRideRow);

    // Verify driver owns this ride
    if (!ride.driverId || ride.driverId !== session.userId) {
      return NextResponse.json(
        { success: false, error: "Forbidden - not your ride" },
        { status: 403 },
      );
    }

    const driverId: string = ride.driverId;

    const {
      action,
      tripId,
      stationIndex,
      stationName,
      boardingCount,
      alightingCount,
      metadata = {},
    } = body;
    actionForLogging =
      typeof action === "string" ? action.slice(0, 80) : "unknown";
    const safeMetadata = sanitizePickupPinFields(metadata) as Record<
      string,
      unknown
    >;

    const boardingIntent =
      (action === "boarding_alighting" && Number(boardingCount) > 0) ||
      (action === "station_arrived" &&
        Array.isArray(metadata?.confirmations) &&
        metadata.confirmations.some(
          (confirmation: { status?: unknown }) =>
            confirmation?.status === "arrived",
        ));
    const statusDecision = getRideActionStatusDecision(
      typeof action === "string" ? action : "",
      ride.status,
      ride.hasOpenIncident === true,
      boardingIntent,
    );
    if (statusDecision.kind === "unknown_action") {
      return NextResponse.json(
        { success: false, error: `Unknown action: ${action}` },
        { status: 400 },
      );
    }
    if (statusDecision.kind === "idempotent") {
      return NextResponse.json({
        success: true,
        message:
          action === "start_ride"
            ? "Ride already started"
            : "Ride already completed",
        action: action === "start_ride" ? "ride_started" : "ride_completed",
        data: stripDriverRidePrices(ride),
      });
    }
    if (statusDecision.kind === "incident_open") {
      return NextResponse.json(
        {
          success: false,
          errorCode: "INCIDENT_OPEN",
          error: "Ride actions are paused while the incident is being reviewed.",
        },
        { status: 409 },
      );
    }
    if (statusDecision.kind === "conflict") {
      return NextResponse.json(
        {
          success: false,
          errorCode: "RIDE_ACTION_STATUS_CONFLICT",
          error: `Action ${action} is not allowed when ride status is ${ride.status}.`,
        },
        { status: 409 },
      );
    }

    const initialPassengers = normalizeSharedRidePassengers(
      ride as unknown as Record<string, unknown>,
    ) as unknown as RidePassengerLike[];
    const numericStationIndex = parseOptionalInt(stationIndex);

    if (
      action === "station_arrived" &&
      (stationIndex === undefined ||
        stationIndex === null ||
        numericStationIndex === null ||
        typeof stationName !== "string" ||
        !stationName)
    ) {
      return NextResponse.json(
        {
          success: false,
          errorCode: "STATION_DETAILS_REQUIRED",
          error: "Missing stationIndex or stationName.",
        },
        { status: 400 },
      );
    }

    const arrivedConfirmations: Array<{ tripId?: unknown; pin?: unknown }> =
      action === "station_arrived" && Array.isArray(metadata?.confirmations)
        ? metadata.confirmations.filter(
            (confirmation: { status?: unknown }) =>
              confirmation?.status === "arrived",
          )
        : action === "passenger_picked_up"
          ? [{ tripId, pin: body.pin }]
          : [];
    if (action === "station_arrived") {
      const arrivingTripIds = arrivedConfirmations
        .map((confirmation) => String(confirmation.tripId ?? ""))
        .filter((targetTripId) => {
          const passenger = initialPassengers.find(
            (entry) => String(entry.tripId) === targetTripId,
          );
          return Boolean(
            passenger?.status === "waiting" &&
              stationMatchesPassenger(
                passenger,
                Number(stationIndex),
                stationName,
                "pickup",
              ),
          );
        });
      const routeLength = Array.isArray(ride.route) ? ride.route.length : 0;
      const isLastStation =
        routeLength > 0 && Number(stationIndex) === routeLength;
      const releasingTripIds = initialPassengers
        .filter(
          (passenger) =>
            ["boarding", "on_board", "picked_up"].includes(
              getPassengerStatus(passenger),
            ) &&
            ((getPassengerStatus(passenger) === "boarding" ||
              getPassengerStatus(passenger) === "picked_up") &&
            stationMatchesPassenger(
              passenger,
              Number(stationIndex),
              stationName,
              "pickup",
            )
              ? false
              : stationMatchesPassenger(
                  passenger,
                  Number(stationIndex),
                  stationName,
                  "dropoff",
                ) || isLastStation),
        )
        .map((passenger) => String(passenger.tripId));
      const seatPlan = planBoardingSeatAssignments({
        capacity: getSeatCapacity(ride as unknown as Parameters<typeof getSeatCapacity>[0]),
        passengers: initialPassengers.map((passenger) => ({
          tripId: String(passenger.tripId),
          status: getPassengerStatus(passenger),
          seatNumbers: passenger.seatNumbers,
          numberOfPassengers: passenger.numberOfPassengers ?? 1,
        })),
        boardingTripIds: arrivingTripIds,
        releasingTripIds,
      });
      if (!seatPlan.ok) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "SEATS_UNAVAILABLE",
            error: "Not enough seats are available for this group.",
          },
          { status: 409 },
        );
      }
    }

    const pinConfirmations = arrivedConfirmations.map((confirmation) => ({
      tripId: confirmation.tripId,
      pin:
        confirmation.pin ??
        (arrivedConfirmations.length === 1 ? body.pin : undefined),
    }));
    const verifiedPinTrips: Array<{
      tripId: string;
      pinVersion: number;
      trip: PickupPinTrip;
    }> = [];

    for (const confirmation of pinConfirmations) {
      if (
        typeof confirmation.tripId !== "string" ||
        !isValidEntityId(confirmation.tripId)
      ) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "PICKUP_PIN_TRIP_REQUIRED",
            error: "A valid trip is required for pickup verification.",
          },
          { status: 400 },
        );
      }
      const targetId = confirmation.tripId;
      if (
        verifiedPinTrips.some(
          (verifiedTrip) => verifiedTrip.tripId === targetId,
        )
      ) {
        continue;
      }
      const passenger = initialPassengers.find(
        (entry) => String(entry.tripId) === targetId,
      );
      if (!passenger) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "TRIP_NOT_IN_RIDE",
            error: "Trip is not part of this ride.",
          },
          { status: 403 },
        );
      }
      const passengerAlreadyBoarded = [
        "boarding",
        "on_board",
        "picked_up",
      ].includes(getPassengerStatus(passenger));
      if (
        action === "station_arrived" &&
        !passengerAlreadyBoarded &&
        (passenger.status !== "waiting" ||
          !stationMatchesPassenger(
            passenger,
            Number(stationIndex),
            stationName,
            "pickup",
          ))
      ) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "TRIP_NOT_PICKING_UP_HERE",
            error: "Trip is not boarding at this station.",
          },
          { status: 409 },
        );
      }

      const targetTrip = await prisma.trip.findFirst({
        where: {
          id: targetId,
          rideId: ride.id,
          status: { in: ["confirmed", "pickup_in_progress", "active"] },
        },
        select: {
          id: true,
          userId: true,
          status: true,
          pinVersion: true,
          pinFailedAttempts: true,
          pinLockedUntil: true,
        },
      });
      if (!targetTrip) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "TRIP_NOT_ELIGIBLE",
            error: "Trip is not eligible for pickup verification.",
          },
          { status: 409 },
        );
      }

      const now = new Date();
      const attemptDecision = decidePickupPinAttempt(
        {
          failedAttempts: targetTrip.pinFailedAttempts ?? 0,
          lockedUntil: targetTrip.pinLockedUntil,
        },
        false,
        now,
      );
      if (attemptDecision.kind === "locked" && !attemptDecision.lockoutStarted) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "PICKUP_PIN_LOCKED",
            error: "Pickup PIN verification is temporarily locked.",
          },
          { status: 429 },
        );
      }
      if (
        confirmation.pin === undefined ||
        confirmation.pin === null ||
        confirmation.pin === ""
      ) {
        return NextResponse.json(
          {
            success: false,
            errorCode: "PICKUP_PIN_REQUIRED",
            error: "Enter the passenger's four-digit pickup PIN.",
          },
          { status: 400 },
        );
      }
      assertPickupPinSecret();
      if (
        !verifyPin(
          confirmation.pin,
          targetTrip.id,
          ride.id,
          targetTrip.pinVersion ?? 0,
        )
      ) {
        const failure = await recordPickupPinFailure(
          targetId,
          ride.id,
          driverId,
        );
        if (failure.kind === "trip_changed") {
          return NextResponse.json(
            {
              success: false,
              errorCode: "PICKUP_PIN_RETRY",
              error: "Trip changed during PIN verification. Please retry.",
            },
            { status: 409 },
          );
        }
        return NextResponse.json(
          {
            success: false,
            errorCode:
              failure.kind === "locked"
                ? "PICKUP_PIN_LOCKED"
                : "PICKUP_PIN_INVALID",
            error:
              failure.kind === "locked"
                ? "Pickup PIN verification is temporarily locked."
                : "The pickup PIN is incorrect.",
          },
          { status: failure.kind === "locked" ? 429 : 400 },
        );
      }
      verifiedPinTrips.push({
        tripId: targetId,
        pinVersion: targetTrip.pinVersion ?? 0,
        trip: targetTrip,
      });
    }

    for (const verifiedTrip of verifiedPinTrips) {
      const resetResult = await resetPickupPinAttempts(
        verifiedTrip.trip,
        ride.id,
      );
      if (resetResult !== "reset") {
        return NextResponse.json(
          {
            success: false,
            errorCode:
              resetResult === "locked"
                ? "PICKUP_PIN_LOCKED"
                : "PICKUP_PIN_RETRY",
            error:
              resetResult === "locked"
                ? "Pickup PIN verification is temporarily locked."
                : "Trip changed during PIN verification. Please retry.",
          },
          { status: resetResult === "locked" ? 429 : 409 },
        );
      }
      await logPickupPinEvent(
        verifiedTrip.trip,
        ride.id,
        driverId,
        "pickup_pin_ok",
      );
    }

    const startLocation =
      action === "start_ride"
        ? parseDriverLocation(safeMetadata?.currentLocation)
        : null;
    const endLocation =
      action === "end_ride"
        ? parseDriverLocation(safeMetadata?.currentLocation)
        : null;

    const txOutcome = await withTxRetry(async (tx) => {
      const lockedRides = await tx.$queryRaw<
        Array<{
          id: string;
          driver_id: string | null;
          status: string;
          has_open_incident: boolean;
        }>
      >`
        SELECT id, driver_id, status, has_open_incident
          FROM public.rides
         WHERE id = ${rideId}
           FOR UPDATE
      `;
      const lockedRide = lockedRides[0];
      if (!lockedRide) {
        throw new ActionResponseAbort(404, {
          success: false,
          error: "Ride not found",
        });
      }
      if (lockedRide.driver_id !== session.userId) {
        throw new ActionResponseAbort(403, {
          success: false,
          error: "Forbidden - not your ride",
        });
      }

      const currentDecision = getRideActionStatusDecision(
        action,
        lockedRide.status,
        lockedRide.has_open_incident === true,
        boardingIntent,
      );
      if (currentDecision.kind === "idempotent") {
        const currentRideDto = await findRideDto(rideId, tx);
        throw new ActionResponseAbort(200, {
          success: true,
          message:
            action === "start_ride"
              ? "Ride already started"
              : "Ride already completed",
          action: action === "start_ride" ? "ride_started" : "ride_completed",
          data: stripDriverRidePrices(currentRideDto),
        });
      }
      if (
        currentDecision.kind === "incident_open" ||
        (lockedRide.has_open_incident === true &&
          shouldBlockRideActionForOpenIncident(action, true, boardingIntent))
      ) {
        throw new ActionResponseAbort(409, {
          success: false,
          errorCode: "INCIDENT_OPEN",
          error: "Ride actions are paused while the incident is being reviewed.",
        });
      }
      if (
        currentDecision.kind !== "allowed" ||
        lockedRide.status !== statusDecision.expectedStatus
      ) {
        throw new ActionResponseAbort(409, {
          success: false,
          errorCode: "RIDE_ACTION_STATUS_CONFLICT",
          error: `Ride changed while processing action ${action}; current status is ${lockedRide.status}.`,
        });
      }

      const freshRideRow = await findRideRow(rideId, tx);
      if (!freshRideRow) {
        throw new ActionResponseAbort(404, {
          success: false,
          error: "Ride not found",
        });
      }
      const freshRideDto = mapRideToDto(freshRideRow);
      const actionPassengers = buildWorkingRidePassengers(freshRideDto);
      const tripIds = actionPassengers
        .map((passenger) => String(passenger.tripId ?? ""))
        .filter(Boolean);

      let result: Record<string, unknown> = { success: false };
      let stationSeatAssignments: Record<string, number[]> = {};
      const postCommitCallbacks: Array<() => Promise<void>> = [];

      switch (action) {
        case "start_ride": {
          if (!startLocation) {
            throw new ActionResponseAbort(400, {
              success: false,
              errorCode: "DRIVER_LOCATION_REQUIRED",
              error:
                "A current driver location is required to start the ride.",
            });
          }

          await tx.ride.update({
            where: { id: rideId },
            data: {
              status: "active",
              driverOrigin: startLocation as unknown as Prisma.InputJsonValue,
            },
          });
          await appendRideLog(tx, rideId, {
            action: "ride_started",
            metadata: { currentLocation: startLocation },
          });

          for (const passenger of actionPassengers) {
            if (
              !["cancelled", "no_show", "dropped_off", "completed"].includes(
                getPassengerStatus(passenger),
              )
            ) {
              passenger.status = "waiting";
            }
            passenger.seatNumbers = [];
          }
          await persistRidePassengers(
            tx,
            rideId,
            freshRideRow.passengers,
            actionPassengers,
          );

          const tripsToNotify = await tx.trip.findMany({
            where: {
              rideId,
              status: { in: ["matched", "confirmed", "pickup_in_progress"] },
            },
            select: { id: true, userId: true },
          });
          await tx.trip.updateMany({
            where: {
              rideId,
              status: { in: ["matched", "confirmed"] },
            },
            data: { status: "pickup_in_progress" },
          });

          postCommitCallbacks.push(async () => {
            await Promise.all(
              tripsToNotify.map((trip) =>
                createNotification({
                  userId: String(trip.userId),
                  type: "driver_en_route",
                  title: "Driver en route to pickup",
                  body: "Your ride has started. Follow the driver's live location as they head to your pickup.",
                  titleAr: "السائق في الطريق إلى نقطة الالتقاط",
                  bodyAr:
                    "بدأت رحلتك. يمكنك متابعة موقع السائق المباشر في طريقه إليك.",
                  data: {
                    tripId: String(trip.id),
                    rideId: String(rideId),
                    linkUrl: `/my-trips/${trip.id}`,
                  },
                }),
              ),
            );
            await rideActions.logRideStarted(
              rideId,
              tripIds,
              driverId,
              safeMetadata,
            );
          });

          result = {
            success: true,
            message: "Ride started",
            action: "ride_started",
          };
          break;
        }

        case "confirm_no_show_arrival": {
          const rawTripId = String(tripId ?? "");
          const parsedTripId = isValidEntityId(rawTripId) ? rawTripId : null;
          const parsedStationIndex = Number(stationIndex);
          if (
            !parsedTripId ||
            !Number.isInteger(parsedStationIndex) ||
            parsedStationIndex < 1
          ) {
            throw new ActionResponseAbort(400, {
              success: false,
              errorCode: "INVALID_ARRIVAL",
              error: "A valid passenger and pickup stop are required.",
            });
          }

          const passenger = actionPassengers.find(
            (candidate) => String(candidate.tripId ?? "") === parsedTripId,
          );
          if (
            !passenger ||
            passenger.status !== "waiting" ||
            !stationMatchesPassenger(
              passenger,
              parsedStationIndex,
              stationName,
              "pickup",
            )
          ) {
            throw new ActionResponseAbort(409, {
              success: false,
              errorCode: "PASSENGER_NOT_WAITING",
              error: "The passenger is not waiting at this pickup stop.",
            });
          }

          if (
            freshRideDto.rideType === "shared" &&
            !freshRideRow.passengers.some((row) => row.tripId === parsedTripId)
          ) {
            await persistRidePassengers(
              tx,
              rideId,
              freshRideRow.passengers,
              actionPassengers,
            );
          }

          const arrivedAt = new Date();
          const arrivalUpdate = await tx.ridePassenger.updateMany({
            where: {
              rideId,
              tripId: parsedTripId,
              status: "waiting",
              arrivedAt: null,
            },
            data: { arrivedAt },
          });

          let recordedArrival: Date | string | null | undefined;
          if (arrivalUpdate.count > 0) {
            await appendRideLog(tx, rideId, {
              action: "no_show_wait_started",
              tripId: parsedTripId,
              userId: passenger.userId ? String(passenger.userId) : null,
              stationIndex: parsedStationIndex,
              previousStatus: "waiting",
              newStatus: "waiting",
            });
            recordedArrival = arrivedAt;
          } else {
            const latestPassenger = await tx.ridePassenger.findUnique({
              where: {
                rideId_tripId: { rideId, tripId: parsedTripId },
              },
              select: { status: true, arrivedAt: true },
            });
            if (
              latestPassenger?.status === "waiting" &&
              latestPassenger.arrivedAt
            ) {
              recordedArrival = latestPassenger.arrivedAt;
            }
          }
          if (!recordedArrival) {
            throw new ActionResponseAbort(409, {
              success: false,
              errorCode: "PASSENGER_NOT_WAITING",
              error:
                "The passenger is no longer waiting at this pickup stop.",
            });
          }
          const decision = canMarkNoShow({
            arrivedAt: recordedArrival,
            now: new Date(),
            minWaitMinutes: NO_SHOW_MIN_WAIT_MINUTES,
          });
          result = {
            success: true,
            action: "no_show_wait_started",
            arrivedAt:
              recordedArrival instanceof Date
                ? recordedArrival.toISOString()
                : recordedArrival,
            remainingSeconds: decision.remainingSeconds,
          };
          break;
        }

        case "station_arrived": {
          if (
            stationIndex === undefined ||
            stationIndex === null ||
            numericStationIndex === null ||
            !stationName
          ) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing stationIndex or stationName",
            });
          }

          const resolvedStationIndex = numericStationIndex;
          const currentPassengers = actionPassengers;
          const routeLength = Array.isArray(freshRideDto.route)
            ? freshRideDto.route.length
            : 0;
          // Ride terminus: anyone still on board must alight here, even if their
          // recorded dropoffOrder doesn't match due to bad import data.
          // stationIndex from the client is 1-based (route index + 1).
          const isLastStation =
            routeLength > 0 && resolvedStationIndex === routeLength;
          const confirmations = Array.isArray(metadata?.confirmations)
            ? metadata.confirmations.filter(
                (entry: { tripId?: unknown; status?: string }) =>
                  Boolean(entry?.tripId) &&
                  (entry.status === "arrived" ||
                    entry.status === "no_show" ||
                    entry.status === "alighted"),
              )
            : [];
          const confirmationMap = new Map<string, string>();
          for (const entry of confirmations) {
            const entryTripId = entry.tripId?.toString?.() ?? "";
            if (entryTripId) {
              confirmationMap.set(entryTripId, entry.status);
            }
          }

          const alightingPassengers = currentPassengers.filter(
            (passenger) =>
              ["on_board", "picked_up"].includes(
                getPassengerStatus(passenger),
              ) &&
              (stationMatchesPassenger(
                passenger,
                resolvedStationIndex,
                stationName,
                "dropoff",
              ) ||
                isLastStation),
          );
          if (
            alightingPassengers.some(
              (passenger) =>
                confirmationMap.get(String(passenger.tripId)) !== "alighted",
            )
          ) {
            throw new ActionResponseAbort(400, {
              success: false,
              errorCode: "ALIGHTING_CONFIRMATION_REQUIRED",
              error:
                "Confirm each passenger has alighted before confirming this stop.",
            });
          }

          for (const [confirmedTripId, confirmationStatus] of confirmationMap) {
            if (confirmationStatus !== "no_show") continue;
            const passenger = currentPassengers.find(
              (candidate) =>
                candidate.tripId?.toString?.() === confirmedTripId,
            );
            if (
              passenger &&
              passenger.status === "waiting" &&
              stationMatchesPassenger(
                passenger,
                resolvedStationIndex,
                stationName,
                "pickup",
              )
            ) {
              const decision = canMarkNoShow({
                arrivedAt: passenger.arrivedAt,
                now: new Date(),
                minWaitMinutes: NO_SHOW_MIN_WAIT_MINUTES,
              });
              if (!decision.allowed) {
                throw new ActionResponseAbort(
                  409,
                  noShowTooEarlyPayload(passenger.arrivedAt, confirmedTripId),
                );
              }
            }
          }

          const arrivingTripIds = currentPassengers
            .filter(
              (passenger) =>
                passenger.status === "waiting" &&
                confirmationMap.get(String(passenger.tripId)) === "arrived" &&
                stationMatchesPassenger(
                  passenger,
                  resolvedStationIndex,
                  stationName,
                  "pickup",
                ),
            )
            .map((passenger) => String(passenger.tripId));
          const releasingTripIds = currentPassengers
            .filter(
              (passenger) =>
                ["boarding", "on_board", "picked_up"].includes(
                  getPassengerStatus(passenger),
                ) &&
                ((getPassengerStatus(passenger) === "boarding" ||
                  getPassengerStatus(passenger) === "picked_up") &&
                stationMatchesPassenger(
                  passenger,
                  resolvedStationIndex,
                  stationName,
                  "pickup",
                )
                  ? false
                  : stationMatchesPassenger(
                      passenger,
                      resolvedStationIndex,
                      stationName,
                      "dropoff",
                    ) || isLastStation) &&
                confirmationMap.get(String(passenger.tripId)) === "alighted",
            )
            .map((passenger) => String(passenger.tripId));
          const seatPlan = planBoardingSeatAssignments({
            capacity: getSeatCapacity(freshRideDto as unknown as Parameters<typeof getSeatCapacity>[0]),
            passengers: currentPassengers.map((passenger) => ({
              tripId: String(passenger.tripId),
              status: getPassengerStatus(passenger),
              seatNumbers: passenger.seatNumbers,
              numberOfPassengers: passenger.numberOfPassengers ?? 1,
            })),
            boardingTripIds: arrivingTripIds,
            releasingTripIds,
          });
          if (!seatPlan.ok) {
            throw new ActionResponseAbort(409, {
              success: false,
              errorCode: "SEATS_UNAVAILABLE",
              error: "Not enough seats are available for this group.",
            });
          }
          stationSeatAssignments = seatPlan.assignments;

          let updatedPassengers = false;
          const tripsToActivate = new Set<string>();
          const tripsToComplete = new Set<string>();
          const pendingRideLogs: PendingRideLogEntry[] = [];

          // 1. Convert all existing green seats to blue on arrival.
          for (const passenger of currentPassengers) {
            const isPickup = stationMatchesPassenger(
              passenger,
              resolvedStationIndex,
              stationName,
              "pickup",
            );
            const isDropoff = stationMatchesPassenger(
              passenger,
              resolvedStationIndex,
              stationName,
              "dropoff",
            );

            if (
              (passenger.status === "boarding" ||
                passenger.status === "picked_up") &&
              !isPickup
            ) {
              passenger.status = "on_board";
              updatedPassengers = true;
            }

            // 2. Convert every existing red seat to grey before processing this station.
            if (
              passenger.status === "dropped_off" &&
              !isDropoff &&
              (passenger.seatNumbers?.length ?? 0) > 0
            ) {
              passenger.seatNumbers = [];
              updatedPassengers = true;
            }
          }

          // 3. Process boarding passengers for the current station.
          for (const passenger of currentPassengers) {
            const passengerTripId = passenger.tripId?.toString?.() ?? "";
            const confirmationStatus = confirmationMap.get(passengerTripId);
            const isPickup = stationMatchesPassenger(
              passenger,
              resolvedStationIndex,
              stationName,
              "pickup",
            );

            if (!isPickup || passenger.status !== "waiting") {
              continue;
            }

            if (confirmationStatus === "no_show") {
              passenger.status = "no_show";
              passenger.seatNumbers = [];
              passenger.noShowAt = new Date();
              updatedPassengers = true;
              pendingRideLogs.push({
                action: "no_show",
                tripId: passengerTripId || null,
                userId: passenger.userId ? String(passenger.userId) : null,
                stationIndex: resolvedStationIndex,
                previousStatus: "waiting",
                newStatus: "no_show",
              });
            } else if (confirmationStatus === "arrived") {
              passenger.status = "picked_up";
              const seats = stationSeatAssignments[passengerTripId];
              if (
                !seats ||
                seats.length !== (passenger.numberOfPassengers ?? 1)
              ) {
                throw new ActionResponseAbort(409, {
                  success: false,
                  errorCode: "SEATS_UNAVAILABLE",
                  error: "Not enough seats are available for this group.",
                });
              }
              passenger.seatNumbers = seats;
              updatedPassengers = true;
              tripsToActivate.add(passengerTripId);
              pendingRideLogs.push({
                action: "picked_up",
                tripId: passengerTripId || null,
                userId: passenger.userId ? String(passenger.userId) : null,
                stationIndex: resolvedStationIndex,
                stationName,
                previousStatus: "waiting",
                newStatus: "picked_up",
                metadata: { seats },
              });
            }
          }

          // 4. Process passengers getting off at the current station.
          for (const passenger of currentPassengers) {
            const isDropoff = stationMatchesPassenger(
              passenger,
              resolvedStationIndex,
              stationName,
              "dropoff",
            );

            if (
              (isDropoff || isLastStation) &&
              confirmationMap.get(String(passenger.tripId)) === "alighted" &&
              (passenger.status === "on_board" ||
                passenger.status === "picked_up")
            ) {
              const previousStatus = passenger.status;
              passenger.status = "dropped_off";
              updatedPassengers = true;
              pendingRideLogs.push({
                action: "dropped_off",
                tripId: passenger.tripId ? String(passenger.tripId) : null,
                userId: passenger.userId ? String(passenger.userId) : null,
                stationIndex: resolvedStationIndex,
                stationName,
                previousStatus,
                newStatus: "dropped_off",
              });
              tripsToComplete.add(String(passenger.tripId));
            }
          }

          // 4b. Duplicate trip records for the same rider alight alongside the matched one.
          const droppedOffUserIds = new Set(
            currentPassengers
              .filter(
                (passenger: RidePassengerLike) =>
                  passenger.status === "dropped_off",
              )
              .map((passenger: RidePassengerLike) =>
                passenger.userId?.toString?.(),
              )
              .filter((id: string | undefined): id is string => Boolean(id)),
          );
          for (const passenger of currentPassengers) {
            const userId = passenger.userId?.toString?.();
            if (
              userId &&
              droppedOffUserIds.has(userId) &&
              confirmationMap.get(String(passenger.tripId)) === "alighted" &&
              ["on_board", "picked_up", "boarding"].includes(
                passenger.status ?? "",
              )
            ) {
              const previousStatus = passenger.status ?? undefined;
              passenger.status = "dropped_off";
              updatedPassengers = true;
              pendingRideLogs.push({
                action: "dropped_off_linked",
                tripId: passenger.tripId ? String(passenger.tripId) : null,
                userId,
                stationIndex: resolvedStationIndex,
                stationName,
                previousStatus: previousStatus ?? null,
                newStatus: "dropped_off",
              });
              tripsToComplete.add(String(passenger.tripId));
            }
          }

          const finalLocation = parseDriverLocation(
            safeMetadata?.currentLocation,
          );
          const rideCompleted = areRidePassengersTerminal(currentPassengers);
          const completedAt = rideCompleted ? new Date() : null;
          if (rideCompleted) {
            pendingRideLogs.push({
              action: "ride_completed",
              stationIndex: resolvedStationIndex,
              stationName,
              metadata: {
                completionTrigger: "final_required_stop",
                ...(finalLocation ? { currentLocation: finalLocation } : {}),
              },
            });
            updatedPassengers = true;
          }

          if (updatedPassengers || freshRideDto.rideType === "shared") {
            await persistRidePassengers(
              tx,
              rideId,
              freshRideRow.passengers,
              currentPassengers,
            );
          }

          for (const logEntry of pendingRideLogs) {
            await appendRideLog(tx, rideId, logEntry);
          }

          if (rideCompleted) {
            await tx.ride.update({
              where: { id: rideId },
              data: {
                status: "completed",
                completedAt,
                ...(finalLocation
                  ? {
                      driverDestination:
                        finalLocation as unknown as Prisma.InputJsonValue,
                    }
                  : {}),
              },
            });
          }

          const activatedTrips: Array<{ id: string; userId: string }> = [];
          for (const activeTripId of tripsToActivate) {
            if (!isValidEntityId(activeTripId)) continue;
            const candidate = await tx.trip.findFirst({
              where: {
                id: activeTripId,
                rideId,
                status: { in: ["pickup_in_progress", "confirmed"] },
              },
              select: { id: true, userId: true },
            });
            if (!candidate) continue;
            const updated = await tx.trip.updateMany({
              where: {
                id: activeTripId,
                rideId,
                status: { in: ["pickup_in_progress", "confirmed"] },
              },
              data: { status: "active" },
            });
            if (updated.count === 1) {
              activatedTrips.push(candidate);
            }
          }

          const completedTripsForReferral: Array<{
            id: string;
            userId: string;
          }> = [];
          for (const completedTripId of tripsToComplete) {
            if (!isValidEntityId(completedTripId)) continue;
            const existingTrip = await tx.trip.findUnique({
              where: { id: completedTripId },
              select: { id: true, userId: true },
            });
            if (!existingTrip) continue;
            await tx.trip.update({
              where: { id: completedTripId },
              data: { status: "completed" },
            });
            completedTripsForReferral.push(existingTrip);
          }

          const markedNoShowTripIds: string[] = [];
          let remainingStations: Array<{
            stationIndex: number;
            stationName: string;
          }> = [];

          if (rideCompleted) {
            const rawLinkedTrips = await tx.trip.findMany({
              where: { rideId },
              select: { id: true, userId: true, status: true },
            });
            const linkedTrips = rawLinkedTrips.map((trip) => ({
              ...trip,
              _id: trip.id,
            }));
            const noShowTripIds = getNoShowTripIds(
              currentPassengers,
              linkedTrips,
            );
            for (const linkedTrip of linkedTrips) {
              if (!noShowTripIds.includes(String(linkedTrip.id))) continue;
              const updated = await tx.trip.updateMany({
                where: {
                  id: linkedTrip.id,
                  rideId,
                  status: {
                    in: ["matched", "confirmed", "pickup_in_progress"],
                  },
                },
                data: { status: "no_show", noShowAt: new Date() },
              });
              if (updated.count !== 1) continue;
              markedNoShowTripIds.push(linkedTrip.id);
              await tx.auditLog.create({
                data: {
                  id: newEntityId(),
                  tripId: linkedTrip.id,
                  rideId,
                  userId: linkedTrip.userId,
                  driverId,
                  status: "no_show",
                  previousStatus: linkedTrip.status,
                  action: "trip_no_show_marked",
                  description: "Trip marked as no-show at ride completion.",
                  actorType: "driver",
                  actorId: driverId,
                },
              });
            }
            remainingStations = [];
          } else {
            remainingStations = getRemainingStations({
              ...freshRideDto,
              passengers: currentPassengers,
            });
          }

          const completedTripIdList = [...tripsToComplete];
          postCommitCallbacks.push(async () => {
            await rideActions.logStationArrived(
              rideId,
              tripIds,
              driverId,
              resolvedStationIndex,
              stationName,
              safeMetadata,
            );
            await Promise.all(
              activatedTrips.map((trip) =>
                createNotification({
                  userId: String(trip.userId),
                  type: "trip_active",
                  title: "Your ride is now active",
                  body: "The driver has picked you up. You can continue tracking the ride.",
                  titleAr: "بدأت رحلتك الآن",
                  bodyAr: "أكد السائق صعودك. يمكنك متابعة الرحلة مباشرة.",
                  data: {
                    tripId: String(trip.id),
                    rideId: String(rideId),
                    linkUrl: `/my-trips/${trip.id}`,
                  },
                }),
              ),
            );
            await Promise.all(
              completedTripIdList.map((completedTripId) =>
                notifyAdminsOfCompletedPaidTrip(completedTripId),
              ),
            );
            for (const completedTrip of completedTripsForReferral) {
              await creditReferralBonusIfEligible(
                String(completedTrip.userId),
                completedTrip.id,
              );
            }
            if (rideCompleted) {
              if (completedTripIdList.length > 0) {
                await rideActions.logRideCompleted(
                  rideId,
                  completedTripIdList,
                  driverId,
                  safeMetadata,
                );
              }
              await notifyPassengersOfNoShowTrips(markedNoShowTripIds);
            }
          });

          result = {
            success: true,
            message: rideCompleted
              ? "Final stop confirmed; ride completed"
              : `Arrived and confirmed passenger rides at ${stationName}`,
            action: rideCompleted ? "ride_completed" : "station_arrived",
            rideCompleted,
            ...(rideCompleted && finalLocation
              ? { driverDestination: finalLocation }
              : {}),
            seatAssignments: stationSeatAssignments,
            nextAction: rideCompleted ? "completed" : "boarding_alighting",
            remainingStations,
          };
          break;
        }

        case "boarding_alighting": {
          if (!tripId) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing tripId",
            });
          }

          const resolvedBoarding = parseOptionalInt(boardingCount);
          const resolvedAlighting = parseOptionalInt(alightingCount);
          if (
            boardingCount === undefined ||
            boardingCount === null ||
            resolvedBoarding === null ||
            alightingCount === undefined ||
            alightingCount === null ||
            resolvedAlighting === null ||
            stationIndex === undefined ||
            stationIndex === null ||
            numericStationIndex === null ||
            !stationName
          ) {
            throw new ActionResponseAbort(400, {
              success: false,
              error:
                "Missing boardingCount, alightingCount, stationIndex, or stationName",
            });
          }

          const resolvedIdx = numericStationIndex;
          postCommitCallbacks.push(async () => {
            await rideActions.logBoardingAlighting(
              rideId,
              String(tripId),
              driverId,
              resolvedIdx,
              stationName,
              resolvedBoarding,
              resolvedAlighting,
              safeMetadata,
            );
          });

          result = {
            success: true,
            message: `${boardingCount} boarded, ${alightingCount} alighted`,
            action: "boarding_alighting_logged",
          };
          break;
        }

        case "pickup_arrived": {
          if (!tripId) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing tripId",
            });
          }

          if (!stationName) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing stationName (pickup address)",
            });
          }

          postCommitCallbacks.push(async () => {
            await rideActions.logPickupArrived(
              rideId,
              String(tripId),
              driverId,
              stationName,
              safeMetadata,
            );
          });

          result = {
            success: true,
            message: "Pickup location arrival logged",
            action: "pickup_arrived",
          };
          break;
        }

        case "passenger_picked_up": {
          if (!tripId) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing tripId",
            });
          }

          const passengerCount = parseOptionalInt(boardingCount) || 1;

          postCommitCallbacks.push(async () => {
            await rideActions.logPassengerPickedUp(
              rideId,
              String(tripId),
              driverId,
              passengerCount,
              safeMetadata,
            );
          });

          result = {
            success: true,
            message: `${passengerCount} passenger(s) picked up`,
            action: "passenger_picked_up",
          };
          break;
        }

        case "no_show": {
          if (!tripId) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing tripId",
            });
          }

          const passenger = actionPassengers.find(
            (p: RidePassengerLike) =>
              p.tripId?.toString?.() === tripId.toString(),
          );
          if (!passenger || passenger.status !== "waiting") {
            throw new ActionResponseAbort(409, {
              success: false,
              errorCode: "PASSENGER_NOT_WAITING",
              error: "The passenger is not waiting at pickup.",
            });
          }
          const waitDecision = canMarkNoShow({
            arrivedAt: passenger.arrivedAt,
            now: new Date(),
            minWaitMinutes: NO_SHOW_MIN_WAIT_MINUTES,
          });
          if (!waitDecision.allowed) {
            throw new ActionResponseAbort(
              409,
              noShowTooEarlyPayload(passenger.arrivedAt, String(tripId)),
            );
          }

          const previousStatus = String(passenger.status);
          passenger.status = "no_show";
          passenger.seatNumbers = [];
          passenger.noShowAt = new Date();
          await persistRidePassengers(
            tx,
            rideId,
            freshRideRow.passengers,
            actionPassengers,
          );
          await appendRideLog(tx, rideId, {
            action: "no_show",
            tripId: passenger.tripId ? String(passenger.tripId) : null,
            userId: passenger.userId ? String(passenger.userId) : null,
            previousStatus,
            newStatus: "no_show",
          });

          result = {
            success: true,
            message: "No-show logged",
            action: "no_show_logged",
          };
          break;
        }

        case "stop_point_arrived": {
          if (!tripId) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing tripId",
            });
          }

          if (
            stationIndex === undefined ||
            stationIndex === null ||
            numericStationIndex === null ||
            !stationName
          ) {
            throw new ActionResponseAbort(400, {
              success: false,
              error: "Missing stationIndex or stationName",
            });
          }

          const resolvedIdx = numericStationIndex;
          postCommitCallbacks.push(async () => {
            await rideActions.logStopPointArrived(
              rideId,
              String(tripId),
              driverId,
              resolvedIdx,
              stationName,
              safeMetadata,
            );
          });

          result = {
            success: true,
            message: `Arrived at stop point: ${stationName}`,
            action: "stop_point_arrived",
          };
          break;
        }

        case "end_ride": {
          await tx.ride.update({
            where: { id: rideId },
            data: {
              status: "completed",
              completedAt: new Date(),
              ...(endLocation
                ? {
                    driverDestination:
                      endLocation as unknown as Prisma.InputJsonValue,
                  }
                : {}),
            },
          });
          await appendRideLog(tx, rideId, {
            action: "ride_completed",
            metadata: { currentLocation: endLocation },
          });

          const rawLinkedTrips = await tx.trip.findMany({
            where: { rideId },
            select: { id: true, userId: true, status: true },
          });
          const linkedTrips = rawLinkedTrips.map((trip) => ({
            ...trip,
            _id: trip.id,
          }));

          const noShowTripIds = new Set(
            getNoShowTripIds(actionPassengers, linkedTrips),
          );
          const markedNoShowTripIds: string[] = [];
          for (const trip of linkedTrips) {
            if (!noShowTripIds.has(String(trip.id))) continue;
            const passenger = actionPassengers.find(
              (entry) => String(entry.tripId) === String(trip.id),
            );
            const embeddedNoShowAt = passenger?.noShowAt;
            const noShowAt =
              embeddedNoShowAt instanceof Date
                ? embeddedNoShowAt
                : typeof embeddedNoShowAt === "string" &&
                    Number.isFinite(Date.parse(embeddedNoShowAt))
                  ? new Date(embeddedNoShowAt)
                  : new Date();
            const updated = await tx.trip.updateMany({
              where: {
                id: trip.id,
                rideId,
                status: {
                  in: ["matched", "confirmed", "pickup_in_progress"],
                },
              },
              data: { status: "no_show", noShowAt },
            });
            if (updated.count === 1) {
              markedNoShowTripIds.push(String(trip.id));
              await tx.auditLog.create({
                data: {
                  id: newEntityId(),
                  tripId: trip.id,
                  rideId,
                  userId: trip.userId,
                  driverId,
                  status: "no_show",
                  previousStatus: trip.status,
                  action: "trip_no_show_marked",
                  description: "Trip marked as no-show at ride end.",
                  actorType: "driver",
                  actorId: driverId,
                },
              });
            }
          }

          const completableTripIds = new Set(
            getCompletableTripIds(actionPassengers, linkedTrips),
          );
          const completedTrips: Array<{ id: string; userId: string }> = [];
          for (const trip of linkedTrips) {
            if (!completableTripIds.has(String(trip.id))) continue;
            const updated = await tx.trip.updateMany({
              where: { id: trip.id, rideId, status: "active" },
              data: { status: "completed" },
            });
            if (updated.count === 1) {
              completedTrips.push({ id: trip.id, userId: trip.userId });
            }
          }

          const completedTripIds = completedTrips.map((trip) => trip.id);
          postCommitCallbacks.push(async () => {
            if (completedTripIds.length > 0) {
              await rideActions.logRideCompleted(
                rideId,
                completedTripIds,
                driverId,
                safeMetadata,
              );
            }
            await Promise.all(
              completedTripIds.map((completedTripId) =>
                notifyAdminsOfCompletedPaidTrip(String(completedTripId)),
              ),
            );
            await Promise.all(
              completedTrips.map((completedTrip) =>
                creditReferralBonusIfEligible(
                  String(completedTrip.userId),
                  String(completedTrip.id),
                ),
              ),
            );
            await notifyPassengersOfNoShowTrips(markedNoShowTripIds);
          });

          result = {
            success: true,
            message: "Ride completed",
            action: "ride_completed",
          };
          break;
        }

        default:
          throw new ActionResponseAbort(400, {
            success: false,
            error: `Unknown action: ${action}`,
          });
      }

      return { result, postCommitCallbacks };
    });

    for (const callback of txOutcome.postCommitCallbacks) {
      await callback();
    }

    return NextResponse.json(sanitizePickupPinFields(txOutcome.result), {
      status: 200,
    });
  } catch (error) {
    if (error instanceof ActionResponseAbort) {
      return NextResponse.json(
        error.status === 200
          ? sanitizePickupPinFields(error.payload)
          : error.payload,
        { status: error.status },
      );
    }
    if (error instanceof PickupPinConfigError) {
      console.error("[POST /api/actions/ride/:rideId]", error.code);
      return NextResponse.json(
        {
          success: false,
          errorCode: error.code,
          error: "Pickup PIN configuration is unavailable.",
        },
        { status: 500 },
      );
    }
    let validationPaths: string[] | undefined;
    if (
      error instanceof Error &&
      error.name === "ValidationError" &&
      "errors" in error &&
      typeof error.errors === "object" &&
      error.errors !== null
    ) {
      validationPaths = Object.keys(error.errors);
    }
    console.error("[POST /api/actions/ride/:rideId]", {
      action: actionForLogging,
      errorName: error instanceof Error ? error.name : "UnknownError",
      ...(validationPaths ? { validationPaths } : {}),
    });
    return NextResponse.json(
      {
        success: false,
        error: "Failed to process action.",
      },
      { status: 500 },
    );
  }
}
