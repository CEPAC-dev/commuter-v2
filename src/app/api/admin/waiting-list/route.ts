import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { getCairoNowParts } from "@/lib/cancellationPolicy";
import {
  countWaitingListRows,
  hasPastWaitingListTrip,
  mapWaitingListRequest,
  mapWaitingListTrip,
  paginateWaitingListRows,
  type WaitingListPassengerRecord,
  type WaitingListRequestRecord,
  type WaitingListTripRecord,
} from "@/lib/admin/waitingList";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { searchParams } = new URL(req.url);
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const requestedLimit = Number(searchParams.get("limit") ?? "20");
  const page =
    Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const limit =
    Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 50)
      : 20;

  const fetchLimit = page * limit;
  const [requestRows, standaloneTripRows, requestCount, tripCount] =
    await Promise.all([
      prisma.request.findMany({
        where: { status: "waiting_list" },
        select: {
          id: true,
          userId: true,
          dates: true,
          amountMinor: true,
          note: true,
          createdAt: true,
          user: {
            select: { name: true, phone: true, email: true },
          },
          trips: {
            select: { id: true },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: fetchLimit,
      }),
      prisma.trip.findMany({
        where: { status: "waiting_list", requestId: null },
        select: {
          id: true,
          userId: true,
          requestId: true,
          date: true,
          pickupAddress: true,
          pickupLat: true,
          pickupLng: true,
          dropoffAddress: true,
          dropoffLat: true,
          dropoffLng: true,
          pickupTime: true,
          arrivalTime: true,
          vehicleType: true,
          numberOfPassengers: true,
          priceMinor: true,
          appliedPromoCodeId: true,
          note: true,
          createdAt: true,
          status: true,
          user: {
            select: { name: true, phone: true, email: true },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: fetchLimit,
      }),
      prisma.request.count({ where: { status: "waiting_list" } }),
      prisma.trip.count({ where: { status: "waiting_list", requestId: null } }),
    ]);

  const requests = requestRows.map((request) => ({
    _id: request.id,
    userId: request.user
      ? ({
          name: request.user.name,
          phone: request.user.phone,
          email: request.user.email ?? undefined,
        } satisfies WaitingListPassengerRecord)
      : null,
    dates: request.dates,
    amountEgp: fromMinor(request.amountMinor),
    note: request.note,
    tripIds: request.trips.map((t) => t.id),
    createdAt: request.createdAt,
  }));

  const standaloneTrips = standaloneTripRows.map((trip) => ({
    _id: trip.id,
    userId: trip.user
      ? ({
          name: trip.user.name,
          phone: trip.user.phone,
          email: trip.user.email ?? undefined,
        } satisfies WaitingListPassengerRecord)
      : null,
    requestId: trip.requestId,
    date: trip.date,
    pickup: {
      address: trip.pickupAddress,
      lat: trip.pickupLat,
      lng: trip.pickupLng,
    },
    dropoff: {
      address: trip.dropoffAddress,
      lat: trip.dropoffLat,
      lng: trip.dropoffLng,
    },
    pickupTime: trip.pickupTime,
    arrivalTime: trip.arrivalTime,
    vehicleType: trip.vehicleType,
    numberOfPassengers: trip.numberOfPassengers,
    priceEgp: fromMinor(trip.priceMinor),
    appliedPromoCode: trip.appliedPromoCodeId,
    note: trip.note ?? undefined,
    createdAt: trip.createdAt,
    status: trip.status,
  }));

  const rows = [
    ...requests.map((request) => ({
      kind: "request" as const,
      record: request,
    })),
    ...standaloneTrips.map((trip) => ({
      kind: "trip" as const,
      record: trip,
    })),
  ];
  const selectedRows = paginateWaitingListRows(rows, page, limit);
  const selectedRequestIds = selectedRows
    .filter((row) => row.kind === "request")
    .map((row) => row.record._id);

  const legacyTripRows = selectedRequestIds.length
    ? await prisma.trip.findMany({
        where: {
          requestId: { in: selectedRequestIds },
          status: { not: "cancelled" },
        },
        select: {
          id: true,
          requestId: true,
          date: true,
          pickupAddress: true,
          pickupLat: true,
          pickupLng: true,
          dropoffAddress: true,
          dropoffLat: true,
          dropoffLng: true,
          pickupTime: true,
          arrivalTime: true,
          vehicleType: true,
          numberOfPassengers: true,
          preferedGender: true,
          priceMinor: true,
          appliedPromoCodeId: true,
          status: true,
        },
        orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
      })
    : [];

  const legacyTrips = legacyTripRows.map((trip) => ({
    _id: trip.id,
    requestId: trip.requestId,
    date: trip.date,
    pickup: {
      address: trip.pickupAddress,
      lat: trip.pickupLat,
      lng: trip.pickupLng,
    },
    dropoff: {
      address: trip.dropoffAddress,
      lat: trip.dropoffLat,
      lng: trip.dropoffLng,
    },
    pickupTime: trip.pickupTime,
    arrivalTime: trip.arrivalTime,
    vehicleType: trip.vehicleType,
    numberOfPassengers: trip.numberOfPassengers,
    preferedGender: trip.preferedGender,
    priceEgp: fromMinor(trip.priceMinor),
    appliedPromoCode: trip.appliedPromoCodeId,
    status: trip.status,
  }));

  const promoIds = [
    ...new Set(
      [
        ...legacyTrips.map((trip) => trip.appliedPromoCode),
        ...selectedRows
          .filter((row) => row.kind === "trip")
          .map((row) => row.record.appliedPromoCode),
      ].filter(
        (promoId): promoId is string =>
          typeof promoId === "string" && isValidEntityId(promoId),
      ),
    ),
  ];

  const promoCodes = promoIds.length
    ? await prisma.promoCode.findMany({
        where: { id: { in: promoIds } },
        select: { id: true, code: true },
      })
    : [];
  const promoCodeById = new Map(
    promoCodes.map((promo) => [promo.id, promo.code]),
  );

  const tripsByRequest = new Map<string, WaitingListTripRecord[]>();
  for (const trip of legacyTrips) {
    const requestId = String(trip.requestId);
    const groupedTrips = tripsByRequest.get(requestId) ?? [];
    groupedTrips.push(trip);
    tripsByRequest.set(requestId, groupedTrips);
  }

  const cairoNow = getCairoNowParts();
  const data = selectedRows.map((row) => {
    if (row.kind === "trip") {
      const trip = row.record as WaitingListTripRecord & {
        createdAt: Date | string;
      };
      const promoCode = trip.appliedPromoCode
        ? promoCodeById.get(String(trip.appliedPromoCode))
        : undefined;
      return mapWaitingListTrip({
        trip,
        passenger: trip.userId as WaitingListPassengerRecord | null,
        promoCodes: promoCode ? [promoCode] : [],
        hasPastTrip: hasPastWaitingListTrip(
          [{ date: trip.date, pickupTime: trip.pickupTime }],
          cairoNow,
        ),
      });
    }

    const request = row.record as WaitingListRequestRecord & {
      userId: WaitingListPassengerRecord | null;
    };
    const requestTrips = tripsByRequest.get(String(request._id)) ?? [];
    const requestPromoCodes = Array.from(
      new Set(
        requestTrips
          .map((trip) => {
            const promoId = trip.appliedPromoCode;
            return promoId ? promoCodeById.get(String(promoId)) : undefined;
          })
          .filter((code): code is string => Boolean(code)),
      ),
    );
    return mapWaitingListRequest({
      request,
      passenger: request.userId,
      trips: requestTrips,
      promoCodes: requestPromoCodes,
      hasPastTrip: hasPastWaitingListTrip(
        requestTrips as { date: string; pickupTime: string }[],
        cairoNow,
      ),
    });
  });
  const total = countWaitingListRows(requestCount, tripCount);

  return NextResponse.json({
    data,
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}
