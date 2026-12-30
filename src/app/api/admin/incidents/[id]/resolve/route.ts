import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { lockOrCreateWallet, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { getAdminSettings } from "@/lib/cancellationPolicy";
import {
  getIncidentResolutionDecision,
  needsIncidentFollowUp,
  shouldResetTripForIncidentCancellation,
} from "@/lib/rideIncidentAdminGuards";
import { notifyRideIncidentOutcome } from "@/lib/notifications/rideIncident";
import { computePenaltyApplication } from "@/lib/walletPenalty";

interface RouteContext {
  params: Promise<{ id: string }>;
}

class ResolutionError extends Error {
  constructor(
    readonly errorCode: string,
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function decisionError(kind: string): ResolutionError {
  if (kind === "already_resolved") {
    return new ResolutionError(
      "ALREADY_RESOLVED",
      409,
      "This incident has already been resolved.",
    );
  }
  if (kind === "invalid_action") {
    return new ResolutionError(
      "INVALID_ACTION",
      400,
      "Choose a valid incident resolution action.",
    );
  }
  if (kind === "note_required") {
    return new ResolutionError(
      "ADMIN_NOTE_REQUIRED",
      400,
      "An admin note is required.",
    );
  }
  if (kind === "note_too_long") {
    return new ResolutionError(
      "ADMIN_NOTE_TOO_LONG",
      400,
      "The admin note must be 500 characters or fewer.",
    );
  }
  if (kind === "invalid_penalty") {
    return new ResolutionError(
      "INVALID_PENALTY",
      400,
      "Penalty must be a finite non-negative amount.",
    );
  }
  if (kind === "penalty_too_large") {
    return new ResolutionError(
      "PENALTY_TOO_LARGE",
      400,
      "Penalty exceeds the configured maximum.",
    );
  }
  return new ResolutionError(
    "RIDE_STATUS_CONFLICT",
    409,
    "This action is not available for the current ride status.",
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  const authorization = await adminAuth();
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { errorCode: "INCIDENT_NOT_FOUND", error: "Incident not found." },
      { status: 404 },
    );
  }

  let body: {
    action?: unknown;
    adminNote?: unknown;
    penaltyEgp?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { errorCode: "INVALID_BODY", error: "Invalid request body." },
      { status: 400 },
    );
  }

  const settings = await getAdminSettings();
  const highestTierPercent = Math.max(
    0,
    ...settings.cancellationTiers
      .filter((tier) => tier.action === "ride_only")
      .map((tier) => Number(tier.penaltyPercent))
      .filter(Number.isFinite),
  );

  let result:
    | {
        action: "continue" | "cancel_no_penalty" | "cancel_with_penalty";
        needsFollowUpTripIds: string[];
        rideNumber: number;
        driverId: string;
        affectedTripIds: string[];
        penaltyEgp: number;
        addedDebtEgp: number;
      }
    | undefined;

  try {
    result = await withTx(async (tx) => {
      const incident = await tx.rideIncident.findUnique({
        where: { id },
        include: { trips: { select: { tripId: true } } },
      });
      if (!incident) {
        throw new ResolutionError(
          "INCIDENT_NOT_FOUND",
          404,
          "Incident not found.",
        );
      }

      const ride = await tx.ride.findUnique({
        where: { id: incident.rideId },
        include: { passengers: { select: { tripId: true, status: true } } },
      });
      if (!ride) {
        throw new ResolutionError("RIDE_NOT_FOUND", 404, "Ride not found.");
      }

      const rideTotalCostEgp = fromMinor(ride.totalCostMinor);
      const maxPenaltyEgp = Math.round(
        (rideTotalCostEgp * highestTierPercent + Number.EPSILON) / 100,
      );
      const decision = getIncidentResolutionDecision({
        incidentStatus: incident.status,
        rideStatus: ride.status,
        action: body.action,
        adminNote: body.adminNote,
        penaltyEgp: body.penaltyEgp,
        maxPenaltyEgp,
      });
      if (decision.kind !== "allowed") throw decisionError(decision.kind);

      const isCancellation = decision.action !== "continue";
      const updatedRide = await tx.ride.updateMany({
        where: {
          id: ride.id,
          status: ride.status,
          hasOpenIncident: true,
        },
        data: isCancellation
          ? {
              status: "cancelled",
              hasOpenIncident: false,
              cancellation: {
                cancelledAt: new Date().toISOString(),
                tier: "admin_incident",
                penaltyPercent:
                  rideTotalCostEgp > 0
                    ? (decision.penaltyEgp / rideTotalCostEgp) * 100
                    : 0,
                penaltyAmount: decision.penaltyEgp,
                availabilityRemoved: false,
                reason: "Cancelled by admin after incident review",
              } as Prisma.InputJsonValue,
            }
          : { hasOpenIncident: false },
      });
      if (updatedRide.count !== 1) {
        throw new ResolutionError(
          "RIDE_CHANGED",
          409,
          "Ride changed while resolving the incident.",
        );
      }

      const affectedTripIds = incident.trips.map((t) => t.tripId);
      let needsFollowUpTripIds: string[] = [];
      let addedDebtEgp = 0;

      if (isCancellation) {
        const trips = affectedTripIds.length
          ? await tx.trip.findMany({
              where: {
                id: { in: affectedTripIds },
                rideId: ride.id,
              },
              select: {
                id: true,
                status: true,
                paymentStatus: true,
                userId: true,
              },
            })
          : [];
        const passengerStatusByTripId = new Map(
          ride.passengers.map((passenger) => [
            passenger.tripId,
            passenger.status,
          ]),
        );

        needsFollowUpTripIds = trips
          .filter(
            (trip) =>
              trip.status !== "cancelled" &&
              needsIncidentFollowUp(
                trip.status,
                passengerStatusByTripId.get(trip.id) ?? "unknown",
              ),
          )
          .map((trip) => trip.id);

        const resettableTripIds = trips
          .filter(
            (trip) =>
              trip.status !== "cancelled" &&
              shouldResetTripForIncidentCancellation(
                trip.status,
                passengerStatusByTripId.get(trip.id) ?? "unknown",
              ),
          )
          .map((trip) => trip.id);

        if (resettableTripIds.length > 0) {
          await tx.trip.updateMany({
            where: {
              id: { in: resettableTripIds },
              rideId: ride.id,
              status: { in: ["matched", "confirmed", "active"] },
            },
            data: {
              rideId: null,
              status: "submitted",
              driverId: null,
              assignedDriver: undefined,
              seatNumbers: [],
            },
          });
        }

        if (
          decision.action === "cancel_with_penalty" &&
          decision.penaltyEgp > 0
        ) {
          if (!ride.driverId) {
            throw new ResolutionError(
              "DRIVER_NOT_FOUND",
              409,
              "A driver wallet cannot be identified for this ride.",
            );
          }
          const driverId = ride.driverId;
          const appliedAt = new Date();
          const locked = await lockOrCreateWallet(tx, driverId);
          const application = computePenaltyApplication({
            balanceEgp: fromMinor(locked.balance_minor),
            owedEgp: fromMinor(locked.owed_minor),
            penaltyEgp: decision.penaltyEgp,
          });
          addedDebtEgp = application.addedDebtEgp;
          const deductedMinor = toMinor(application.deductedEgp);
          const nextBalanceMinor = toMinor(application.newBalanceEgp);
          const nextOwedMinor = toMinor(application.newOwedEgp);

          await tx.wallet.update({
            where: { userId: driverId },
            data: {
              balanceMinor: nextBalanceMinor,
              owedMinor: nextOwedMinor,
              totalDebitedMinor: locked.total_debited_minor + deductedMinor,
              lastTransactionAt: appliedAt,
            },
          });

          if (deductedMinor > BigInt(0)) {
            await tx.walletTransaction.create({
              data: {
                id: newEntityId(),
                userId: driverId,
                type: "cancellation_penalty",
                amountMinor: deductedMinor,
                status: "completed",
                description: `Admin incident penalty for ride #${ride.rideNumber ?? ride.id}`,
                balanceAfterMinor: nextBalanceMinor,
                rideId: ride.id,
              },
            });
          }

          await tx.auditLog.create({
            data: {
              id: newEntityId(),
              userId: driverId,
              driverId,
              rideId: ride.id,
              status: "cancelled",
              action: "custom_action",
              description: "Admin applied a penalty after ride incident review.",
              actorType: "admin",
              actorId: authorization.userId,
              actionTimestamp: appliedAt,
              metadata: {
                eventType: "admin_incident_penalty_applied",
                incidentId: incident.id,
                penaltyEgp: decision.penaltyEgp,
                deductedEgp: application.deductedEgp,
                addedDebtEgp: application.addedDebtEgp,
              },
            },
          });
        }
      }

      const resolvedAt = new Date();
      const updatedIncident = await tx.rideIncident.updateMany({
        where: { id: incident.id, status: "open" },
        data: {
          status: "resolved",
          resolution: decision.action,
          adminNote: decision.adminNote,
          resolvedById: authorization.userId,
          resolvedAt,
        },
      });
      if (updatedIncident.count !== 1) throw decisionError("already_resolved");

      if (needsFollowUpTripIds.length > 0) {
        await tx.rideIncidentTrip.updateMany({
          where: {
            incidentId: incident.id,
            tripId: { in: needsFollowUpTripIds },
          },
          data: { needsFollowUp: true },
        });
      }

      return {
        action: decision.action,
        needsFollowUpTripIds,
        rideNumber: ride.rideNumber ?? 0,
        driverId: ride.driverId ?? incident.driverId,
        affectedTripIds,
        penaltyEgp: decision.penaltyEgp,
        addedDebtEgp,
      };
    });
  } catch (error) {
    if (error instanceof ResolutionError) {
      return NextResponse.json(
        { errorCode: error.errorCode, error: error.message },
        { status: error.statusCode },
      );
    }
    console.error("[ride-incident] Resolution failed");
    return NextResponse.json(
      { errorCode: "RESOLUTION_FAILED", error: "Could not resolve this incident." },
      { status: 500 },
    );
  }

  if (!result) {
    return NextResponse.json(
      { errorCode: "RESOLUTION_FAILED", error: "Could not resolve this incident." },
      { status: 500 },
    );
  }
  await notifyRideIncidentOutcome({
    incidentId: id,
    outcome: result.action === "continue" ? "continue" : "cancelled",
    driverId: result.driverId,
    tripIds: result.affectedTripIds,
  });

  return NextResponse.json({
    success: true,
    action: result.action,
    needsFollowUpTripIds: result.needsFollowUpTripIds,
    penaltyEgp: result.penaltyEgp,
    addedDebtEgp: result.addedDebtEgp,
  });
}
