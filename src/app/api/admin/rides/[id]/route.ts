import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { toMinor } from "@/lib/db/money";
import {
  appendRideLog,
  findRideRow,
  mapAvailabilityToDto,
  mapRideToDto,
  rideInclude,
} from "@/lib/repositories/ride.repo";
import { deleteRideAndRestoreTrips } from "@/lib/services/rideService";
import { normalizeSharedRidePassengers } from "@/lib/services/sharedRideManifest";

function toEntityIdString(value: unknown) {
  const id = String(value ?? "");
  return isValidEntityId(id) ? id : null;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }

  const rideRow = await prisma.ride.findUnique({
    where: { id },
    include: {
      ...rideInclude,
      driver: {
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          userNumber: true,
        },
      },
      availability: true,
    },
  });

  if (!rideRow) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }

  const rideDto = mapRideToDto(rideRow);
  const availabilityDto = rideRow.availability
    ? mapAvailabilityToDto(rideRow.availability)
    : null;
  const ride = {
    ...rideDto,
    driverId: rideRow.driver
      ? {
          _id: rideRow.driver.id,
          id: rideRow.driver.id,
          name: rideRow.driver.name,
          phone: rideRow.driver.phone,
          email: rideRow.driver.email,
          userNumber: rideRow.driver.userNumber,
        }
      : null,
    availabilityId: availabilityDto,
  };

  // Derives station-relative order (not raw import order) and preserves live status.
  const manifestPassengers = normalizeSharedRidePassengers(
    ride as unknown as Record<string, unknown>,
  );
  if (manifestPassengers.length === 0) {
    const routePassengersByTripId = new Map<string, Record<string, unknown>>();
    for (const stop of rideDto.route ?? []) {
      const boardingList = Array.isArray(stop.boarding) ? stop.boarding : [];
      const alightingList = Array.isArray(stop.alighting) ? stop.alighting : [];
      for (const passenger of [...boardingList, ...alightingList]) {
        if (
          passenger &&
          typeof passenger === "object" &&
          (passenger as { tripId?: unknown }).tripId
        ) {
          routePassengersByTripId.set(
            String((passenger as { tripId?: unknown }).tripId),
            passenger as Record<string, unknown>,
          );
        }
      }
    }
    manifestPassengers.push(...routePassengersByTripId.values());
  }

  const passengerByTripId = new Map<
    string,
    {
      userId: string;
      tripId?: string;
      tripNumber?: number;
      pickupOrder?: number;
      dropoffOrder?: number;
      numberOfPassengers: number;
      status: string;
    }
  >();
  for (const passenger of manifestPassengers) {
    const userId = toEntityIdString(passenger.userId);
    if (!userId) continue;
    const tripId = toEntityIdString(passenger.tripId) ?? undefined;
    passengerByTripId.set(tripId ?? userId, {
      userId,
      tripId,
      tripNumber:
        typeof passenger.tripNumber === "number"
          ? passenger.tripNumber
          : undefined,
      pickupOrder:
        typeof passenger.pickupOrder === "number"
          ? passenger.pickupOrder
          : undefined,
      dropoffOrder:
        typeof passenger.dropoffOrder === "number"
          ? passenger.dropoffOrder
          : undefined,
      numberOfPassengers: Number(passenger.numberOfPassengers ?? 1),
      status:
        typeof passenger.status === "string" ? passenger.status : "waiting",
    });
  }

  const passengerIds = [
    ...new Set(
      [...passengerByTripId.values()].map((passenger) => passenger.userId),
    ),
  ];
  const userRows = passengerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: passengerIds } },
        select: {
          id: true,
          userNumber: true,
          name: true,
          phone: true,
          profilePic: true,
        },
      })
    : [];
  const tripIds = [
    ...new Set(
      [...passengerByTripId.values()]
        .filter((passenger) => passenger.tripNumber == null)
        .map((passenger) => passenger.tripId)
        .filter((tripId): tripId is string => Boolean(tripId)),
    ),
  ];
  const trips = tripIds.length
    ? await prisma.trip.findMany({
        where: { id: { in: tripIds } },
        select: { id: true, tripNumber: true },
      })
    : [];
  const tripNumbersById = new Map(
    trips.map((trip) => [trip.id, trip.tripNumber]),
  );
  const usersById = new Map(
    userRows.map((user) => [
      user.id,
      {
        _id: user.id,
        id: user.id,
        userNumber: user.userNumber,
        name: user.name,
        phone: user.phone,
        profilePic: user.profilePic,
      },
    ]),
  );
  const passengerDetails = [...passengerByTripId.values()]
    .map((passenger) => ({
      ...passenger,
      tripNumber:
        passenger.tripNumber ?? tripNumbersById.get(passenger.tripId ?? ""),
      user: usersById.get(passenger.userId) ?? null,
    }))
    .sort(
      (first, second) =>
        (first.pickupOrder ?? Number.MAX_SAFE_INTEGER) -
        (second.pickupOrder ?? Number.MAX_SAFE_INTEGER),
    );

  return NextResponse.json(
    {
      ride: {
        ...ride,
        availability: availabilityDto,
        passengerDetails,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * PATCH /api/admin/rides/:id
 * Body: { tripId: string, status: "no_show" | "waiting" }
 * Lets an admin mark a shared-ride passenger as a no-show (or restore them),
 * recomputing the shared manifest first so the update lands on the right record.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;

  const body = (await req.json().catch(() => null)) as {
    tripId?: string;
    status?: string;
  } | null;
  const tripId = body?.tripId;
  const nextStatus = body?.status;

  if (!tripId || !["no_show", "waiting"].includes(nextStatus ?? "")) {
    return NextResponse.json(
      {
        error:
          "tripId and a valid status ('no_show' or 'waiting') are required",
      },
      { status: 400 },
    );
  }

  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }

  const outcome = await withTx(async (tx) => {
    const rideRow = await findRideRow(id, tx);
    if (!rideRow) {
      return { kind: "ride_not_found" as const };
    }

    const rideDto = mapRideToDto(rideRow);
    const normalizedPassengers =
      rideDto.rideType === "shared"
        ? normalizeSharedRidePassengers(
            rideDto as unknown as Record<string, unknown>,
          )
        : (rideDto.passengers as unknown as Record<string, unknown>[]);

    const target = normalizedPassengers.find(
      (p) => String(p.tripId) === String(tripId),
    );
    if (!target) {
      return { kind: "passenger_not_found" as const };
    }

    const existingTripIds = new Set(rideRow.passengers.map((p) => p.tripId));

    if (rideDto.rideType === "shared") {
      for (const norm of normalizedPassengers) {
        const normTripId = String(norm.tripId ?? "");
        if (!normTripId || normTripId === String(tripId)) continue;
        if (!existingTripIds.has(normTripId)) continue;
        const orderPatch: Prisma.RidePassengerUpdateInput = {};
        if (typeof norm.pickupOrder === "number") {
          orderPatch.pickupOrder = norm.pickupOrder;
        }
        if (typeof norm.dropoffOrder === "number") {
          orderPatch.dropoffOrder = norm.dropoffOrder;
        }
        if (Object.keys(orderPatch).length > 0) {
          await tx.ridePassenger.update({
            where: { rideId_tripId: { rideId: id, tripId: normTripId } },
            data: orderPatch,
          });
        }
      }
    }

    const targetTripId = String(target.tripId);
    const previousStatus =
      typeof target.status === "string" ? target.status : "waiting";

    if (existingTripIds.has(targetTripId)) {
      await tx.ridePassenger.update({
        where: { rideId_tripId: { rideId: id, tripId: targetTripId } },
        data: {
          status: nextStatus!,
          ...(nextStatus === "no_show" ? { seatNumbers: [] } : {}),
          ...(typeof target.pickupOrder === "number"
            ? { pickupOrder: target.pickupOrder }
            : {}),
          ...(typeof target.dropoffOrder === "number"
            ? { dropoffOrder: target.dropoffOrder }
            : {}),
        },
      });
    } else if (isValidEntityId(targetTripId)) {
      const tripRow = await tx.trip.findUnique({
        where: { id: targetTripId },
      });
      if (!tripRow) {
        return { kind: "passenger_not_found" as const };
      }
      const pickupObj =
        target.pickup && typeof target.pickup === "object"
          ? (target.pickup as { address?: string; lat?: number; lng?: number })
          : null;
      const dropoffObj =
        target.dropoff && typeof target.dropoff === "object"
          ? (target.dropoff as { address?: string; lat?: number; lng?: number })
          : null;
      await tx.ridePassenger.create({
        data: {
          id: newEntityId(),
          rideId: id,
          tripId: targetTripId,
          tripNumber:
            typeof target.tripNumber === "number"
              ? target.tripNumber
              : tripRow.tripNumber,
          userId: target.userId ? String(target.userId) : tripRow.userId,
          passengerNumber:
            typeof target.passengerNumber === "number"
              ? target.passengerNumber
              : null,
          pickupAddress: pickupObj?.address ?? tripRow.pickupAddress,
          pickupLat:
            typeof pickupObj?.lat === "number"
              ? pickupObj.lat
              : tripRow.pickupLat,
          pickupLng:
            typeof pickupObj?.lng === "number"
              ? pickupObj.lng
              : tripRow.pickupLng,
          dropoffAddress: dropoffObj?.address ?? tripRow.dropoffAddress,
          dropoffLat:
            typeof dropoffObj?.lat === "number"
              ? dropoffObj.lat
              : tripRow.dropoffLat,
          dropoffLng:
            typeof dropoffObj?.lng === "number"
              ? dropoffObj.lng
              : tripRow.dropoffLng,
          pickupOrder:
            typeof target.pickupOrder === "number" ? target.pickupOrder : 1,
          dropoffOrder:
            typeof target.dropoffOrder === "number" ? target.dropoffOrder : 2,
          numberOfPassengers:
            typeof target.numberOfPassengers === "number"
              ? target.numberOfPassengers
              : tripRow.numberOfPassengers,
          tripCostMinor:
            typeof target.tripCost === "number"
              ? toMinor(target.tripCost)
              : tripRow.priceMinor,
          seatNumbers:
            nextStatus === "no_show"
              ? []
              : Array.isArray(target.seatNumbers)
                ? (target.seatNumbers as number[])
                : tripRow.seatNumbers,
          status: nextStatus!,
        },
      });
    } else {
      return { kind: "passenger_not_found" as const };
    }

    await appendRideLog(tx, id, {
      action: nextStatus === "no_show" ? "no_show" : "restored",
      tripId: targetTripId,
      userId: target.userId ? String(target.userId) : null,
      previousStatus,
      newStatus: nextStatus!,
      metadata: { source: "admin" },
    });

    return { kind: "ok" as const, status: nextStatus! };
  });

  if (outcome.kind === "ride_not_found") {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }
  if (outcome.kind === "passenger_not_found") {
    return NextResponse.json(
      { error: "Passenger not found on this ride" },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true, status: outcome.status });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  try {
    const deleted = await deleteRideAndRestoreTrips(id);
    if (!deleted) {
      return NextResponse.json({ error: "Ride not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to delete ride",
      },
      { status: 500 },
    );
  }
}
