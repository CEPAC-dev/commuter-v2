import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { mapTripToDto, tripInclude } from "@/lib/repositories/booking.repo";
import {
  serializePrivateRideOffer,
  type PrivateRideOffer,
} from "@/lib/privateRideOffer";
import {
  canPassengerSeeDriverPhone,
  serializePassengerAssignedDriver,
} from "@/lib/driverPhoneVisibility";
import type {
  BookingStatus,
  PaymentStatus,
  RideDetailView,
  TripListRow,
  TripStatus,
} from "@/types/booking";
import type { GeoPoint, StationSelection } from "@/types/geo";
import { getCairoNowParts, hasPastPickup } from "@/lib/time/cairoTime";

type DbClient = TxClient | typeof prisma;

function resolveDb(candidate?: unknown): DbClient {
  if (
    candidate &&
    typeof candidate === "object" &&
    "$queryRaw" in candidate &&
    "user" in candidate
  ) {
    return candidate as TxClient;
  }
  return prisma;
}

export interface StationOption extends StationSelection {
  distanceKm: number;
  walkingMin: number;
}

export interface AssignedDriver {
  name?: string;
  phone?: string;
  profilePic?: string;
  profilePicture?: string;
  carBrand?: string;
  carModel?: string;
  carType?: string;
  modelYear?: string;
  vehicleColor?: string;
  carColor?: string;
  carCapacity?: number;
  carImage?: string;
  plate?: string;
  plateChar1?: string;
  plateChar2?: string;
  plateChar3?: string;
  plateDigits?: string;
}

export interface DriverSummarySnapshot {
  name?: string;
  phone?: string;
  gender?: string;
  carBrand?: string;
  carModel?: string;
  carType?: string;
  modelYear?: string;
  vehicleColor?: string;
  carCapacity?: number;
  profilePicture?: string;
  carImage?: string;
  plateChar1?: string;
  plateChar2?: string;
  plateChar3?: string;
  plateDigits?: string;
}

export async function getDriverSummaryByUserNumber(
  userNumber: number | string,
  txOrSession?: TxClient | unknown,
): Promise<DriverSummarySnapshot | null> {
  const normalizedUserNumber = Number(userNumber);
  if (!Number.isFinite(normalizedUserNumber)) return null;

  const db = resolveDb(txOrSession);
  const user = await db.user.findUnique({
    where: { userNumber: normalizedUserNumber },
    select: { id: true, name: true, phone: true },
  });

  if (!user) return null;

  const driver = await db.driver.findUnique({
    where: { userId: user.id },
    select: {
      gender: true,
      carBrand: true,
      carModel: true,
      carType: true,
      modelYear: true,
      vehicleColor: true,
      carCapacity: true,
      docProfilePic: true,
      docCarImage: true,
      plateChar1: true,
      plateChar2: true,
      plateChar3: true,
      plateDigits: true,
    },
  });

  return {
    name: user.name,
    phone: user.phone,
    gender: driver?.gender ?? undefined,
    carBrand: driver?.carBrand ?? undefined,
    carModel: driver?.carModel ?? undefined,
    carType: driver?.carType ?? undefined,
    modelYear: driver?.modelYear ? String(driver.modelYear) : undefined,
    vehicleColor: driver?.vehicleColor ?? undefined,
    carCapacity: driver?.carCapacity ?? undefined,
    profilePicture: driver?.docProfilePic ?? undefined,
    carImage: driver?.docCarImage ?? undefined,
    plateChar1: driver?.plateChar1 ?? undefined,
    plateChar2: driver?.plateChar2 ?? undefined,
    plateChar3: driver?.plateChar3 ?? undefined,
    plateDigits: driver?.plateDigits ?? undefined,
  };
}

/**
 * Fetch assignedDriver data from User and Driver rows using driverId.
 * Combines user info (name, phone) with driver info (car details, documents).
 */
