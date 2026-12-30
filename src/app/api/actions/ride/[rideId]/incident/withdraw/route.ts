import { NextResponse } from "next/server";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { notifyRideIncidentWithdrawn } from "@/lib/notifications/rideIncident";
import { getRideIncidentWithdrawalDecision } from "@/lib/rideIncidentGuards";

interface RouteContext {
  params: Promise<{ rideId: string }>;
}

class WithdrawConflictError extends Error {}

export async function POST(_request: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { errorCode: "UNAUTHENTICATED", error: "Sign in to continue." },
      { status: 401 },
    );
  }
  if (session.role !== "driver") {
    return NextResponse.json(
      { errorCode: "FORBIDDEN", error: "Only the assigned driver can withdraw this report." },
      { status: 403 },
    );
  }

  const { rideId } = await params;
  if (!isValidEntityId(rideId)) {
    return NextResponse.json(
      { errorCode: "RIDE_NOT_FOUND", error: "Ride not found." },
      { status: 404 },
    );
  }

  const ride = await prisma.ride.findUnique({
    where: { id: rideId },
    select: { driverId: true, rideNumber: true, hasOpenIncident: true },
  });
  if (!ride) {
    return NextResponse.json(
      { errorCode: "RIDE_NOT_FOUND", error: "Ride not found." },
      { status: 404 },
    );
  }

  const isAssignedDriver = ride.driverId === session.userId;
  const openIncident = await prisma.rideIncident.findFirst({
    where: { rideId, status: "open" },
    include: { trips: { select: { tripId: true } } },
  });
  if (!openIncident) {
    const previous = await prisma.rideIncident.findFirst({
      where: {
        rideId,
        driverId: session.userId,
        status: "resolved",
        resolution: "withdrawn_by_driver",
      },
      orderBy: { resolvedAt: "desc" },
      select: { id: true, status: true, resolution: true },
    });
    const decision = getRideIncidentWithdrawalDecision({
      isAssignedDriver,
      incidentStatus: previous?.status ?? null,
      resolution: previous?.resolution,
    });
    if (decision.kind === "forbidden") {
      return NextResponse.json(
        { errorCode: "FORBIDDEN", error: "Only the assigned driver can withdraw this report." },
        { status: 403 },
      );
    }
    if (decision.kind === "already_withdrawn") {
      return NextResponse.json({
        success: true,
        resolution: "withdrawn_by_driver",
        idempotent: true,
      });
    }
    return NextResponse.json(
      { errorCode: "NO_OPEN_INCIDENT", error: "There is no open report to withdraw." },
      { status: 409 },
    );
  }

  const decision = getRideIncidentWithdrawalDecision({
    isAssignedDriver,
    incidentStatus: openIncident.status,
    resolution: openIncident.resolution,
  });
  if (decision.kind === "forbidden") {
    return NextResponse.json(
      { errorCode: "FORBIDDEN", error: "Only the assigned driver can withdraw this report." },
      { status: 403 },
    );
  }

  try {
    await withTx(async (tx) => {
      const updatedIncident = await tx.rideIncident.updateMany({
        where: {
          id: openIncident.id,
          rideId,
          driverId: session.userId,
          status: "open",
        },
        data: {
          status: "resolved",
          resolution: "withdrawn_by_driver",
          resolvedById: session.userId,
          resolvedAt: new Date(),
        },
      });
      if (updatedIncident.count !== 1) throw new WithdrawConflictError();

      await tx.rideIncidentTrip.updateMany({
        where: { incidentId: openIncident.id },
        data: { needsFollowUp: false },
      });

      const updatedRide = await tx.ride.updateMany({
        where: {
          id: rideId,
          driverId: session.userId,
          hasOpenIncident: true,
        },
        data: { hasOpenIncident: false },
      });
      if (updatedRide.count !== 1) throw new WithdrawConflictError();
    });
  } catch (error) {
    if (error instanceof WithdrawConflictError) {
      const latest = await prisma.rideIncident.findUnique({
        where: { id: openIncident.id },
        select: { status: true, resolution: true },
      });
      if (
        getRideIncidentWithdrawalDecision({
          isAssignedDriver,
          incidentStatus: latest?.status ?? null,
          resolution: latest?.resolution,
        }).kind === "already_withdrawn"
      ) {
        return NextResponse.json({
          success: true,
          resolution: "withdrawn_by_driver",
          idempotent: true,
        });
      }
      return NextResponse.json(
        { errorCode: "NO_OPEN_INCIDENT", error: "There is no open report to withdraw." },
        { status: 409 },
      );
    }
    console.error("[ride-incident] Driver withdrawal failed");
    return NextResponse.json(
      { errorCode: "WITHDRAW_FAILED", error: "Could not withdraw this report." },
      { status: 500 },
    );
  }

  await notifyRideIncidentWithdrawn({
    incidentId: openIncident.id,
    rideId,
    rideNumber: Number(ride.rideNumber ?? 0),
    driverId: session.userId,
    tripIds: openIncident.trips.map((t) => t.tripId),
  });
  return NextResponse.json({
    success: true,
    resolution: "withdrawn_by_driver",
    idempotent: false,
  });
}
