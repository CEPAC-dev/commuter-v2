import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { findRideDto } from "@/lib/repositories/booking.repo";
import { getAdminSettings, getCancellationTier } from "@/lib/cancellationPolicy";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, { params }: RouteContext) {
  const authorization = await adminAuth();
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { errorCode: "INCIDENT_NOT_FOUND", error: "Incident not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const incident = await prisma.rideIncident.findUnique({
    where: { id },
    include: { trips: true },
  });
  if (!incident) {
    return NextResponse.json(
      { errorCode: "INCIDENT_NOT_FOUND", error: "Incident not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const affectedTripIds = incident.trips.map((t) => t.tripId);
  const needsFollowUpTripIds = incident.trips
    .filter((t) => t.needsFollowUp)
    .map((t) => t.tripId);

  const [ride, trips] = await Promise.all([
    findRideDto(incident.rideId),
    affectedTripIds.length
      ? prisma.trip.findMany({
          where: { id: { in: affectedTripIds } },
          select: {
            id: true,
            status: true,
            paymentStatus: true,
            priceMinor: true,
            userId: true,
            pickupAddress: true,
            dropoffAddress: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const [driver, wallet] = ride?.driverId
    ? await Promise.all([
        prisma.user.findUnique({
          where: { id: ride.driverId },
          select: { id: true, name: true, phone: true },
        }),
        prisma.wallet.findUnique({
          where: { userId: ride.driverId },
          select: { balanceMinor: true, owedMinor: true },
        }),
      ])
    : [null, null];

  const settings = await getAdminSettings();
  const tier = ride
    ? getCancellationTier(
        ride.date,
        new Date(),
        settings.availabilityLockTime,
        settings.cancellationTiers,
      )
    : null;
  const suggestedPenaltyEgp =
    ride && tier && tier.action !== "free"
      ? Math.round((ride.totalCost * tier.penaltyPercent) / 100)
      : null;

  const passengerByTripId = new Map(
    (ride?.passengers ?? []).map((passenger, index) => [
      passenger.tripId,
      {
        passengerNumber: passenger.passengerNumber ?? index + 1,
        pickupStatus: passenger.status ?? "waiting",
      },
    ]),
  );
  const tripById = new Map(trips.map((trip) => [trip.id, trip]));
  const affectedTrips = affectedTripIds.map((tripId) => {
    const trip = tripById.get(tripId);
    const passenger = passengerByTripId.get(tripId);
    return {
      id: tripId,
      status: trip?.status ?? "missing",
      passengerNumber: passenger?.passengerNumber ?? null,
      passengerLabel: passenger
        ? `Passenger ${passenger.passengerNumber}`
        : "Passenger",
      pickupStatus: passenger?.pickupStatus ?? "unknown",
      paymentStatus: trip?.paymentStatus ?? "unknown",
      priceEgp: trip ? fromMinor(trip.priceMinor) : null,
      pickup: trip?.pickupAddress ?? null,
      dropoff: trip?.dropoffAddress ?? null,
    };
  });

  return NextResponse.json(
    {
      incident: {
        id: incident.id,
        rideId: incident.rideId,
        driverId: incident.driverId,
        type: incident.type,
        note: incident.note ?? "",
        rideStatusAtReport: incident.rideStatusAtReport,
        status: incident.status,
        resolution: incident.resolution,
        adminNote: incident.adminNote ?? "",
        affectedTripIds,
        needsFollowUpTripIds,
        createdAt: incident.createdAt,
        resolvedAt: incident.resolvedAt,
      },
      ride: ride
        ? {
            id: incident.rideId,
            rideNumber: ride.rideNumber,
            status: ride.status,
            date: ride.date,
            startTime: ride.startTime,
            endTime: ride.endTime,
            route: ride.route ?? [],
            vehicleType: ride.vehicleType,
            priceEgp: ride.totalCost,
          }
        : null,
      driver: driver
        ? {
            id: driver.id,
            name: driver.name ?? "",
            phone: driver.phone ?? "",
            balanceEgp: wallet ? fromMinor(wallet.balanceMinor) : 0,
            owedEgp: wallet ? fromMinor(wallet.owedMinor) : 0,
          }
        : null,
      affectedTrips,
      suggestedPenaltyEgp,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
