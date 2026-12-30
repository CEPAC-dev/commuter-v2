import { NextRequest, NextResponse } from "next/server";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { getSession } from "@/lib/auth/session";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";
import {
  getRideIncidentReportDecision,
  type RideIncidentType,
} from "@/lib/rideIncidentGuards";
import { notifyRideIncidentCreated } from "@/lib/notifications/rideIncident";

class IncidentConflictError extends Error {
  constructor() {
    super("Incident report conflicts with the current ride state.");
  }
}

async function existingIncidentResponse(rideId: string) {
  const incident = await prisma.rideIncident.findFirst({
    where: { rideId, status: "open" },
    select: { id: true },
  });
  return NextResponse.json(
    {
      success: false,
      errorCode: "ALREADY_REPORTED",
      error: "An incident is already open for this ride.",
      incidentId: incident?.id ?? null,
    },
    { status: 409 },
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ rideId: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }
  if (session.role !== "driver") {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }

  const { rideId } = await context.params;
  if (!isValidEntityId(rideId)) {
    return NextResponse.json(
      { success: false, error: "Ride not found" },
      { status: 404 },
    );
  }

  let body: { type?: unknown; note?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, errorCode: "INVALID_BODY", error: "Invalid request body." },
      { status: 400 },
    );
  }

  try {
    const ride = await prisma.ride.findUnique({
      where: { id: rideId },
      select: { driverId: true, status: true, hasOpenIncident: true },
    });
    if (!ride) {
      return NextResponse.json(
        { success: false, error: "Ride not found" },
        { status: 404 },
      );
    }

    const decision = getRideIncidentReportDecision({
      isAssignedDriver: ride.driverId === session.userId,
      rideStatus: ride.status,
      hasOpenIncident: ride.hasOpenIncident === true,
      type: body.type,
      note: body.note,
    });
    if (decision.kind === "forbidden") {
      return NextResponse.json(
        { success: false, error: "Forbidden - not your ride" },
        { status: 403 },
      );
    }
    if (decision.kind === "invalid_type") {
      return NextResponse.json(
        { success: false, errorCode: "INVALID_INCIDENT_TYPE", error: "Invalid incident type." },
        { status: 400 },
      );
    }
    if (decision.kind === "invalid_note") {
      return NextResponse.json(
        { success: false, errorCode: "INVALID_NOTE", error: "Note must be text." },
        { status: 400 },
      );
    }
    if (decision.kind === "note_too_long") {
      return NextResponse.json(
        { success: false, errorCode: "NOTE_TOO_LONG", error: "Note must be 300 characters or fewer." },
        { status: 400 },
      );
    }
    if (decision.kind === "status_conflict") {
      return NextResponse.json(
        { success: false, errorCode: "RIDE_STATUS_CONFLICT", error: "Only confirmed or active rides can report an incident." },
        { status: 409 },
      );
    }
    if (decision.kind === "already_reported") {
      return existingIncidentResponse(rideId);
    }

    const limited = await enforceRateLimitByIdentity(
      "ride-incident-report",
      session.userId,
      { limit: 5, windowMs: 60 * 60 * 1000 },
      "INCIDENT_RATE_LIMITED",
    );
    if (limited) return limited;

    const incidentId = await withTx(async (tx) => {
      const currentRide = await tx.ride.findUnique({
        where: { id: rideId },
        select: { driverId: true, status: true, hasOpenIncident: true },
      });
      const currentDecision = currentRide
        ? getRideIncidentReportDecision({
            isAssignedDriver: currentRide.driverId === session.userId,
            rideStatus: currentRide.status,
            hasOpenIncident: currentRide.hasOpenIncident === true,
            type: body.type,
            note: body.note,
          })
        : { kind: "status_conflict" as const };
      if (currentDecision.kind !== "allowed" || !currentRide) {
        throw new IncidentConflictError();
      }

      const affectedTrips = await tx.trip.findMany({
        where: { rideId, status: { not: "cancelled" } },
        select: { id: true },
      });

      const updatedRide = await tx.ride.updateMany({
        where: {
          id: rideId,
          driverId: session.userId,
          status: { in: ["confirmed", "active"] },
          hasOpenIncident: false,
        },
        data: { hasOpenIncident: true },
      });
      if (updatedRide.count !== 1) throw new IncidentConflictError();

      const newId = newEntityId();
      await tx.rideIncident.create({
        data: {
          id: newId,
          rideId,
          driverId: session.userId,
          type: body.type as RideIncidentType,
          note: currentDecision.note ?? null,
          rideStatusAtReport: currentRide.status,
          status: "open",
        },
      });
      if (affectedTrips.length > 0) {
        await tx.rideIncidentTrip.createMany({
          data: affectedTrips.map((trip) => ({
            incidentId: newId,
            tripId: trip.id,
            needsFollowUp: false,
          })),
        });
      }
      return newId;
    });

    await notifyRideIncidentCreated(incidentId);
    return NextResponse.json(
      { success: true, incidentId, status: "open" },
      { status: 201 },
    );
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return existingIncidentResponse(rideId);
    }
    if (error instanceof IncidentConflictError) {
      const currentRide = await prisma.ride.findUnique({
        where: { id: rideId },
        select: { driverId: true, status: true, hasOpenIncident: true },
      });
      if (currentRide?.hasOpenIncident) {
        return existingIncidentResponse(rideId);
      }
      if (!currentRide) {
        return NextResponse.json(
          { success: false, error: "Ride not found" },
          { status: 404 },
        );
      }
      if (currentRide.driverId !== session.userId) {
        return NextResponse.json(
          { success: false, error: "Forbidden - not your ride" },
          { status: 403 },
        );
      }
      if (!["confirmed", "active"].includes(currentRide.status)) {
        return NextResponse.json(
          { success: false, errorCode: "RIDE_STATUS_CONFLICT", error: "Only confirmed or active rides can report an incident." },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { success: false, errorCode: "RIDE_CHANGED", error: "Ride changed while reporting. Please retry." },
        { status: 409 },
      );
    }
    console.error("[ride-incident] Report creation failed");
    return NextResponse.json(
      { success: false, error: "Unable to report this problem." },
      { status: 500 },
    );
  }
}