export async function buildAssignedDriver(
  driverId: unknown,
  txOrSession?: TxClient | unknown,
): Promise<AssignedDriver | null> {
  const id = driverId ? String(driverId) : "";
  if (!isValidEntityId(id)) return null;

  const db = resolveDb(txOrSession);
  const [user, driver] = await Promise.all([
    db.user.findUnique({
      where: { id },
      select: { name: true, phone: true },
    }),
    db.driver.findUnique({
      where: { userId: id },
      select: {
        carBrand: true,
        carModel: true,
        modelYear: true,
        vehicleColor: true,
        plateChar1: true,
        plateChar2: true,
        plateChar3: true,
        plateDigits: true,
        docProfilePic: true,
      },
    }),
  ]);

  if (!user) return null;

  const plate =
    driver &&
    driver.plateChar1 &&
    driver.plateChar2 &&
    driver.plateChar3 &&
    driver.plateDigits
      ? `${driver.plateChar1} ${driver.plateChar2} ${driver.plateChar3} ${driver.plateDigits}`
      : undefined;

  return {
    name: user.name,
    phone: user.phone,
    profilePic: driver?.docProfilePic ?? undefined,
    carBrand: driver?.carBrand ?? undefined,
    carModel: driver?.carModel ?? undefined,
    modelYear: driver?.modelYear ? String(driver.modelYear) : undefined,
    vehicleColor: driver?.vehicleColor ?? undefined,
    carColor: driver?.vehicleColor ?? undefined,
    plate,
  };
}

type StatusGroup = "pending_payment" | "upcoming" | "ongoing" | "previous";

const STATUS_GROUPS = {
  pending_payment: [
    "pending_payment",
    "private_ride_offered",
    "waiting_list",
    "approved",
  ],
  upcoming: ["submitted", "confirmed", "matched", "nomatch"],
  ongoing: ["active", "pickup_in_progress", "matched"],
  previous: ["completed", "no_show", "cancelled", "time_out", "nomatch"],
} satisfies Record<StatusGroup, TripStatus[]>;

export interface ListUserTripsOptions {
  page: number;
  pageSize?: number;
  groupByRequest?: boolean;
  fetchAll?: boolean;
  tripNumber?: number;
  paymentStatus?: PaymentStatus;
  vehicleType?: string;
  statusGroup?: StatusGroup;
  dateFrom?: string;
  dateTo?: string;
}

function parseAssignedDriverJson(
  value: Prisma.JsonValue | null | undefined,
): AssignedDriver | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as unknown as AssignedDriver;
}

function parseCancellationJson(
  value: Prisma.JsonValue | null | undefined,
): { refundStatus?: string; refundAmount?: number; reason?: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as unknown as {
    refundStatus?: string;
    refundAmount?: number;
    reason?: string;
  };
}

function parsePrivateRideOfferJson(
  value: Prisma.JsonValue | null | undefined,
): PrivateRideOffer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as unknown as PrivateRideOffer;
}

function parseGeoPointJson(
  value: unknown,
): GeoPoint | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.lat !== "number" || typeof obj.lng !== "number") return null;
  return {
    address: typeof obj.address === "string" ? obj.address : "",
    lat: obj.lat,
    lng: obj.lng,
  };
}

function buildPrismaHistoryTripWhere(
  userId: string,
  filters: { tripNumber?: number | null; from?: string; to?: string },
): Prisma.TripWhereInput {
  const where: Prisma.TripWhereInput = { userId };
  if (filters.tripNumber != null) where.tripNumber = filters.tripNumber;
  if (filters.from || filters.to) {
    where.date = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    };
  }
  return where;
}

