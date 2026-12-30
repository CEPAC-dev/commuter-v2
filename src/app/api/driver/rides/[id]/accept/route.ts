import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { findRideDto } from "@/lib/repositories/booking.repo";
import { buildAssignedDriver } from "@/lib/services/trips";
import { logDriverAccepted } from "@/lib/services/logActionHelpers";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "This ride is no longer available." },
      { status: 409 },
    );
  }

  const assignedDriver = await buildAssignedDriver(session.userId);

  const outcome = await withTx(async (tx) => {
    const offer = await tx.ride.findFirst({
      where: {
        id,
        driverId: null,
        status: "matched",
        driverOffers: {
          some: { driverId: session.userId, state: "offered" },
          none: { driverId: session.userId, state: "rejected" },
        },
      },
      include: { passengers: true },
    });
    if (!offer) {
      return {
        ok: false as const,
        status: 409,
        error: "This ride is no longer available.",
      };
    }

    const overlappingRide = await tx.ride.findFirst({
      where: {
        id: { not: offer.id },
        driverId: session.userId,
        date: offer.date,
        status: { in: ["matched", "confirmed", "active"] },
        startTime: { lt: offer.endTime },
        endTime: { gt: offer.startTime },
      },
      select: { id: true },
    });
    if (overlappingRide) {
      return {
        ok: false as const,
        status: 409,
        error: "You already have an overlapping ride.",
      };
    }

    const claimed = await tx.ride.updateMany({
      where: {
        id,
        driverId: null,
        status: "matched",
      },
      data: {
        driverId: session.userId,
        assignedDriver: (assignedDriver ?? null) as Prisma.InputJsonValue,
        status: "confirmed",
      },
    });
    if (claimed.count !== 1) {
      return {
        ok: false as const,
        status: 409,
        error: "This ride is no longer available.",
      };
    }

    await tx.rideDriverOffer.deleteMany({ where: { rideId: id, state: "offered" } });

    const tripIds = offer.passengers.map((p) => p.tripId);
    if (tripIds.length > 0) {
      await tx.trip.updateMany({
        where: { id: { in: tripIds }, rideId: id },
        data: {
          driverId: session.userId,
          assignedDriver: (assignedDriver ?? null) as Prisma.InputJsonValue,
          status: "confirmed",
        },
      });
    }

    const rideDto = await findRideDto(id, tx);
    return {
      ok: true as const,
      ride: rideDto,
      passengers: offer.passengers.map((p) => ({
        tripId: p.tripId,
        userId: p.userId,
      })),
    };
  });

  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  }

  await Promise.all(
    outcome.passengers
      .filter((passenger) => passenger.userId)
      .map((passenger) =>
        logDriverAccepted(
          passenger.tripId,
          passenger.userId,
          session.userId,
          { rideId: id },
        ),
      ),
  );

  return NextResponse.json({ ok: true, ride: outcome.ride });
}
