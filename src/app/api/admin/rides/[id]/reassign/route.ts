import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { buildAssignedDriver } from "@/lib/services/trips";
import { createNotification } from "@/lib/notifications/createNotification";

/**
 * PATCH /api/admin/rides/:id/reassign
 * Body: { driverId: string }
 * Admin manual-assign escape hatch for rides broadcast with zero eligible
 * drivers (needsManualAssignment). Force-assigns a driver directly instead
 * of relying on the accept/reject offer flow.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid ride id." }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as {
    driverId?: unknown;
  } | null;
  const driverId = String(body?.driverId ?? "");
  if (!isValidEntityId(driverId)) {
    return NextResponse.json({ error: "driverId is required." }, { status: 400 });
  }

  const ride = await prisma.ride.findUnique({
    where: { id },
    include: {
      passengers: { select: { tripId: true } },
    },
  });
  if (!ride) {
    return NextResponse.json({ error: "Ride not found." }, { status: 404 });
  }
  if (ride.status === "completed" || ride.status === "cancelled") {
    return NextResponse.json(
      { error: `Cannot assign a driver to a ${ride.status} ride.` },
      { status: 409 },
    );
  }
  if (ride.status !== "matched" || ride.driverId) {
    return NextResponse.json(
      { error: "This ride is no longer available for assignment." },
      { status: 409 },
    );
  }

  const driverUser = await prisma.user.findFirst({
    where: { id: driverId, role: "driver" },
    select: { id: true },
  });
  if (!driverUser) {
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }
  const driverProfile = await prisma.driver.findUnique({
    where: { userId: driverId },
    select: { verificationStatus: true },
  });
  if (driverProfile?.verificationStatus !== "verified") {
    return NextResponse.json(
      { error: "Driver must be verified before being assigned a ride." },
      { status: 409 },
    );
  }

  const assignedDriver = await buildAssignedDriver(driverId);
  if (!assignedDriver) {
    return NextResponse.json(
      { error: "Could not resolve the driver's profile." },
      { status: 404 },
    );
  }

  const overlappingRide = await prisma.ride.findFirst({
    where: {
      id: { not: ride.id },
      driverId,
      date: ride.date,
      status: { in: ["matched", "confirmed", "active"] },
      startTime: { lt: ride.endTime },
      endTime: { gt: ride.startTime },
    },
    select: { id: true },
  });
  if (overlappingRide) {
    return NextResponse.json(
      { error: "This driver already has an overlapping ride." },
      { status: 409 },
    );
  }

  const assignedJson = assignedDriver as unknown as Prisma.InputJsonValue;

  const outcome = await withTx(async (tx) => {
    const lockKey = `driver_ride_assign:${driverId}:${ride.date}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const concurrentOverlap = await tx.ride.findFirst({
      where: {
        id: { not: id },
        driverId,
        date: ride.date,
        status: { in: ["matched", "confirmed", "active"] },
        startTime: { lt: ride.endTime },
        endTime: { gt: ride.startTime },
      },
      select: { id: true },
    });
    if (concurrentOverlap) {
      return "unavailable" as const;
    }

    const claimed = await tx.ride.updateMany({
      where: {
        id,
        status: "matched",
        driverId: null,
      },
      data: {
        driverId,
        assignedDriver: assignedJson,
        needsManualAssignment: false,
        status: "confirmed",
      },
    });
    if (claimed.count !== 1) {
      return "unavailable" as const;
    }

    await tx.rideDriverOffer.deleteMany({
      where: { rideId: id, state: "offered" },
    });

    const passengerRows = await tx.ridePassenger.findMany({
      where: { rideId: id },
      select: { tripId: true },
    });
    const tripIds = passengerRows.map((p) => p.tripId).filter(Boolean);
    if (tripIds.length > 0) {
      await tx.trip.updateMany({
        where: { id: { in: tripIds }, rideId: id },
        data: {
          driverId,
          assignedDriver: assignedJson,
          status: "confirmed",
        },
      });
    }

    return "ok" as const;
  });

  if (outcome !== "ok") {
    return NextResponse.json(
      { error: "This ride is no longer available for assignment." },
      { status: 409 },
    );
  }

  await createNotification({
    userId: driverId,
    type: "driver_assigned",
    title: "You've been assigned a ride",
    body: `${ride.date} at ${ride.startTime} · ${fromMinor(ride.totalCostMinor)} EGP`,
    data: { rideId: ride.id },
  });

  return NextResponse.json({ ok: true });
}