export async function listDriverTrips(
  driverId: string,
  options: ListUserTripsOptions,
): Promise<{ rows: TripListRow[]; total: number; page: number }> {
  const {
    page,
    pageSize = 12,
    paymentStatus,
    vehicleType,
    statusGroup,
    dateFrom,
    dateTo,
  } = options;

  const where: Prisma.TripWhereInput = { driverId };
  if (paymentStatus) where.paymentStatus = paymentStatus;
  if (vehicleType) where.vehicleType = vehicleType;
  if (statusGroup && STATUS_GROUPS[statusGroup]) {
    where.status = { in: [...STATUS_GROUPS[statusGroup]] };
  }
  if (dateFrom || dateTo) {
    where.date = {
      ...(dateFrom ? { gte: dateFrom } : {}),
      lte: dateTo || dateFrom!,
    };
  }

  const [total, rawTrips] = await Promise.all([
    prisma.trip.count({ where }),
    prisma.trip.findMany({
      where,
      orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const driverIds = Array.from(
    new Set(
      rawTrips
        .map((trip) => trip.driverId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const assignedDriverEntries = await Promise.all(
    driverIds.map(
      async (dId) => [dId, await buildAssignedDriver(dId)] as const,
    ),
  );
  const assignedDriverById = new Map(
    assignedDriverEntries
      .filter(([, assignedDriver]) => Boolean(assignedDriver))
      .map(([dId, assignedDriver]) => [dId, assignedDriver]),
  );

  const requestIds = Array.from(
    new Set(
      rawTrips.flatMap((trip) => (trip.requestId ? [trip.requestId] : [])),
    ),
  );
  const requests = requestIds.length
    ? await prisma.request.findMany({
        where: { id: { in: requestIds } },
        select: { id: true, amountMinor: true },
      })
    : [];
  const amountByRequestId = new Map(
    requests.map((r) => [r.id, fromMinor(r.amountMinor)]),
  );

  return {
    total,
    page,
    rows: rawTrips.map((trip) => {
      const priceEgp = fromMinor(trip.priceMinor);
      const snapshotDriver = parseAssignedDriverJson(trip.assignedDriver);
      return {
        id: trip.id,
        tripNumber: trip.tripNumber,
        requestId: trip.requestId ?? trip.id,
        isStandalone: trip.requestId == null,
        date: trip.date,
        paymentStatus: (trip.paymentStatus as PaymentStatus) ?? "pending",
        status: (trip.status as TripStatus) ?? "pending_payment",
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
        priceEgp,
        distanceKm: trip.distanceKm,
        durationMinutes: trip.durationMinutes,
        bookingAmountEgp:
          (trip.requestId
            ? amountByRequestId.get(trip.requestId)
            : undefined) ?? priceEgp,
        createdAt: trip.createdAt.toISOString(),
        assignedDriver: trip.driverId
          ? (snapshotDriver ?? assignedDriverById.get(trip.driverId) ?? null)
          : snapshotDriver,
      };
    }),
  };
}

export async function listUserTrips(
  userId: string,
  {
    page,
    pageSize = 12,
    groupByRequest = false,
    fetchAll = false,
    tripNumber,
    paymentStatus,
    vehicleType,
    statusGroup,
    dateFrom,
    dateTo,
  }: ListUserTripsOptions,
): Promise<{
  rows: TripListRow[];
  total: number;
  page: number;
  totalRequests?: number;
}> {
  const tripWhere: Prisma.TripWhereInput = buildPrismaHistoryTripWhere(userId, {
    tripNumber,
    from: groupByRequest && tripNumber != null ? undefined : dateFrom,
    to: groupByRequest && tripNumber != null ? undefined : dateTo,
  });
  if (paymentStatus) tripWhere.paymentStatus = paymentStatus;
  if (vehicleType) tripWhere.vehicleType = vehicleType;
  if (statusGroup && STATUS_GROUPS[statusGroup]) {
    tripWhere.status = { in: [...STATUS_GROUPS[statusGroup]] };
  }

  let total: number;
  let totalRequests: number | undefined;
  let rawTrips: Awaited<ReturnType<typeof prisma.trip.findMany>>;

  if (groupByRequest) {
    const [matchedTripCount, distinctRequestRows] = await Promise.all([
      prisma.trip.count({ where: tripWhere }),
      prisma.trip.findMany({
        where: { ...tripWhere, requestId: { not: null } },
        distinct: ["requestId"],
        select: { requestId: true },
      }),
    ]);
    total = matchedTripCount;
    let scopedRequestIds = distinctRequestRows
      .map((row) => row.requestId)
      .filter((id): id is string => id !== null);

    const standaloneWhere: Prisma.TripWhereInput = {
      ...tripWhere,
      requestId: null,
    };

    if (tripNumber != null && (dateFrom || dateTo)) {
      const dateWhere = buildPrismaHistoryTripWhere(userId, {
        from: dateFrom,
        to: dateTo,
      });
      const [dateRequestRows, dateStandaloneRows] = await Promise.all([
        prisma.trip.findMany({
          where: { ...dateWhere, requestId: { not: null } },
          distinct: ["requestId"],
          select: { requestId: true },
        }),
        prisma.trip.findMany({
          where: {
            AND: [dateWhere, tripWhere, { requestId: null }],
          },
          select: { id: true },
        }),
      ]);
      const dateRequestIdSet = new Set(
        dateRequestRows
          .map((row) => row.requestId)
          .filter((id): id is string => id !== null),
      );
      scopedRequestIds = scopedRequestIds.filter((reqId) =>
        dateRequestIdSet.has(reqId),
      );
      standaloneWhere.id = { in: dateStandaloneRows.map((row) => row.id) };
    }

    const candidateLimit = fetchAll ? undefined : page * pageSize;
    const [requestCandidates, standaloneCandidates, standaloneCount] =
      await Promise.all([
        scopedRequestIds.length
          ? prisma.request.findMany({
              where: { id: { in: scopedRequestIds }, userId },
              select: { id: true, createdAt: true },
              orderBy: { createdAt: "desc" },
              ...(candidateLimit ? { take: candidateLimit } : {}),
            })
          : Promise.resolve([]),
        prisma.trip.findMany({
          where: standaloneWhere,
          select: { id: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          ...(candidateLimit ? { take: candidateLimit } : {}),
        }),
        prisma.trip.count({ where: standaloneWhere }),
      ]);

    const requestGroups = requestCandidates.map((request) => ({
      kind: "request" as const,
      id: request.id,
      createdAt: request.createdAt,
    }));
    const standaloneGroups = standaloneCandidates.map((trip) => ({
      kind: "trip" as const,
      id: trip.id,
      createdAt: trip.createdAt,
    }));
    const sortedGroups = [...requestGroups, ...standaloneGroups].sort(
      (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
    );
    const selectedGroups = fetchAll
      ? sortedGroups
      : sortedGroups.slice((page - 1) * pageSize, page * pageSize);
    const pageRequestIds = selectedGroups
      .filter((group) => group.kind === "request")
      .map((group) => group.id);
    const pageStandaloneIds = selectedGroups
      .filter((group) => group.kind === "trip")
      .map((group) => group.id);
    totalRequests = scopedRequestIds.length + standaloneCount;

    const selectedTripConditions: Prisma.TripWhereInput[] = [];
    if (pageRequestIds.length) {
      selectedTripConditions.push({ requestId: { in: pageRequestIds } });
    }
    if (pageStandaloneIds.length) {
      selectedTripConditions.push({
        id: { in: pageStandaloneIds },
        requestId: null,
      });
    }
    rawTrips = selectedTripConditions.length
      ? await prisma.trip.findMany({
          where: {
            userId,
            OR: selectedTripConditions,
          },
          orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
        })
      : [];
  } else {
    const [tripCount, trips] = await Promise.all([
      prisma.trip.count({ where: tripWhere }),
      prisma.trip.findMany({
        where: tripWhere,
        orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
        ...(!fetchAll
          ? { skip: (page - 1) * pageSize, take: pageSize }
          : {}),
      }),
    ]);
    total = tripCount;
    rawTrips = trips;
  }

  const driverIds = Array.from(
    new Set(
      rawTrips
        .map((trip) => trip.driverId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const assignedDriverEntries = await Promise.all(
    driverIds.map(
      async (dId) => [dId, await buildAssignedDriver(dId)] as const,
    ),
  );
  const assignedDriverById = new Map(
    assignedDriverEntries
      .filter(([, assignedDriver]) => Boolean(assignedDriver))
      .map(([dId, assignedDriver]) => [dId, assignedDriver]),
  );

  const rideIds = Array.from(
    new Set(
      rawTrips
        .map((trip) => trip.rideId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const rides = rideIds.length
    ? await prisma.ride.findMany({
        where: { id: { in: rideIds } },
        select: {
          id: true,
          driverId: true,
          status: true,
          passengers: { select: { tripId: true, status: true } },
        },
      })
    : [];
  const rideById = new Map(
    rides.map((ride) => [ride.id, { ...ride, _id: ride.id }]),
  );
  const currentRideDriverIds = Array.from(
    new Set(
      rides
        .map((ride) => ride.driverId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const currentDriverUsers = currentRideDriverIds.length
    ? await prisma.user.findMany({
        where: { id: { in: currentRideDriverIds } },
        select: { id: true, phone: true },
      })
    : [];
  const currentPhoneByDriverId = new Map(
    currentDriverUsers.map((driver) => [driver.id, driver.phone]),
  );

  const requestIds = Array.from(
    new Set(
      rawTrips.flatMap((trip) => (trip.requestId ? [trip.requestId] : [])),
    ),
  );
  const requests = requestIds.length
    ? await prisma.request.findMany({
        where: { id: { in: requestIds }, userId },
        select: {
          id: true,
          amountMinor: true,
          status: true,
          paymentStatus: true,
          rejectionReason: true,
          reviewedAt: true,
        },
      })
    : [];
  const amountByRequestId = new Map(
    requests.map((r) => [r.id, fromMinor(r.amountMinor)]),
  );
  const requestById = new Map(requests.map((request) => [request.id, request]));
  const requestTrips = requestIds.length
    ? await prisma.trip.findMany({
        where: { requestId: { in: requestIds } },
        select: { requestId: true, date: true, pickupTime: true },
      })
    : [];
  const nowCairo = getCairoNowParts();
  const hasPastTripByRequestId = new Map<string, boolean>();
  for (const trip of requestTrips) {
    if (!trip.requestId) continue;
    if (
      hasPastPickup(
        [{ date: trip.date, pickupTime: trip.pickupTime }],
        nowCairo,
      )
    ) {
      hasPastTripByRequestId.set(trip.requestId, true);
    }
  }

  const completedTripIds = rawTrips
    .filter((trip) => trip.status === "completed")
    .map((trip) => trip.id);
  const ratings = completedTripIds.length
    ? await prisma.rating.findMany({
        where: { tripId: { in: completedTripIds } },
        select: { tripId: true, driverRating: true, carRating: true },
      })
    : [];
  const ratingByTripId = new Map(
    ratings.map((r) => [
      r.tripId,
      { driverRating: r.driverRating, carRating: r.carRating },
    ]),
  );

  return {
    total,
    ...(totalRequests !== undefined ? { totalRequests } : {}),
    page,
    rows: rawTrips.map((trip) => {
      const requestId = trip.requestId ?? trip.id;
      const isStandalone = trip.requestId == null;
      const parentRequest = requestById.get(requestId);
      const priceEgp = fromMinor(trip.priceMinor);
      return {
        id: trip.id,
        tripNumber: trip.tripNumber,
        requestId,
        isStandalone,
        date: trip.date,
        paymentStatus: (trip.paymentStatus as PaymentStatus) ?? "pending",
        status: (trip.status as TripStatus) ?? "pending_payment",
        privateRideOffer: serializePrivateRideOffer(
          parsePrivateRideOfferJson(trip.privateRideOffer),
        ),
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
        priceEgp,
        distanceKm: trip.distanceKm,
        durationMinutes: trip.durationMinutes,
        bookingAmountEgp:
          (trip.requestId ? amountByRequestId.get(requestId) : undefined) ??
          priceEgp,
        parentRequestStatus: parentRequest?.status as BookingStatus | undefined,
        parentPaymentStatus: parentRequest?.paymentStatus as
          | PaymentStatus
          | undefined,
        rejectionReason: isStandalone
          ? (trip.rejectionReason ?? null)
          : (parentRequest?.rejectionReason ?? null),
        reviewedAt: isStandalone
          ? (trip.reviewedAt?.toISOString() ?? null)
          : (parentRequest?.reviewedAt?.toISOString() ?? null),
        hasPastTrip: trip.requestId
          ? (hasPastTripByRequestId.get(requestId) ?? false)
          : hasPastPickup(
              [{ date: trip.date, pickupTime: trip.pickupTime }],
              nowCairo,
            ),
        cancelledBy: trip.cancelledBy ?? undefined,
        cancelReason: trip.cancelReason ?? undefined,
        cancellation: parseCancellationJson(trip.cancellation),
        noShowReviewRequestedAt:
          trip.noShowReviewRequestedAt?.toISOString() ?? null,
        createdAt: trip.createdAt.toISOString(),
        assignedDriver: (() => {
          const driver = trip.driverId
            ? (assignedDriverById.get(trip.driverId) ?? null)
            : null;
          const ride = trip.rideId
            ? (rideById.get(trip.rideId) ?? null)
            : null;
          const visibility = canPassengerSeeDriverPhone({
            userId,
            trip: {
              _id: trip.id,
              userId: trip.userId,
              driverId: trip.driverId,
              rideId: trip.rideId,
              status: trip.status,
            },
            ride,
          });
          const currentPhone = ride?.driverId
            ? currentPhoneByDriverId.get(ride.driverId)
            : undefined;
          return (
            serializePassengerAssignedDriver(
              driver,
              visibility,
              currentPhone,
            ) ?? null
          );
        })(),
        rating: ratingByTripId.get(trip.id) ?? null,
      };
    }),
  };
}

export interface UserTripDetail {
  id: string;
  userId?: unknown;
  driverId?: unknown;
  tripNumber: number;
  requestId: string;
  isStandalone: boolean;
  otherTrips?: { id: string; date: string }[];
  requestAmountEgp?: number;
  paymentBreakdown?: { walletAmountEgp: number; gatewayAmountEgp: number } | null;
  parentRequestStatus?: BookingStatus;
  parentPaymentStatus?: PaymentStatus;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  hasPastTrip?: boolean;
  cancelledBy?: string;
  cancelReason?: string;
  cancellation?: {
    refundStatus?: string;
    refundAmount?: number;
    reason?: string;
  } | null;
  noShowReviewRequestedAt?: string | null;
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
  seatNumbers?: number[];
  walkingMinToStation?: number;
  walkingMinFromStation?: number;
  pickupStationOptions: StationOption[];
  dropoffStationOptions: StationOption[];
  passengers: {
    sameAsMain: boolean;
    pickup?: GeoPoint | null;
    dropoff?: GeoPoint | null;
  }[];
  numberOfPassengers: number;
  stops: {
    point: GeoPoint;
    alighting: number;
    boarding: number;
    waitingMinutes: number;
  }[];
  paymentStatus: PaymentStatus;
  status: string;
  privateRideOffer?: {
    vehicleType: "private_car" | "taxi_private";
    priceEgp: number;
    expiresAt?: string | null;
  } | null;
  createdAt: string;
  assignedDriver?: AssignedDriver | null;
  rideId?: string;
  rideDetails?: RideDetailView | null;
  rating?: { driverRating: number; carRating: number } | null;
}

export async function getDriverTrip(
  driverId: string,
  tripId: string,
): Promise<UserTripDetail | null> {
  if (!isValidEntityId(tripId) || !isValidEntityId(driverId)) return null;

  const row = await prisma.trip.findFirst({
    where: { id: tripId, driverId },
    include: tripInclude,
  });
  if (!row) return null;

  const dto = mapTripToDto(row);

  const [parentRequest, assignedDriver] = await Promise.all([
    row.requestId
      ? prisma.request.findUnique({
          where: { id: row.requestId },
          select: {
            amountMinor: true,
            status: true,
            paymentStatus: true,
            rejectionReason: true,
          },
        })
      : Promise.resolve(null),
    row.driverId ? buildAssignedDriver(row.driverId) : Promise.resolve(null),
  ]);

  return {
    ...dto,
    id: row.id,
    requestId: row.requestId ?? row.id,
    isStandalone: row.requestId == null,
    requestAmountEgp: parentRequest
      ? fromMinor(parentRequest.amountMinor)
      : dto.priceEgp,
    privateRideOffer: serializePrivateRideOffer(
      parsePrivateRideOfferJson(row.privateRideOffer),
    ),
    parentRequestStatus: parentRequest?.status as BookingStatus | undefined,
    parentPaymentStatus: parentRequest?.paymentStatus as
      | PaymentStatus
      | undefined,
    rejectionReason:
      (row.requestId ? parentRequest?.rejectionReason : row.rejectionReason) ??
      null,
    reviewedAt: row.requestId ? null : (row.reviewedAt?.toISOString() ?? null),
    noShowReviewRequestedAt:
      row.noShowReviewRequestedAt?.toISOString() ?? null,
    cancelledBy: row.cancelledBy ?? undefined,
    cancelReason: row.cancelReason ?? undefined,
    cancellation: parseCancellationJson(row.cancellation),
    pickupStation: (row.pickupStation as StationSelection | null) ?? undefined,
    dropoffStation:
      (row.dropoffStation as StationSelection | null) ?? undefined,
    walkingMinToStation: row.walkingMinToStation ?? undefined,
    walkingMinFromStation: row.walkingMinFromStation ?? undefined,
    pickupStationOptions: Array.isArray(row.pickupStationOptions)
      ? (row.pickupStationOptions as unknown as StationOption[])
      : [],
    dropoffStationOptions: Array.isArray(row.dropoffStationOptions)
      ? (row.dropoffStationOptions as unknown as StationOption[])
      : [],
    passengers: dto.passengers.map((p) => ({
      sameAsMain: p.sameAsMain,
      pickup: parseGeoPointJson(p.pickup),
      dropoff: parseGeoPointJson(p.dropoff),
    })),
    stops: dto.stops.map((s) => ({
      point: s.point,
      alighting: s.alighting,
      boarding: s.boarding,
      waitingMinutes: s.waitingMinutes,
    })),
    rideId: row.rideId ?? undefined,
    paymentStatus: (row.paymentStatus as PaymentStatus) ?? "pending",
    createdAt: row.createdAt.toISOString(),
    assignedDriver,
  };
}

export async function getUserTrip(
  userId: string,
  tripId: string,
  includeSiblingTrips = false,
): Promise<UserTripDetail | null> {
  if (!isValidEntityId(tripId) || !isValidEntityId(userId)) return null;

  const row = await prisma.trip.findFirst({
    where: { id: tripId, userId },
    include: tripInclude,
  });
  if (!row) return null;

  const dto = mapTripToDto(row);

  const [parentRequest, requestTrips, paymentRow, assignedDriver, rideForPhone] =
    await Promise.all([
      includeSiblingTrips && row.requestId
        ? prisma.request.findFirst({
            where: { id: row.requestId, userId },
            select: {
              amountMinor: true,
              status: true,
              paymentStatus: true,
              rejectionReason: true,
              reviewedAt: true,
            },
          })
        : Promise.resolve(null),
      includeSiblingTrips && row.requestId
        ? prisma.trip.findMany({
            where: { requestId: row.requestId, userId },
            select: {
              id: true,
              date: true,
              pickupTime: true,
              cycleIndex: true,
            },
            orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
          })
        : Promise.resolve([]),
      includeSiblingTrips
        ? prisma.payment.findFirst({
            where: { bookingId: row.requestId ?? row.id, userId },
            select: { walletAmountMinor: true, gatewayAmountMinor: true },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve(null),
      row.driverId ? buildAssignedDriver(row.driverId) : Promise.resolve(null),
      row.rideId
        ? prisma.ride.findUnique({
            where: { id: row.rideId },
            select: {
              id: true,
              driverId: true,
              status: true,
              passengers: { select: { tripId: true, status: true } },
            },
          })
        : Promise.resolve(null),
    ]);

  const paymentBreakdown = paymentRow
    ? {
        walletAmountEgp: fromMinor(paymentRow.walletAmountMinor),
        gatewayAmountEgp: fromMinor(paymentRow.gatewayAmountMinor),
      }
    : null;

  const nowCairo = getCairoNowParts();
  const hasPastTrip = row.requestId
    ? hasPastPickup(requestTrips, nowCairo)
    : hasPastPickup(
        [{ date: row.date, pickupTime: row.pickupTime }],
        nowCairo,
      );
  const otherTrips = requestTrips.filter(
    (requestTrip) => requestTrip.id !== row.id,
  );

  const currentDriver = rideForPhone?.driverId
    ? await prisma.user.findUnique({
        where: { id: rideForPhone.driverId },
        select: { phone: true },
      })
    : null;
  const passengerPhoneVisibility = canPassengerSeeDriverPhone({
    userId,
    trip: {
      _id: row.id,
      userId: row.userId,
      driverId: row.driverId,
      rideId: row.rideId,
      status: row.status,
    },
    ride: rideForPhone ? { ...rideForPhone, _id: rideForPhone.id } : null,
  });
  const passengerAssignedDriver = serializePassengerAssignedDriver(
    assignedDriver,
    passengerPhoneVisibility,
    currentDriver?.phone,
  );

  const { getRideById } = await import("./rideService");
  const [rideDetails, rating] = await Promise.all([
    row.rideId ? getRideById(row.rideId) : Promise.resolve(null),
    row.status === "completed"
      ? prisma.rating.findUnique({
          where: { tripId: row.id },
          select: { driverRating: true, carRating: true },
        })
      : Promise.resolve(null),
  ]);

  return {
    ...dto,
    id: row.id,
    requestId: row.requestId ?? row.id,
    isStandalone: row.requestId == null,
    requestAmountEgp: parentRequest
      ? fromMinor(parentRequest.amountMinor)
      : dto.priceEgp,
    paymentBreakdown,
    privateRideOffer: serializePrivateRideOffer(
      parsePrivateRideOfferJson(row.privateRideOffer),
    ),
    parentRequestStatus: parentRequest?.status as BookingStatus | undefined,
    parentPaymentStatus: parentRequest?.paymentStatus as
      | PaymentStatus
      | undefined,
    rejectionReason: row.requestId
      ? (parentRequest?.rejectionReason ?? null)
      : (row.rejectionReason ?? null),
    reviewedAt: row.requestId
      ? (parentRequest?.reviewedAt?.toISOString() ?? null)
      : (row.reviewedAt?.toISOString() ?? null),
    noShowReviewRequestedAt:
      row.noShowReviewRequestedAt?.toISOString() ?? null,
    hasPastTrip,
    otherTrips: otherTrips.map((otherTrip) => ({
      id: otherTrip.id,
      date: otherTrip.date,
    })),
    cancelledBy: row.cancelledBy ?? undefined,
    cancelReason: row.cancelReason ?? undefined,
    cancellation: parseCancellationJson(row.cancellation),
    pickupStation: (row.pickupStation as StationSelection | null) ?? undefined,
    dropoffStation:
      (row.dropoffStation as StationSelection | null) ?? undefined,
    walkingMinToStation: row.walkingMinToStation ?? undefined,
    walkingMinFromStation: row.walkingMinFromStation ?? undefined,
    pickupStationOptions: Array.isArray(row.pickupStationOptions)
      ? (row.pickupStationOptions as unknown as StationOption[])
      : [],
    dropoffStationOptions: Array.isArray(row.dropoffStationOptions)
      ? (row.dropoffStationOptions as unknown as StationOption[])
      : [],
    passengers: dto.passengers.map((p) => ({
      sameAsMain: p.sameAsMain,
      pickup: parseGeoPointJson(p.pickup),
      dropoff: parseGeoPointJson(p.dropoff),
    })),
    stops: dto.stops.map((s) => ({
      point: s.point,
      alighting: s.alighting,
      boarding: s.boarding,
      waitingMinutes: s.waitingMinutes,
    })),
    seatNumbers: row.seatNumbers ?? [],
    rideId: row.rideId ?? undefined,
    rideDetails,
    rating: rating
      ? { driverRating: rating.driverRating, carRating: rating.carRating }
      : null,
    paymentStatus: (row.paymentStatus as PaymentStatus) ?? "pending",
    createdAt: row.createdAt.toISOString(),
    assignedDriver: passengerAssignedDriver ?? null,
  };
}
