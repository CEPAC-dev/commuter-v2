import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getCairoNowParts } from "@/lib/cancellationPolicy";
import { createNotification } from "@/lib/notifications/createNotification";
import {
  privateRideCounterpart,
  privateRideOfferExpiresAt,
  privateRidePrice,
} from "@/lib/privateRideOffer";
import {
  releasePromoCodeUsageForTrip,
  releasePromoForRequest,
} from "@/lib/promoCode";
import { isRegionKey, normalizeRegion } from "@/lib/config/regions";
import {
  buildWaitingListApprovedNotification,
  buildWaitingListRejectedNotification,
  hasPastWaitingListTrip,
  validateWaitingListAction,
} from "@/lib/admin/waitingList";

const WAITING_LIST_CONFLICT = "WAITING_LIST_CONFLICT";
const WAITING_LIST_TRIP_CONFLICT = "WAITING_LIST_TRIP_CONFLICT";
const PRIVATE_RIDE_OFFER_CONFLICT = "PRIVATE_RIDE_OFFER_CONFLICT";
const PRIVATE_RIDE_RESPONSE_PENDING = "PRIVATE_RIDE_RESPONSE_PENDING";

async function createPrivateRideOffer(
  requestId: string,
  tripId: string,
  adminId: string,
) {
  if (!isValidEntityId(tripId)) {
    return NextResponse.json({ error: "Invalid trip id." }, { status: 400 });
  }

  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      userId: true,
      requestId: true,
      status: true,
      date: true,
      pickupTime: true,
      vehicleType: true,
      distanceKm: true,
      regionCode: true,
    },
  });

  if (!trip) {
    return NextResponse.json(
      { error: "Waiting-list trip not found." },
      { status: 404 },
    );
  }
  if (String(trip.requestId ?? trip.id) !== requestId) {
    return NextResponse.json(
      { error: "Trip does not belong to this request." },
      { status: 404 },
    );
  }

  let regionCode = isRegionKey(trip.regionCode)
    ? normalizeRegion(trip.regionCode)
    : null;
  if (!regionCode && trip.requestId) {
    const parentRequest = await prisma.request.findUnique({
      where: { id: trip.requestId },
      select: { regionCode: true },
    });
    if (isRegionKey(parentRequest?.regionCode)) {
      regionCode = normalizeRegion(parentRequest.regionCode);
    }
  }

  const privateVehicleType = privateRideCounterpart(trip.vehicleType);
  if (!privateVehicleType) {
    return NextResponse.json(
      {
        errorCode: "PRIVATE_RIDE_CONVERSION_UNAVAILABLE",
        error: "This shared vehicle has no private equivalent.",
      },
      { status: 409 },
    );
  }

  if (
    hasPastWaitingListTrip(
      [{ date: trip.date, pickupTime: trip.pickupTime }],
      getCairoNowParts(),
    )
  ) {
    return NextResponse.json(
      {
        errorCode: "WAITING_LIST_TRIP_IN_PAST",
        error: "This trip's pickup time has already passed.",
      },
      { status: 409 },
    );
  }

  const vehicle = await prisma.vehicle.findUnique({
    where: { key: privateVehicleType },
    select: {
      active: true,
      regionConfigs: {
        select: {
          regionCode: true,
          cityCode: true,
          rate: true,
          active: true,
          pricingConfigured: true,
        },
      },
    },
  });
  const regionPricing =
    vehicle?.regionConfigs.find(
      (config) => config.regionCode === regionCode && config.cityCode === "",
    ) ??
    vehicle?.regionConfigs.find((config) => config.regionCode === regionCode);
  if (
    !vehicle ||
    vehicle.active === false ||
    !regionCode ||
    !regionPricing ||
    !regionPricing.active ||
    !regionPricing.pricingConfigured ||
    !Number.isFinite(regionPricing.rate)
  ) {
    return NextResponse.json(
      {
        errorCode: "PRIVATE_RIDE_PRICING_UNAVAILABLE",
        error: "Private-ride pricing is not configured for this trip's region.",
      },
      { status: 409 },
    );
  }

  const priceEgp = privateRidePrice(trip.distanceKm, regionPricing.rate);
  const offeredAt = new Date();
  const expiresAt = privateRideOfferExpiresAt(offeredAt);
  const deadlineText = new Intl.DateTimeFormat("en-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(expiresAt);
  const deadlineTextAr = new Intl.DateTimeFormat("ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(expiresAt);

  try {
    await withTx(async (tx) => {
      const expectedStatus = trip.requestId ? "pending_payment" : "waiting_list";
      if (trip.requestId) {
        const lockedParents = await tx.$queryRaw<
          Array<{ id: string; status: string }>
        >`
          SELECT id, status
            FROM public.requests
           WHERE id = ${trip.requestId}
             FOR UPDATE
        `;
        if (lockedParents[0]?.status !== "waiting_list") {
          throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
        }
      }

      const updated = await tx.trip.updateMany({
        where: {
          id: tripId,
          userId: trip.userId,
          requestId: trip.requestId ?? null,
          status: expectedStatus,
        },
        data: {
          status: "private_ride_offered",
          privateRideOffer: {
            vehicleType: privateVehicleType,
            priceEgp,
            offeredBy: adminId,
            offeredAt: offeredAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
            respondedAt: null,
            decision: null,
          } satisfies Prisma.InputJsonValue,
        },
      });

      if (updated.count !== 1) throw new Error(PRIVATE_RIDE_OFFER_CONFLICT);
    });
  } catch (error) {
    if (error instanceof Error && error.message === PRIVATE_RIDE_OFFER_CONFLICT) {
      return NextResponse.json(
        {
          errorCode: "WAITING_LIST_TRIP_CONFLICT",
          error: "This trip has already been reviewed.",
        },
        { status: 409 },
      );
    }
    console.error(
      `[Admin waiting list] Failed to offer a private ride for trip ${tripId}:`,
      error,
    );
    return NextResponse.json(
      { error: "Could not create the private-ride offer." },
      { status: 500 },
    );
  }

  try {
    await createNotification({
      userId: String(trip.userId),
      type: "private_ride_offer",
      title: "A private-ride option is available",
      body: `We couldn't find available passengers in your area for this shared trip. You can switch to a private ride for ${priceEgp} EGP or cancel the trip. Respond by ${deadlineText} Cairo time to avoid automatic cancellation.`,
      titleAr: "يتوفر خيار رحلة خاصة",
      bodyAr: `لم نتمكن من العثور على ركاب متاحين في منطقتك لهذه الرحلة المشتركة. يمكنك تحويلها إلى رحلة خاصة مقابل ${priceEgp} جنيه أو إلغاء الرحلة. يرجى الرد قبل ${deadlineTextAr} بتوقيت القاهرة لتجنب الإلغاء التلقائي.`,
      data: {
        bookingId: String(trip.requestId ?? trip.id),
        tripId,
        priceEgp,
        vehicleType: privateVehicleType,
        linkUrl: `/my-trips/${tripId}`,
        linkLabel: "Review private-ride option",
      },
    });
  } catch (error) {
    console.error(
      `[Admin waiting list] Private-ride offer notification failed for trip ${tripId}:`,
      error,
    );
  }

  return NextResponse.json({
    data: {
      tripId,
      status: "private_ride_offered",
      vehicleType: privateVehicleType,
      priceEgp,
    },
  });
}

type ReviewedTrip = {
  id: string;
  userId: string;
  status: string;
  reviewedById: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
};

type ReviewedRequest = {
  id: string;
  userId: string;
  trips: Array<{ id: string }>;
  status: string;
  reviewedById: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
};

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid request id." }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = validateWaitingListAction(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  if (parsed.value.action === "offer_private") {
    const tripId = parsed.value.tripId;
    if (!tripId) {
      return NextResponse.json(
        { error: "tripId is required for a private-ride offer." },
        { status: 400 },
      );
    }
    return createPrivateRideOffer(id, tripId, auth.userId);
  }

  const standaloneTrip = await prisma.trip.findFirst({
    where: { id, requestId: null },
    select: {
      id: true,
      userId: true,
      status: true,
      date: true,
      pickupTime: true,
    },
  });

  if (standaloneTrip) {
    if (standaloneTrip.status !== "waiting_list") {
      return NextResponse.json(
        {
          errorCode: "WAITING_LIST_CONFLICT",
          error: "This trip has already been decided.",
          errorAr: "تمت مراجعة الرحلة دي بالفعل.",
        },
        { status: 409 },
      );
    }

    if (
      parsed.value.action === "approve" &&
      hasPastWaitingListTrip(
        [{ date: standaloneTrip.date, pickupTime: standaloneTrip.pickupTime }],
        getCairoNowParts(),
      )
    ) {
      return NextResponse.json(
        {
          errorCode: "WAITING_LIST_TRIP_IN_PAST",
          error: "This trip's pickup time has already passed.",
          errorAr: "موعد ركوب الرحلة دي عدى بالفعل.",
        },
        { status: 409 },
      );
    }

    const reviewedAt = new Date();
    const action = parsed.value.action;
    let reviewedTrip: ReviewedTrip | null = null;

    try {
      reviewedTrip = await withTx(async (tx) => {
        const claim = await tx.trip.updateMany({
          where: { id, requestId: null, status: "waiting_list" },
          data: {
            status: action === "approve" ? "submitted" : "rejected",
            reviewedById: auth.userId,
            reviewedAt,
            ...(action === "approve"
              ? {
                  paymentStatus: "paid",
                  paidAt: reviewedAt,
                  priceMinor: BigInt(0),
                  basePriceMinor: BigInt(0),
                }
              : {
                  rejectionReason: parsed.value.reason ?? null,
                }),
          },
        });
        if (claim.count !== 1) throw new Error(WAITING_LIST_TRIP_CONFLICT);
        if (action === "reject") {
          await releasePromoCodeUsageForTrip(id, tx);
        }
        return tx.trip.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            status: true,
            reviewedById: true,
            reviewedAt: true,
            rejectionReason: true,
          },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === WAITING_LIST_TRIP_CONFLICT) {
        const currentTrip = await prisma.trip.findFirst({
          where: { id, requestId: null },
          select: { id: true },
        });
        return NextResponse.json(
          {
            ...(currentTrip ? { errorCode: "WAITING_LIST_CONFLICT" } : {}),
            error: currentTrip
              ? "This trip has already been decided."
              : "Waiting-list trip not found.",
            ...(currentTrip ? { errorAr: "تمت مراجعة الرحلة دي بالفعل." } : {}),
          },
          { status: currentTrip ? 409 : 404 },
        );
      }
      throw error;
    }

    if (!reviewedTrip) {
      const currentTrip = await prisma.trip.findFirst({
        where: { id, requestId: null },
        select: { id: true },
      });
      return NextResponse.json(
        {
          ...(currentTrip ? { errorCode: "WAITING_LIST_CONFLICT" } : {}),
          error: currentTrip
            ? "This trip has already been decided."
            : "Waiting-list trip not found.",
          ...(currentTrip ? { errorAr: "تمت مراجعة الرحلة دي بالفعل." } : {}),
        },
        { status: currentTrip ? 409 : 404 },
      );
    }

    try {
      const passengerId = String(reviewedTrip.userId);
      const notification =
        action === "approve"
          ? buildWaitingListApprovedNotification(passengerId, id, id)
          : buildWaitingListRejectedNotification(
              passengerId,
              id,
              id,
              parsed.value.reason,
            );
      await createNotification(notification);
    } catch (error) {
      console.error(`[Admin waiting list] Notification failed for trip ${id}:`, error);
    }

    return NextResponse.json({
      data: {
        id: reviewedTrip.id,
        status: reviewedTrip.status,
        reviewedBy: String(reviewedTrip.reviewedById ?? auth.userId),
        reviewedAt: reviewedTrip.reviewedAt,
        rejectionReason: reviewedTrip.rejectionReason ?? null,
      },
    });
  }

  const existing = await prisma.request.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!existing) {
    return NextResponse.json(
      { error: "Waiting-list request not found." },
      { status: 404 },
    );
  }
  if (existing.status !== "waiting_list") {
    return NextResponse.json(
      { error: "This request has already been decided." },
      { status: 409 },
    );
  }
  if (
    await prisma.trip.findFirst({
      where: { requestId: id, status: "private_ride_offered" },
      select: { id: true },
    })
  ) {
    return NextResponse.json(
      {
        errorCode: "PRIVATE_RIDE_RESPONSE_PENDING",
        error:
          "Wait for the passenger to respond to the private-ride offer before reviewing this request.",
      },
      { status: 409 },
    );
  }

  if (parsed.value.action === "approve") {
    const trips = await prisma.trip.findMany({
      where: { requestId: id },
      select: { date: true, pickupTime: true, arrivalTime: true },
    });
    if (hasPastWaitingListTrip(trips, getCairoNowParts())) {
      return NextResponse.json(
        {
          errorCode: "WAITING_LIST_TRIP_IN_PAST",
          error: "This request includes a trip whose pickup time has already passed.",
        },
        { status: 409 },
      );
    }
  }

  const reviewedAt = new Date();
  const action = parsed.value.action;
  let reviewedRequest: ReviewedRequest | null = null;

  try {
    reviewedRequest = await withTx(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
          FROM public.requests
         WHERE id = ${id}
           FOR UPDATE
      `;

      const pendingOfferTrip = await tx.trip.findFirst({
        where: { requestId: id, status: "private_ride_offered" },
        select: { id: true },
      });
      if (pendingOfferTrip) {
        throw new Error(PRIVATE_RIDE_RESPONSE_PENDING);
      }

      const claim = await tx.request.updateMany({
        where: { id, status: "waiting_list" },
        data: {
          status: action === "approve" ? "submitted" : "rejected",
          reviewedById: auth.userId,
          reviewedAt,
          ...(action === "approve"
            ? {
                paymentStatus: "paid",
                paidAt: reviewedAt,
                amountMinor: BigInt(0),
              }
            : {
                rejectionReason: parsed.value.reason ?? null,
              }),
        },
      });

      if (claim.count !== 1) throw new Error(WAITING_LIST_CONFLICT);

      if (action === "approve") {
        await tx.trip.updateMany({
          where: { requestId: id, status: "pending_payment" },
          data: {
            status: "submitted",
            paymentStatus: "paid",
            paidAt: reviewedAt,
            priceMinor: BigInt(0),
            basePriceMinor: BigInt(0),
          },
        });
      } else {
        const cancellationReason = parsed.value.reason || "Rejected by admin";
        await tx.trip.updateMany({
          where: { requestId: id, status: "pending_payment" },
          data: {
            status: "cancelled",
            cancelledBy: "admin_rejected",
            cancelReason: cancellationReason,
            cancellation: {
              cancelledAt: reviewedAt.toISOString(),
              tierLabel: "admin_rejected",
              refundPercent: 0,
              penaltyPercent: 0,
              refundAmount: 0,
              retainedAmount: 0,
              refundStatus: "none",
              reason: cancellationReason,
            } satisfies Prisma.InputJsonValue,
          },
        });

        await releasePromoForRequest(id, { tx });
      }

      return tx.request.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          status: true,
          reviewedById: true,
          reviewedAt: true,
          rejectionReason: true,
          trips: {
            select: { id: true },
            orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
            take: 1,
          },
        },
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === PRIVATE_RIDE_RESPONSE_PENDING
    ) {
      return NextResponse.json(
        {
          errorCode: "PRIVATE_RIDE_RESPONSE_PENDING",
          error:
            "Wait for the passenger to respond to the private-ride offer before reviewing this request.",
        },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === WAITING_LIST_CONFLICT) {
      const current = await prisma.request.findUnique({
        where: { id },
        select: { status: true },
      });
      return NextResponse.json(
        {
          error: current
            ? "This request has already been decided."
            : "Waiting-list request not found.",
        },
        { status: current ? 409 : 404 },
      );
    }
    console.error(`[Admin waiting list] Failed to ${action} request ${id}:`, error);
    return NextResponse.json(
      { error: "Could not update the waiting-list request." },
      { status: 500 },
    );
  }

  if (!reviewedRequest) {
    return NextResponse.json(
      { error: "Waiting-list request was not updated." },
      { status: 500 },
    );
  }

  try {
    const passengerId = String(reviewedRequest.userId);
    const representativeTripId = reviewedRequest.trips[0]?.id ?? "";
    if (!representativeTripId) {
      throw new Error("Request has no Trip to use for its notification link.");
    }
    const notification =
      action === "approve"
        ? buildWaitingListApprovedNotification(
            passengerId,
            id,
            representativeTripId,
          )
        : buildWaitingListRejectedNotification(
            passengerId,
            id,
            representativeTripId,
            parsed.value.reason,
          );
    await createNotification(notification);
  } catch (error) {
    console.error(`[Admin waiting list] Notification failed for request ${id}:`, error);
  }

  return NextResponse.json({
    data: {
      id: reviewedRequest.id,
      status: reviewedRequest.status,
      reviewedBy: String(reviewedRequest.reviewedById ?? auth.userId),
      reviewedAt: reviewedRequest.reviewedAt,
      rejectionReason: reviewedRequest.rejectionReason ?? null,
    },
  });
}
