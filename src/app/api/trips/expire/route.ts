import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma, withTx } from "@/lib/db/prisma";
import { getAdminSettings, getNomatchSweepFilter } from "@/lib/cancellationPolicy";
import { logTripNomatch } from "@/lib/services/logActionHelpers";
import {
  expireDueTripDates,
  expireStandaloneTrips,
} from "@/lib/services/standaloneTripExpiry";
import { expireDuePrivateRideOffers } from "@/lib/services/privateRideOfferExpiry";
import { isMatchingEndpointAuthorized, isValidCronSecret } from "@/lib/matchingEndpointGuards";
import { selectModifiedNomatchTrips } from "@/lib/nomatchLogging";
import { releasePromoForRequest } from "@/lib/promoCode";

const EXPIRY_MS = 2 * 60 * 60 * 1000; // 2 hours

function toPrismaNomatchDateOr(
  rawOr: Record<string, unknown>[],
): Prisma.TripWhereInput[] {
  return rawOr.flatMap((cond): Prisma.TripWhereInput[] => {
    const dateVal = cond.date;
    if (typeof dateVal === "string") {
      return [{ date: dateVal }];
    }
    if (dateVal && typeof dateVal === "object") {
      const op = dateVal as { $lte?: string; lte?: string };
      const lte = op.$lte ?? op.lte;
      if (typeof lte === "string") {
        return [{ date: { lte } }];
      }
    }
    return [];
  });
}

/**
 * Expires eligible pending bookings and unmatched Trips.
 * Scheduler requests must send the x-cron-secret header.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (
    process.env.NODE_ENV === "production" &&
    !isValidCronSecret(secret, secret)
  ) {
    return NextResponse.json(
      { error: "CRON_SECRET must be configured with at least 32 characters." },
      { status: 500 },
    );
  }
  if (
    !isMatchingEndpointAuthorized({
      isAdmin: false,
      configuredCronSecret: secret,
      providedCronSecret: req.headers.get("x-cron-secret") ?? undefined,
    })
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const cutoff = new Date(Date.now() - EXPIRY_MS);

  const pendingRequestWhere: Prisma.RequestWhereInput = {
    status: "pending_payment",
    paymentStatus: { in: ["pending", "failed"] },
    createdAt: { lte: cutoff },
  };
  const expiringRequests = await prisma.request.findMany({
    where: pendingRequestWhere,
    select: { id: true },
  });
  const requestIds = expiringRequests.map((request) => request.id);
  let expiredRequests = 0;
  let expiredTrips = 0;
  for (const requestId of requestIds) {
    let requestChanged = false;
    let tripCount = 0;
    await withTx(async (tx) => {
      requestChanged = false;
      tripCount = 0;
      const updated = await tx.request.updateMany({
        where: { id: requestId, ...pendingRequestWhere },
        data: { status: "time_out", paymentStatus: "expired" },
      });
      if (updated.count !== 1) return;
      requestChanged = true;
      const trips = await tx.trip.updateMany({
        where: {
          requestId,
          rideId: null,
          status: "pending_payment",
          paymentStatus: { in: ["pending", "failed"] },
        },
        data: { status: "time_out", paymentStatus: "expired" },
      });
      tripCount = trips.count;
      await releasePromoForRequest(requestId, { tx });
    });
    if (requestChanged) expiredRequests += 1;
    expiredTrips += tripCount;
  }
  const standaloneExpiry = await expireStandaloneTrips();
  const expiredDueTripDates = await expireDueTripDates();
  const expiredPrivateRideOffers = await expireDuePrivateRideOffers();

  // Auto-mark unmatched "submitted" trips as "nomatch" past the admin-configured cutoff.
  const settings = await getAdminSettings();
  const nomatchOr = toPrismaNomatchDateOr(
    getNomatchSweepFilter(new Date(), settings.nomatchCutoffTime),
  );
  const nomatchWhere: Prisma.TripWhereInput = {
    status: "submitted",
    rideId: null,
    OR: nomatchOr,
  };
  const nomatchCandidates = (
    await prisma.trip.findMany({
      where: nomatchWhere,
      select: { id: true, userId: true },
    })
  ).map((trip) => ({ _id: trip.id, userId: trip.userId }));
  const nomatchUpdates = await Promise.all(
    nomatchCandidates.map(async (trip) => {
      const result = await prisma.trip.updateMany({
        where: { id: trip._id, ...nomatchWhere },
        data: { status: "nomatch" },
      });
      return result.count === 1 ? trip._id : null;
    }),
  );
  const transitionedTrips = selectModifiedNomatchTrips(
    nomatchCandidates,
    nomatchUpdates.filter((tripId): tripId is string => tripId !== null),
  );
  await Promise.all(
    transitionedTrips.map((trip) => logTripNomatch(trip._id, trip.userId)),
  );

  return NextResponse.json({
    expiredRequests,
    expiredTrips,
    expiredStandaloneTrips: standaloneExpiry.expiredTrips,
    expiredDueTripDates,
    expiredPrivateRideOffers,
    cancelledStandalonePayments: standaloneExpiry.cancelledPayments,
    releasedStandaloneWalletReservations:
      standaloneExpiry.releasedWalletReservations,
    nomatchedTrips: transitionedTrips.length,
  });
}

export async function GET() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}
