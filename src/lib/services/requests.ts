import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { findTripDtos } from "@/lib/repositories/booking.repo";
import { getOrCreateWallet } from "@/lib/wallet/wallet";
import type {
  BookingRow,
  BookingStatus,
  BookingTripRow,
  PaymentStatus,
} from "@/types/booking";
import type { GeoPoint, StationSelection } from "@/types/geo";
import {
  expireDueTripDates,
  expireStandaloneTrips,
} from "@/lib/services/standaloneTripExpiry";
import { releasePromoForRequest } from "@/lib/promoCode";
import { getCairoNowParts } from "@/lib/cancellationPolicy";
import { hasPastTrip as hasPastPickupTime } from "@/lib/admin/waitingList";

const EXPIRY_MS = 2 * 60 * 60 * 1000;
const UNPAID_STATUSES = ["pending", "failed"];

async function expireRequestById(
  requestId: string,
  userId: string,
  cutoff: Date,
): Promise<void> {
  await withTx(async (tx) => {
    const updated = await tx.request.updateMany({
      where: {
        id: requestId,
        userId,
        status: "pending_payment",
        paymentStatus: { in: UNPAID_STATUSES },
        createdAt: { lte: cutoff },
      },
      data: { status: "time_out", paymentStatus: "expired" },
    });
    if (updated.count !== 1) return;

    await tx.trip.updateMany({
      where: {
        requestId,
        status: "pending_payment",
        paymentStatus: { in: UNPAID_STATUSES },
        rideId: null,
      },
      data: { status: "time_out", paymentStatus: "expired" },
    });
    await releasePromoForRequest(requestId, { tx });
  });
}

export async function expireStaleForUser(userId: string): Promise<void> {
  if (!isValidEntityId(userId)) return;

  const cutoff = new Date(Date.now() - EXPIRY_MS);
  const expiringRequests = await prisma.request.findMany({
    where: {
      userId,
      status: "pending_payment",
      paymentStatus: { in: UNPAID_STATUSES },
      createdAt: { lte: cutoff },
    },
    select: { id: true },
  });

  for (const { id: requestId } of expiringRequests) {
    await expireRequestById(requestId, userId, cutoff);
  }
  await expireStandaloneTrips(userId);
  await expireDueTripDates(userId);
}

export async function expireStaleRequest(
  requestId: string,
  userId: string,
): Promise<void> {
  if (!isValidEntityId(userId)) return;
  await expireStandaloneTrips(userId);
  await expireDueTripDates(userId);

  if (!isValidEntityId(requestId)) return;
  const cutoff = new Date(Date.now() - EXPIRY_MS);
  await expireRequestById(requestId, userId, cutoff);
}

export interface ListUserRequestsOptions {
  page: number;
  pageSize?: number;
  paymentStatus?: PaymentStatus;
  status?: BookingStatus;
}

export async function listUserRequests(
  userId: string,
  { page, pageSize = 8, paymentStatus, status }: ListUserRequestsOptions,
): Promise<{ rows: BookingRow[]; total: number; page: number }> {
  const where: Prisma.RequestWhereInput = {
    userId,
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(status ? { status } : {}),
  };

  const [total, rawList] = await Promise.all([
    prisma.request.count({ where }),
    prisma.request.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const requestIds = rawList.map((request) => request.id);
  const firstDateByRequest = new Map<string, string>(
    rawList.map((request) => [request.id, (request.dates ?? [])[0] ?? ""]),
  );
  const tripDocs = requestIds.length
    ? await prisma.trip.findMany({
        where: { requestId: { in: requestIds } },
        orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
        select: {
          requestId: true,
          date: true,
          cycleIndex: true,
          vehicleType: true,
          pickupAddress: true,
          pickupLat: true,
          pickupLng: true,
          dropoffAddress: true,
          dropoffLat: true,
          dropoffLng: true,
          pickupTime: true,
          arrivalTime: true,
          priceMinor: true,
        },
      })
    : [];

  const nowCairo = getCairoNowParts();
  const pastTripByRequest = new Map<string, boolean>();
  for (const trip of tripDocs) {
    if (!trip.requestId) continue;
    if (
      hasPastPickupTime(
        [{ date: trip.date, pickupTime: trip.pickupTime }],
        nowCairo,
      )
    ) {
      pastTripByRequest.set(trip.requestId, true);
    }
  }

  const tripsByRequest = new Map<string, BookingTripRow[]>();
  for (const trip of tripDocs) {
    if (!trip.requestId) continue;
    if (trip.date !== firstDateByRequest.get(trip.requestId)) continue;
    if (!tripsByRequest.has(trip.requestId)) {
      tripsByRequest.set(trip.requestId, []);
    }
    tripsByRequest.get(trip.requestId)!.push({
      vehicleType: trip.vehicleType,
      pickupAddress: trip.pickupAddress || "—",
      dropoffAddress: trip.dropoffAddress || "—",
      pickup: Number.isFinite(trip.pickupLat)
        ? { lat: trip.pickupLat, lng: trip.pickupLng }
        : null,
      dropoff: Number.isFinite(trip.dropoffLat)
        ? { lat: trip.dropoffLat, lng: trip.dropoffLng }
        : null,
      pickupTime: trip.pickupTime,
      arrivalTime: trip.arrivalTime,
      priceEgp: fromMinor(trip.priceMinor),
    });
  }

  return {
    total,
    page,
    rows: rawList.map((request) => {
      const reqStatus = (request.status as BookingStatus) ?? "pending_payment";
      return {
        id: request.id,
        dates: request.dates ?? [],
        amountEgp: fromMinor(request.amountMinor),
        paymentStatus: (request.paymentStatus as PaymentStatus) ?? "pending",
        status: reqStatus,
        rejectionReason: request.rejectionReason ?? null,
        reviewedAt: request.reviewedAt
          ? request.reviewedAt.toISOString()
          : null,
        ...(reqStatus === "approved"
          ? { hasPastTrip: pastTripByRequest.get(request.id) ?? false }
          : {}),
        createdAt: request.createdAt.toISOString(),
        trips: tripsByRequest.get(request.id) ?? [],
      };
    }),
  };
}

export interface RequestTripDetail {
  date: string;
  cycleIndex: number;
  pickup: GeoPoint;
  dropoff: GeoPoint;
  vehicleType: string;
  rideType: string;
  arrivalTime: string;
  pickupTime: string;
  distanceKm: number;
  durationMinutes: number;
  priceEgp: number;
  extraPassengers: number;
  pickupStation?: StationSelection;
  dropoffStation?: StationSelection;
  walkingMinToStation?: number;
  walkingMinFromStation?: number;
}

export interface UserRequestDetail {
  request: {
    id: string;
    dates: string[];
    amountEgp: number;
    paymentStatus: PaymentStatus;
    status: BookingStatus;
    rejectionReason: string | null;
    reviewedAt: string | null;
    hasPastTrip?: boolean;
    createdAt: string;
  };
  trips: RequestTripDetail[];
  walletBalance: number;
}

export async function getUserRequest(
  userId: string,
  requestId: string,
): Promise<UserRequestDetail | null> {
  if (!isValidEntityId(requestId) || !isValidEntityId(userId)) return null;

  const [request, tripDtos, wallet] = await Promise.all([
    prisma.request.findFirst({ where: { id: requestId, userId } }),
    findTripDtos(
      { requestId, userId },
      { orderBy: [{ date: "asc" }, { cycleIndex: "asc" }] },
    ),
    getOrCreateWallet(userId),
  ]);

  if (!request) return null;

  const status = (request.status as BookingStatus) ?? "pending_payment";
  const nowCairo = getCairoNowParts();
  const hasPastTrip =
    status === "approved" &&
    hasPastPickupTime(
      tripDtos.map((trip) => ({
        date: trip.date,
        pickupTime: trip.pickupTime,
      })),
      nowCairo,
    );

  const trips: RequestTripDetail[] = tripDtos.map((dto) => ({
    ...dto,
    pickupStation: (dto.pickupStation as StationSelection | null) ?? undefined,
    dropoffStation:
      (dto.dropoffStation as StationSelection | null) ?? undefined,
    walkingMinToStation: dto.walkingMinToStation ?? undefined,
    walkingMinFromStation: dto.walkingMinFromStation ?? undefined,
  }));

  return {
    request: {
      id: request.id,
      dates: request.dates ?? [],
      amountEgp: fromMinor(request.amountMinor),
      paymentStatus: (request.paymentStatus as PaymentStatus) ?? "pending",
      status,
      rejectionReason: request.rejectionReason ?? null,
      reviewedAt: request.reviewedAt ? request.reviewedAt.toISOString() : null,
      ...(status === "approved" ? { hasPastTrip } : {}),
      createdAt: request.createdAt.toISOString(),
    },
    trips,
    walletBalance: wallet.balanceEgp ?? 0,
  };
}
