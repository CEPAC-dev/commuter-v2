import { Prisma, type RideType } from "@prisma/client";
import {
  lockOrCreateWallet,
  prisma,
  withTx,
  type TxClient,
} from "@/lib/db/prisma";
import {
  isValidEntityId,
  newEntityId,
  nextPublicNumber,
} from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  findRideDto,
  findRideDtos,
  findRideRow,
  isTransientTxConflict,
  mapRideToDto,
  rideInclude,
  setRideDriverOffer,
  type RideDto,
} from "@/lib/repositories/booking.repo";
import { computePenaltyApplication } from "@/lib/walletPenalty";
import { createNotification } from "@/lib/notifications/createNotification";
import { notifyRideCancellationPassengers } from "@/lib/notifications/rideIncident";
import { getEligibleDriverIds } from "@/lib/services/rideMatching";
import {
  getAdminSettings,
  getCancellationTier,
} from "@/lib/cancellationPolicy";
import { getDriverRideCancellationDecision } from "@/lib/rideCancellationAccess";
import { isRegionCode, type RegionCode } from "@/lib/config/regions";
import { NO_SHOW_MIN_WAIT_MINUTES } from "@/lib/noShowRules";
import { getAdminRideCancellationPlan } from "@/lib/rideIncidentAdminGuards";
import { fetchDirections } from "@/app/api/directions/route";
import type {
  RideDetailView,
  RideListRow,
  RidePassengerRow,
  RideStatus,
} from "@/types/booking";
import type { GeoPoint, StationSelection } from "@/types/geo";
import {
  getSharedRouteStopCounts,
  normalizeSharedRidePassengers,
} from "@/lib/services/sharedRideManifest";
import {
  assignMissingPassengerNumbers,
  getNextPassengerNumber,
} from "@/lib/passengerNumbers";
import { sanitizePickupPinFields } from "@/lib/pickupPinSafety";
import {
  getTripPassengerCount,
  isRideWithinCapacity,
} from "@/lib/rideCapacity";
import { countRidePassengers } from "@/lib/ridePassengerCount";
import {
  evaluateTripClaim,
  isTripClaimTransactionConflict,
  TripClaimConflictError,
} from "@/lib/matchingEndpointGuards";

type MatchResult = {
  availabilityId?: string | null;
  driverId?: string | null;
  regionCode?: RegionCode | null;
  date: string;
  vehicleType: string;
  rideType: string;
  startTime: string;
  endTime: string;
  passengers: Array<{
    tripId: string;
    userId?: string;
    pickup: GeoPoint;
    dropoff: GeoPoint;
    pickupOrder: number;
    dropoffOrder: number;
    numberOfPassengers: number;
    tripCost: number;
    priceEgp?: number;
    seatNumbers?: number[];
  }>;
  totalCost?: number;
  status?: string;
  seatsRemaining?: number;
  route?: unknown[]; // StopSchema-compatible array optional; if absent will be calculated
};

type UnknownRecord = Record<string, unknown>;

type RoutePassenger = {
  pickupOrder: number;
  dropoffOrder: number;
  numberOfPassengers?: number;
  pickup: GeoPoint;
  dropoff: GeoPoint;
  pickupStation?: StationSelection;
  dropoffStation?: StationSelection;
};

type RouteAccumulator = {
  point: GeoPoint;
  boarding: number;
  alighting: number;
  waitingMinutes: number;
};

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object"
    ? (value as UnknownRecord)
    : undefined;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asRideType(value: unknown): "private" | "shared" {
  return value === "shared" ? "shared" : "private";
}

function asRideStatus(value: unknown): RideStatus {
  return value === "confirmed" ||
    value === "active" ||
    value === "completed" ||
    value === "cancelled"
    ? value
    : "matched";
}

function recordArray(value: unknown): UnknownRecord[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is UnknownRecord =>
          entry !== null && typeof entry === "object",
      )
    : [];
}

function normalizeRouteCoordinates(
  value: unknown,
): Array<{ lat: number; lng: number }> {
  return recordArray(value).flatMap((point) =>
    typeof point.lat === "number" &&
    Number.isFinite(point.lat) &&
    typeof point.lng === "number" &&
    Number.isFinite(point.lng)
      ? [{ lat: point.lat, lng: point.lng }]
      : [],
  );
}

function normalizeRoutePayload(route: unknown[] = []): unknown[] {
  return route.map((stop) => {
    if (!stop || typeof stop !== "object") return stop;
    const routeStop = stop as UnknownRecord;
    const boardingValue = routeStop.boarding ?? routeStop.boardingNumber ?? 0;
    const alightingValue =
      routeStop.alighting ?? routeStop.alightingNumber ?? 0;
    return {
      ...routeStop,
      boardingNumber: Array.isArray(boardingValue)
        ? boardingValue.length
        : Number.isFinite(Number(boardingValue))
          ? Number(boardingValue)
          : 0,
      alightingNumber: Array.isArray(alightingValue)
        ? alightingValue.length
        : Number.isFinite(Number(alightingValue))
          ? Number(alightingValue)
          : 0,
      boarding: Array.isArray(routeStop.boarding) ? routeStop.boarding : [],
      alighting: Array.isArray(routeStop.alighting) ? routeStop.alighting : [],
      waitingMinutes: Number(routeStop.waitingMinutes ?? 0) || 0,
    };
  });
}

function buildRideStopRows(
  rideId: string,
  route: unknown[],
): Prisma.RideStopCreateManyInput[] {
  return normalizeRoutePayload(route).map((stop, idx) => {
    const s = asRecord(stop) ?? {};
    const pt = toGeoPoint(s.point) ?? { address: "", lat: 0, lng: 0 };
    return {
      id: newEntityId(),
      rideId,
      idx,
      pointAddress: pt.address,
      pointLat: pt.lat,
      pointLng: pt.lng,
      arrival: typeof s.arrival === "string" ? s.arrival : null,
      departure: typeof s.departure === "string" ? s.departure : null,
      waitingMinutes: asNumber(s.waitingMinutes, 0),
      boardingNumber: Math.trunc(asNumber(s.boardingNumber, 0)),
      alightingNumber: Math.trunc(asNumber(s.alightingNumber, 0)),
      boarding: (Array.isArray(s.boarding)
        ? s.boarding
        : []) as Prisma.InputJsonValue,
      alighting: (Array.isArray(s.alighting)
        ? s.alighting
        : []) as Prisma.InputJsonValue,
    };
  });
}

async function createRide(
  matchResult: MatchResult,
  tx?: TxClient,
): Promise<RideDto> {
  const preDb = tx ?? prisma;
  const driverIdStr = matchResult.driverId ? String(matchResult.driverId) : null;
  const availabilityIdStr = matchResult.availabilityId
    ? String(matchResult.availabilityId)
    : null;

  try {
    // availabilityId is optional and purely informational under the recurring-
    // availability model — a broadcast-matched ride may not originate from any
    // single Availability row, and Availability itself is never looked up or
    // mutated here.

    const rawTripIds = matchResult.passengers.map((p) => String(p.tripId));
    const validTripIds = rawTripIds.filter(isValidEntityId);
    const initialTrips =
      validTripIds.length > 0
        ? await preDb.trip.findMany({
            where: { id: { in: validTripIds } },
            select: {
              id: true,
              userId: true,
              tripNumber: true,
              regionCode: true,
              cityCode: true,
              pickupStation: true,
              dropoffStation: true,
              numberOfPassengers: true,
              extraPassengers: true,
            },
          })
        : [];
    const tripById = new Map(initialTrips.map((trip) => [trip.id, trip]));

    let currentSeatCounter = 1;
    const passengersForRide = matchResult.passengers.map((p, index) => {
      const trip = tripById.get(String(p.tripId));
      let seats = p.seatNumbers;
      const count = Math.max(
        p.numberOfPassengers || 1,
        getTripPassengerCount(
          matchResult.vehicleType,
          trip?.numberOfPassengers ?? p.numberOfPassengers,
          trip?.extraPassengers ?? 0,
        ),
      );
      if (!Array.isArray(seats) || seats.length !== count) {
        seats = Array.from({ length: count }, (_, i) => currentSeatCounter + i);
        currentSeatCounter += count;
      } else {
        currentSeatCounter = Math.max(
          currentSeatCounter,
          Math.max(...seats) + 1,
        );
      }
      const pickupStation = toStation(trip?.pickupStation) ?? undefined;
      const dropoffStation = toStation(trip?.dropoffStation) ?? undefined;
      const resolvedTripCost =
        typeof p.priceEgp === "number" ? p.priceEgp : p.tripCost || 0;
      return {
        tripId: String(p.tripId),
        tripNumber:
          typeof trip?.tripNumber === "number" ? trip.tripNumber : null,
        userId: p.userId ? String(p.userId) : (trip?.userId ?? ""),
        pickup: p.pickup,
        dropoff: p.dropoff,
        pickupOrder: p.pickupOrder,
        dropoffOrder: p.dropoffOrder,
        tripCost: resolvedTripCost,
        numberOfPassengers: count,
        passengerNumber: index + 1,
        pickupStation,
        dropoffStation,
        rawPickupStation: trip?.pickupStation ?? null,
        rawDropoffStation: trip?.dropoffStation ?? null,
        seatNumbers: seats,
        status: "waiting",
      };
    });

    if (
      !isRideWithinCapacity(
        matchResult.vehicleType,
        passengersForRide.map((passenger) => passenger.numberOfPassengers),
      )
    ) {
      throw new Error(
        "Selected trips exceed this vehicle's passenger capacity.",
      );
    }

    const suppliedRoutePoints = recordArray(matchResult.route)
      .map((stop) => toGeoPoint(stop.point))
      .filter((point): point is GeoPoint => point !== null);
    const recalculatedRoute =
      suppliedRoutePoints.length >= 2
        ? {
            stops: normalizeRoutePayload(matchResult.route),
            coordinates: await recalculateRouteCoordinates(suppliedRoutePoints),
          }
        : await recalculateRouteFromPassengers(passengersForRide);

    const finalRouteStops = matchResult.route
      ? normalizeRoutePayload(matchResult.route)
      : normalizeRoutePayload(recalculatedRoute.stops);
    const finalRouteCoordinates = recalculatedRoute.coordinates;

    const firstTrip = tripById.get(String(matchResult.passengers[0]?.tripId));
    const expectedTripIds = matchResult.passengers.map((passenger) =>
      String(passenger.tripId),
    );
    const claimedTripStatus =
      driverIdStr && matchResult.status === "confirmed"
        ? "confirmed"
        : "matched";
    const totalCostEgp =
      typeof matchResult.totalCost === "number"
        ? matchResult.totalCost
        : passengersForRide.reduce((sum, p) => sum + (p.tripCost || 0), 0);

    const executeTx = async (txClient: TxClient): Promise<string> => {
      if (driverIdStr) {
        const conflictingRide = await txClient.ride.findFirst({
          where: {
            driverId: driverIdStr,
            date: matchResult.date,
            status: {
              in: ["matched", "confirmed", "pickup_in_progress", "active"],
            },
            startTime: { lt: matchResult.endTime },
            endTime: { gt: matchResult.startTime },
          },
          select: { id: true },
        });
        if (conflictingRide) {
          throw new Error("This driver already has an overlapping Ride.");
        }
      }

      const rideId = newEntityId();
      const rideNumber = await nextPublicNumber("ride", txClient);
      const resolvedRegion =
        matchResult.regionCode ?? firstTrip?.regionCode ?? null;

      await txClient.ride.create({
        data: {
          id: rideId,
          rideNumber,
          availabilityId: availabilityIdStr,
          driverId: driverIdStr,
          regionCode: resolvedRegion,
          cityCode: firstTrip?.cityCode ?? null,
          date: matchResult.date,
          vehicleType: matchResult.vehicleType,
          rideType: asRideType(matchResult.rideType) as RideType,
          startTime: matchResult.startTime,
          endTime: matchResult.endTime,
          passengersCount: countRidePassengers(
            passengersForRide.map((passenger) => passenger.numberOfPassengers),
          ),
          passengerNumberSequence: passengersForRide.length,
          status: matchResult.status || "matched",
          totalCostMinor: toMinor(totalCostEgp),
          routeCoordinates:
            finalRouteCoordinates as unknown as Prisma.InputJsonValue,
          ...(matchResult.rideType === "shared"
            ? {
                ...(firstTrip?.pickupStation != null
                  ? {
                      pickupStation:
                        firstTrip.pickupStation as Prisma.InputJsonValue,
                    }
                  : {}),
                ...(firstTrip?.dropoffStation != null
                  ? {
                      dropoffStation:
                        firstTrip.dropoffStation as Prisma.InputJsonValue,
                    }
                  : {}),
              }
            : {}),
        },
      });

      const claimedTripIds: string[] = [];
      for (const p of matchResult.passengers) {
        const pTripId = String(p.tripId);
        if (!isValidEntityId(pTripId)) continue;
        const assigned = passengersForRide.find(
          (pr) => pr.tripId === pTripId,
        );
        const claim = await txClient.trip.updateMany({
          where: {
            id: pTripId,
            status: "submitted",
            paymentStatus: "paid",
            rideId: null,
          },
          data: {
            rideId,
            status: claimedTripStatus,
            driverId: driverIdStr,
            seatNumbers: assigned?.seatNumbers ?? [],
          },
        });
        if (claim.count === 1) {
          claimedTripIds.push(pTripId);
        }
      }
      const claimResult = evaluateTripClaim(expectedTripIds, claimedTripIds);
      if (!claimResult.ok) {
        throw new TripClaimConflictError(claimResult.skippedCount);
      }

      if (passengersForRide.length > 0) {
        await txClient.ridePassenger.createMany({
          data: passengersForRide.map((pr) => ({
            id: newEntityId(),
            rideId,
            tripId: pr.tripId,
            tripNumber: pr.tripNumber,
            userId: pr.userId,
            passengerNumber: pr.passengerNumber,
            pickupAddress: pr.pickup.address,
            pickupLat: pr.pickup.lat,
            pickupLng: pr.pickup.lng,
            dropoffAddress: pr.dropoff.address,
            dropoffLat: pr.dropoff.lat,
            dropoffLng: pr.dropoff.lng,
            pickupOrder: pr.pickupOrder,
            dropoffOrder: pr.dropoffOrder,
            numberOfPassengers: pr.numberOfPassengers,
            tripCostMinor: toMinor(pr.tripCost || 0),
            ...(pr.rawPickupStation != null
              ? { pickupStation: pr.rawPickupStation as Prisma.InputJsonValue }
              : {}),
            ...(pr.rawDropoffStation != null
              ? {
                  dropoffStation: pr.rawDropoffStation as Prisma.InputJsonValue,
                }
              : {}),
            seatNumbers: pr.seatNumbers,
            status: pr.status,
          })),
        });
      }

      const stopRows = buildRideStopRows(rideId, finalRouteStops);
      if (stopRows.length > 0) {
        await txClient.rideStop.createMany({ data: stopRows });
      }

      // Recurring driver Availability is never mutated/consumed by ride lifecycle.
      return rideId;
    };

    const createdRideId = tx ? await executeTx(tx) : await withTx(executeTx);
    const postDb = tx ?? prisma;

    if (!driverIdStr) {
      const savedRide = await findRideDto(createdRideId, postDb);
      if (savedRide) {
        const eligibleDriverIds = await getEligibleDriverIds(savedRide, tx);
        for (const eligibleId of eligibleDriverIds) {
          await setRideDriverOffer(postDb, createdRideId, eligibleId, "offered");
        }
        await postDb.ride.update({
          where: { id: createdRideId },
          data: { needsManualAssignment: eligibleDriverIds.length === 0 },
        });
        await Promise.all(
          eligibleDriverIds.map((eligibleId) =>
            createNotification({
              userId: String(eligibleId),
              type: "ride_offer",
              title: "New ride available",
              body: `${savedRide.date} at ${savedRide.startTime} · ${savedRide.totalCost} EGP`,
              data: { rideId: createdRideId },
            }),
          ),
        );
        const broadcastRide = await findRideDto(createdRideId, postDb);
        if (broadcastRide) return broadcastRide;
      }
    }

    const finalRide = await findRideDto(createdRideId, postDb);
    if (!finalRide) {
      throw new Error("Failed to load created ride");
    }
    return finalRide;
  } catch (err) {
    if (isTransientTxConflict(err) || isTripClaimTransactionConflict(err)) {
      throw new TripClaimConflictError(matchResult.passengers.length);
    }
    throw err;
  }
}

async function recalculateRouteFromPassengers(
  passengers: RoutePassenger[],
  previousCoordinates: Array<{ lat: number; lng: number }> = [],
) {
  // Build stops array by order indices. Aggregate boarding/alighting counts per order.
  const indexMap: Record<number, RouteAccumulator> = {};
  let maxIndex = 0;
  for (const p of passengers) {
    const b = p.pickupOrder;
    const a = p.dropoffOrder;
    maxIndex = Math.max(maxIndex, b, a);

    const pickupPoint: GeoPoint = p.pickupStation
      ? {
          lat: p.pickupStation.lat,
          lng: p.pickupStation.lng,
          address: p.pickupStation.name ?? "Pickup station",
        }
      : p.pickup;

    const dropoffPoint: GeoPoint = p.dropoffStation
      ? {
          lat: p.dropoffStation.lat,
          lng: p.dropoffStation.lng,
          address: p.dropoffStation.name ?? "Dropoff station",
        }
      : p.dropoff;

    if (!indexMap[b])
      indexMap[b] = {
        point: pickupPoint,
        boarding: 0,
        alighting: 0,
        waitingMinutes: 0,
      };
    if (!indexMap[a])
      indexMap[a] = {
        point: dropoffPoint,
        boarding: 0,
        alighting: 0,
        waitingMinutes: 0,
      };
    indexMap[b].boarding += p.numberOfPassengers || 1;
    indexMap[a].alighting += p.numberOfPassengers || 1;
  }
  const stops = [];
  for (let i = 0; i <= maxIndex; i++) {
    if (indexMap[i]) {
      const boardingCount = indexMap[i].boarding || 0;
      const alightingCount = indexMap[i].alighting || 0;
      stops.push({
        point: indexMap[i].point,
        boardingNumber: boardingCount,
        alightingNumber: alightingCount,
        boarding: [],
        alighting: [],
        waitingMinutes: indexMap[i].waitingMinutes || 0,
      });
    }
  }
  if (stops.length < 2) {
    return { stops, coordinates: [] as Array<{ lat: number; lng: number }> };
  }

  const points = stops.map((stop) => stop.point);
  return {
    stops,
    coordinates: await recalculateRouteCoordinates(points, previousCoordinates),
  };
}

async function recalculateRouteCoordinates(
  points: GeoPoint[],
  previousCoordinates: Array<{ lat: number; lng: number }> = [],
): Promise<Array<{ lat: number; lng: number }>> {
  if (points.length < 2) return previousCoordinates;
  const origin = points[0];
  const destination = points[points.length - 1];
  const waypoints = points
    .slice(1, -1)
    .map(({ lat, lng }) => `${lat},${lng}`)
    .join("|");

  try {
    const routes = await fetchDirections(
      `${origin.lat},${origin.lng}`,
      `${destination.lat},${destination.lng}`,
      waypoints || undefined,
    );
    const coordinates = routes[0]?.coordinates;
    if (!coordinates || coordinates.length < 2) {
      throw new Error("OSRM returned no route geometry");
    }
    return coordinates.map(([lat, lng]) => ({ lat, lng }));
  } catch (error) {
    console.error(
      "[rideService] OSRM route recalculation failed; keeping previous geometry",
      error,
    );
    return previousCoordinates;
  }
}

function toGeoPoint(value: unknown): GeoPoint | null {
  const raw = asRecord(value);
  if (
    !raw ||
    typeof raw.lat !== "number" ||
    typeof raw.lng !== "number" ||
    Number.isNaN(raw.lat) ||
    Number.isNaN(raw.lng)
  ) {
    return null;
  }
  return {
    lat: raw.lat,
    lng: raw.lng,
    address: typeof raw.address === "string" ? raw.address : "—",
  };
}

function toStation(value: unknown): StationSelection | null {
  const raw = asRecord(value);
  if (
    !raw ||
    typeof raw.id !== "number" ||
    typeof raw.lat !== "number" ||
    typeof raw.lng !== "number" ||
    Number.isNaN(raw.lat) ||
    Number.isNaN(raw.lng)
  ) {
    return null;
  }
  return {
    id: raw.id,
    regionCode:
      typeof raw.regionCode === "string" && isRegionCode(raw.regionCode)
        ? raw.regionCode
        : undefined,
    lat: raw.lat,
    lng: raw.lng,
    name: typeof raw.name === "string" ? raw.name : "—",
    stationType:
      typeof raw.stationType === "string" ? raw.stationType : "station",
    direction: typeof raw.direction === "string" ? raw.direction : undefined,
    landmark: typeof raw.landmark === "string" ? raw.landmark : undefined,
  };
}

function getRidePassengers(
  ride: Record<string, unknown>,
): Record<string, unknown>[] {
  const passengers = normalizeSharedRidePassengers(ride);
  if (passengers.length > 0) return passengers;

  const passengersByTripId = new Map<string, Record<string, unknown>>();
  for (const stop of recordArray(ride.route)) {
    for (const entry of [
      ...recordArray(stop.boarding),
      ...recordArray(stop.alighting),
    ]) {
      if (!entry.tripId) continue;
      const tripId = String(entry.tripId);
      if (!passengersByTripId.has(tripId)) {
        passengersByTripId.set(tripId, entry);
      }
    }
  }
  return [...passengersByTripId.values()];
}

function mapPassengerRow(
  p: UnknownRecord,
  index = 0,
  array: UnknownRecord[] = [],
): RidePassengerRow {
  let seatNumbers = Array.isArray(p.seatNumbers)
    ? p.seatNumbers.filter((seat): seat is number => typeof seat === "number")
    : [];
  if (seatNumbers.length === 0) {
    let startSeat = 1;
    for (let i = 0; i < index; i++) {
      startSeat += asNumber(array[i]?.numberOfPassengers, 1);
    }
    const count = asNumber(p.numberOfPassengers, 1);
    seatNumbers = Array.from({ length: count }, (_, i) => startSeat + i);
  }

  const pickup = toGeoPoint(p.pickup);
  const dropoff = toGeoPoint(p.dropoff);
  const pickupOrder = asNumber(p.pickupOrder);

  return {
    tripId: String(p.tripId),
    ...(typeof p.tripNumber === "number" ? { tripNumber: p.tripNumber } : {}),
    userId: p.userId ? String(p.userId) : undefined,
    pickupAddress: pickup?.address ?? "—",
    dropoffAddress: dropoff?.address ?? "—",
    pickupOrder,
    dropoffOrder: asNumber(p.dropoffOrder),
    numberOfPassengers: asNumber(p.numberOfPassengers, 1),
    tripCost: asNumber(p.tripCost),
    status: asString(p.status, "waiting"),
    passengerNumber: asNumber(p.passengerNumber, index + 1),
    pickupStation: toStation(p.pickupStation),
    dropoffStation: toStation(p.dropoffStation),
    seatNumbers,
    arrivedAt:
      p.arrivedAt instanceof Date
        ? p.arrivedAt.toISOString()
        : typeof p.arrivedAt === "string"
          ? p.arrivedAt
          : null,
    noShowAt:
      p.noShowAt instanceof Date
        ? p.noShowAt.toISOString()
        : typeof p.noShowAt === "string"
          ? p.noShowAt
          : null,
    passengerName: asString(
      p.passengerName,
      `Passenger #${pickupOrder || index + 1}`,
    ),
  };
}

function mapRideToDetailView(ride: Record<string, unknown>): RideDetailView {
  const ridePassengers = getRidePassengers(ride);
  const passengers = ridePassengers.map((p, i, arr) => ({
    ...mapPassengerRow(p, i, arr),
    pickup: toGeoPoint(p.pickup),
    dropoff: toGeoPoint(p.dropoff),
  }));

  return sanitizePickupPinFields({
    id: String(ride._id ?? ride.id),
    rideNumber: asNumber(ride.rideNumber),
    date: asString(ride.date),
    status: asRideStatus(ride.status),
    vehicleType: asString(ride.vehicleType),
    rideType: asRideType(ride.rideType),
    startTime: asString(ride.startTime),
    endTime: asString(ride.endTime),
    totalCost: asNumber(ride.totalCost),
    passengerCount: passengers.reduce(
      (sum: number, p: { numberOfPassengers: number }) =>
        sum + (p.numberOfPassengers || 1),
      0,
    ),
    hasOpenIncident: ride.hasOpenIncident === true,
    noShowMinWaitMinutes: NO_SHOW_MIN_WAIT_MINUTES,
    passengers,
    route: recordArray(ride.route).map((stop) => {
      const counts = getSharedRouteStopCounts(stop);
      const point = toGeoPoint(stop.point);
      return {
        address: point?.address ?? "—",
        point,
        boarding: counts.boarding,
        alighting: counts.alighting,
        waitingMinutes: asNumber(stop.waitingMinutes),
      };
    }),
    routeCoordinates: normalizeRouteCoordinates(ride.routeCoordinates),
    pickupStation: toStation(ride.pickupStation),
    dropoffStation: toStation(ride.dropoffStation),
    driverOrigin: toGeoPoint(ride.driverOrigin),
    driverDestination: toGeoPoint(ride.driverDestination),
    chatTripId: passengers[0]?.tripId ?? null,
    createdAt:
      ride.createdAt instanceof Date
        ? ride.createdAt.toISOString()
        : String(ride.createdAt ?? new Date().toISOString()),
  }) as RideDetailView;
}

async function getDriverRide(
  driverId: string,
  id: string,
  tx?: TxClient,
): Promise<RideDetailView | null> {
  const driverIdStr = String(driverId);
  if (!isValidEntityId(id) || !isValidEntityId(driverIdStr)) return null;

  const db = tx ?? prisma;

  let rideRow = await db.ride.findFirst({
    where: { id, driverId: driverIdStr },
    include: rideInclude,
  });

  if (!rideRow) {
    rideRow = await db.ride.findFirst({
      where: {
        driverId: driverIdStr,
        OR: [
          { passengers: { some: { tripId: id } } },
          { trips: { some: { id } } },
        ],
      },
      include: rideInclude,
    });
  }

  if (!rideRow) {
    const stopMatches = await db.$queryRaw<Array<{ ride_id: string }>>`
      SELECT rs.ride_id
        FROM public.ride_stops rs
        JOIN public.rides r ON r.id = rs.ride_id
       WHERE r.driver_id = ${driverIdStr}
         AND (
           EXISTS (
             SELECT 1 FROM jsonb_array_elements(COALESCE(rs.boarding, '[]'::jsonb)) elem
              WHERE elem->>'tripId' = ${id}
           )
           OR EXISTS (
             SELECT 1 FROM jsonb_array_elements(COALESCE(rs.alighting, '[]'::jsonb)) elem
              WHERE elem->>'tripId' = ${id}
           )
         )
       LIMIT 1
    `;
    if (stopMatches[0]?.ride_id) {
      rideRow = await findRideRow(stopMatches[0].ride_id, db);
    }
  }

  if (!rideRow) return null;

  const numberedRide = await ensureRidePassengerNumbers(rideRow.id, tx);
  const ride =
    numberedRide ?? (mapRideToDto(rideRow) as unknown as Record<string, unknown>);

  const ridePassengers = getRidePassengers(ride);

  // Look up station details from Station table
  const stationIds: number[] = [];
  const ridePickupSt = asRecord(ride.pickupStation);
  const rideDropoffSt = asRecord(ride.dropoffStation);
  if (typeof ridePickupSt?.id === "number") stationIds.push(ridePickupSt.id);
  if (typeof rideDropoffSt?.id === "number") stationIds.push(rideDropoffSt.id);
  for (const p of ridePassengers) {
    const pPick = asRecord(p.pickupStation);
    const pDrop = asRecord(p.dropoffStation);
    if (typeof pPick?.id === "number") stationIds.push(pPick.id);
    if (typeof pDrop?.id === "number") stationIds.push(pDrop.id);
  }

  const uniqueStationIds = [...new Set(stationIds)];
  const stationDocs =
    uniqueStationIds.length > 0
      ? await db.station.findMany({
          where: {
            objectId: { in: uniqueStationIds },
            ...(rideRow.regionCode ? { regionCode: rideRow.regionCode } : {}),
          },
          select: {
            objectId: true,
            regionCode: true,
            name: true,
            direction: true,
            landmark: true,
            stationType: true,
          },
        })
      : [];
  const stationById = new Map(stationDocs.map((s) => [s.objectId, s]));

  const enrichStation = (value: unknown): unknown => {
    const station = asRecord(value);
    if (!station || typeof station.id !== "number") return value;
    const doc = stationById.get(station.id);
    if (!doc) return station;
    return {
      ...station,
      regionCode: asString(station.regionCode, doc.regionCode ?? ""),
      direction: asString(station.direction, doc.direction),
      landmark: asString(station.landmark, doc.landmark),
      stationType: asString(station.stationType, doc.stationType),
      name: asString(station.name, doc.name),
    };
  };

  const rideWithStations = {
    ...ride,
    pickupStation: enrichStation(ride.pickupStation),
    dropoffStation: enrichStation(ride.dropoffStation),
    passengers: ridePassengers.map((p) => ({
      ...p,
      pickupStation: enrichStation(p.pickupStation),
      dropoffStation: enrichStation(p.dropoffStation),
    })),
  };

  return mapRideToDetailView(rideWithStations);
}

async function getRideById(
  rideId: string,
  tx?: TxClient,
): Promise<RideDetailView | null> {
  if (!isValidEntityId(rideId)) return null;
  const ride = await ensureRidePassengerNumbers(rideId, tx);
  if (!ride) return null;
  return mapRideToDetailView(ride);
}

export async function ensureRidePassengerNumbers(
  rideId: string,
  tx?: TxClient,
): Promise<Record<string, unknown> | null> {
  const rideIdStr = String(rideId);
  if (!isValidEntityId(rideIdStr)) return null;

  const db = tx ?? prisma;
  const rideRow = await findRideRow(rideIdStr, db);
  if (!rideRow) return null;

  const rawRide = mapRideToDto(rideRow) as unknown as Record<string, unknown>;
  const normalizedPassengers = getRidePassengers(rawRide);
  const currentSequence = Number(rideRow.passengerNumberSequence ?? 0);
  const { passengers, sequence } = assignMissingPassengerNumbers(
    normalizedPassengers,
    currentSequence,
  );

  const missingTripIds = new Set<string>();
  const collectMissingTripNumbers = (entries: unknown) => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const passenger = entry as Record<string, unknown>;
      if (
        passenger.tripId &&
        (typeof passenger.tripNumber !== "number" ||
          !Number.isSafeInteger(passenger.tripNumber))
      ) {
        const candidateId = String(passenger.tripId);
        if (isValidEntityId(candidateId)) {
          missingTripIds.add(candidateId);
        }
      }
    }
  };
  collectMissingTripNumbers(rawRide.passengers);
  for (const stop of recordArray(rawRide.route)) {
    collectMissingTripNumbers(stop.boarding);
    collectMissingTripNumbers(stop.alighting);
  }

  const tripNumberById = new Map<string, number>();
  if (missingTripIds.size > 0) {
    const trips = await db.trip.findMany({
      where: { id: { in: [...missingTripIds] } },
      select: { id: true, tripNumber: true },
    });
    for (const trip of trips) {
      if (typeof trip.tripNumber === "number") {
        tripNumberById.set(trip.id, trip.tripNumber);
      }
    }
  }

  const numberByTripId = new Map(
    passengers.map((passenger) => [
      String(passenger.tripId),
      passenger.passengerNumber,
    ]),
  );

  let rideSeqChanged = sequence !== currentSequence;

  for (const passenger of rideRow.passengers) {
    const nextTripNumber =
      tripNumberById.get(passenger.tripId) ?? passenger.tripNumber;
    const assignedNumber = numberByTripId.get(passenger.tripId);
    const nextPassengerNumber =
      typeof assignedNumber === "number"
        ? assignedNumber
        : passenger.passengerNumber;

    if (
      nextTripNumber !== passenger.tripNumber ||
      nextPassengerNumber !== passenger.passengerNumber
    ) {
      await db.ridePassenger.update({
        where: { id: passenger.id },
        data: {
          tripNumber: nextTripNumber,
          passengerNumber: nextPassengerNumber,
        },
      });
      rideSeqChanged = true;
    }
  }

  for (const stop of rideRow.stops) {
    let stopChanged = false;
    const updateStopEntries = (entries: unknown): unknown => {
      if (!Array.isArray(entries)) return entries;
      return entries.map((entry) => {
        if (!entry || typeof entry !== "object") return entry;
        const p = { ...(entry as Record<string, unknown>) };
        const tId = String(p.tripId ?? "");
        const tripNumber = tripNumberById.get(tId);
        if (tripNumber != null && p.tripNumber !== tripNumber) {
          p.tripNumber = tripNumber;
          stopChanged = true;
        }
        const assignedNumber = numberByTripId.get(tId);
        if (assignedNumber && p.passengerNumber !== assignedNumber) {
          p.passengerNumber = assignedNumber;
          stopChanged = true;
        }
        return p;
      });
    };

    const nextBoarding = updateStopEntries(stop.boarding);
    const nextAlighting = updateStopEntries(stop.alighting);
    if (stopChanged) {
      await db.rideStop.update({
        where: { id: stop.id },
        data: {
          boarding: (nextBoarding ?? []) as Prisma.InputJsonValue,
          alighting: (nextAlighting ?? []) as Prisma.InputJsonValue,
        },
      });
      rideSeqChanged = true;
    }
  }

  if (sequence !== currentSequence) {
    await db.ride.update({
      where: { id: rideRow.id },
      data: { passengerNumberSequence: sequence },
    });
  }

  if (rideSeqChanged) {
    const refreshed = await findRideDto(rideRow.id, db);
    return (refreshed as unknown as Record<string, unknown>) ?? rawRide;
  }

  return rawRide;
}

async function getRideByNumber(rideNumber: number, tx?: TxClient) {
  const db = tx ?? prisma;
  const row = await db.ride.findUnique({
    where: { rideNumber },
    include: rideInclude,
  });
  return row ? mapRideToDto(row) : null;
}

const RIDE_STATUS_GROUPS: Record<string, RideStatus[]> = {
  pending_payment: ["pending_payment" as RideStatus],
  ongoing: ["matched", "confirmed", "active"],
  previous: ["completed", "cancelled"],
};

export interface ListDriverRidesOptions {
  page?: number;
  pageSize?: number;
  statusGroup?: "pending_payment" | "ongoing" | "previous";
  date?: string;
  dateFrom?: string;
  dateTo?: string;
}

function mapRideToListRow(ride: Record<string, unknown>): RideListRow {
  const ridePassengers = getRidePassengers(ride);
  const passengers = ridePassengers.map(
    (p: Record<string, unknown>, index: number) =>
      mapPassengerRow(p, index, ridePassengers),
  );

  return sanitizePickupPinFields({
    id: String(ride._id ?? ride.id),
    rideNumber: asNumber(ride.rideNumber),
    date: asString(ride.date),
    status: asRideStatus(ride.status),
    vehicleType: asString(ride.vehicleType),
    rideType: asRideType(ride.rideType),
    startTime: asString(ride.startTime),
    endTime: asString(ride.endTime),
    totalCost: asNumber(ride.totalCost),
    passengerCount: passengers.reduce(
      (sum: number, p: { numberOfPassengers: number }) =>
        sum + (p.numberOfPassengers || 1),
      0,
    ),
    passengers,
    route: recordArray(ride.route).map((stop) => {
      const counts = getSharedRouteStopCounts(stop);
      const point = toGeoPoint(stop.point);
      return {
        address: point?.address ?? "—",
        boarding: counts.boarding,
        alighting: counts.alighting,
        waitingMinutes: asNumber(stop.waitingMinutes),
      };
    }),
    pickupStation: toStation(ride.pickupStation),
    dropoffStation: toStation(ride.dropoffStation),
    createdAt:
      ride.createdAt instanceof Date
        ? ride.createdAt.toISOString()
        : String(ride.createdAt ?? new Date().toISOString()),
  }) as RideListRow;
}

async function getRidesByDriver(
  driverId: string,
  options?: string | ListDriverRidesOptions,
  tx?: TxClient,
): Promise<
  RideListRow[] | { rows: RideListRow[]; total: number; page: number }
> {
  const db = tx ?? prisma;
  const driverIdStr = String(driverId);

  const opts: ListDriverRidesOptions =
    typeof options === "string" ? { date: options } : (options ?? {});

  const { page, pageSize = 12, statusGroup, date, dateFrom, dateTo } = opts;

  if (!isValidEntityId(driverIdStr)) {
    return page ? { total: 0, page, rows: [] } : [];
  }

  const where: Prisma.RideWhereInput = {
    driverId: driverIdStr,
  };

  if (statusGroup && RIDE_STATUS_GROUPS[statusGroup]) {
    where.status = { in: RIDE_STATUS_GROUPS[statusGroup] };
  }
  if (date) {
    where.date = date;
  } else if (dateFrom || dateTo) {
    where.date = {
      ...(dateFrom ? { gte: dateFrom } : {}),
      lte: dateTo || dateFrom!,
    };
  }

  const orderBy: Prisma.RideOrderByWithRelationInput[] = [
    { date: "desc" },
    { startTime: "asc" },
  ];

  if (page) {
    const [total, rides] = await Promise.all([
      db.ride.count({ where }),
      db.ride.findMany({
        where,
        include: rideInclude,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      total,
      page,
      rows: rides.map((row) =>
        mapRideToListRow(mapRideToDto(row) as unknown as Record<string, unknown>),
      ),
    };
  }

  const rides = await db.ride.findMany({
    where,
    include: rideInclude,
    orderBy,
  });
  return rides.map((row) =>
    mapRideToListRow(mapRideToDto(row) as unknown as Record<string, unknown>),
  );
}

async function getActiveRideForDriver(driverId: string, tx?: TxClient) {
  const driverIdStr = String(driverId);
  if (!isValidEntityId(driverIdStr)) return null;
  const db = tx ?? prisma;
  const row = await db.ride.findFirst({
    where: {
      driverId: driverIdStr,
      status: { in: ["matched", "confirmed", "active"] },
    },
    include: rideInclude,
  });
  return row ? mapRideToDto(row) : null;
}

async function listDriverRideOffers(driverId: string, tx?: TxClient) {
  const driverIdStr = String(driverId);
  if (!isValidEntityId(driverIdStr)) return [];
  const db = tx ?? prisma;
  const rows = await db.ride.findMany({
    where: {
      driverId: null,
      status: "matched",
      driverOffers: {
        some: {
          driverId: driverIdStr,
          state: "offered",
        },
      },
    },
    include: {
      stops: { orderBy: { idx: "asc" } },
      passengers: {
        orderBy: [{ pickupOrder: "asc" }, { dropoffOrder: "asc" }],
      },
    },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });

  return rows.map((row) => ({
    _id: row.id,
    id: row.id,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    route: row.stops.map((s) => ({
      point: { address: s.pointAddress, lat: s.pointLat, lng: s.pointLng },
      boardingNumber: s.boardingNumber,
      alightingNumber: s.alightingNumber,
    })),
    passengers: row.passengers.map((p) => ({
      numberOfPassengers: p.numberOfPassengers,
    })),
  }));
}

async function getRideByAvailability(availabilityId: string, tx?: TxClient) {
  const availIdStr = String(availabilityId);
  if (!isValidEntityId(availIdStr)) return null;
  const db = tx ?? prisma;
  const row = await db.ride.findFirst({
    where: { availabilityId: availIdStr },
    include: rideInclude,
  });
  return row ? mapRideToDto(row) : null;
}

async function updateRideStatus(
  rideId: string,
  status: string,
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);
  if (!isValidEntityId(rideIdStr)) return null;
  const db = tx ?? prisma;
  const updated = await db.ride.updateMany({
    where: { id: rideIdStr },
    data: { status },
  });
  if (updated.count === 0) return null;
  return findRideDto(rideIdStr, db);
}

async function updatePassengerStatusInRide(
  rideId: string,
  tripId: string,
  status: string,
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);
  const tripIdStr = String(tripId);
  if (!isValidEntityId(rideIdStr) || !isValidEntityId(tripIdStr)) return null;
  const db = tx ?? prisma;
  const updated = await db.ridePassenger.updateMany({
    where: { rideId: rideIdStr, tripId: tripIdStr },
    data: { status },
  });
  if (updated.count === 0) return null;
  return findRideDto(rideIdStr, db);
}

async function addPassengerToRide(
  rideId: string,
  passenger: {
    tripId: string;
    userId?: string;
    pickup: GeoPoint;
    dropoff: GeoPoint;
    pickupOrder: number;
    dropoffOrder: number;
    numberOfPassengers: number;
    tripCost: number;
    seatNumbers?: number[];
  },
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);
  const tripIdStr = String(passenger.tripId);

  const run = async (txClient: TxClient) => {
    const rideRow = await findRideRow(rideIdStr, txClient);
    if (!rideRow) throw new Error("Ride not found");
    // Recurring driver Availability is never mutated/consumed by ride lifecycle.

    if (!isValidEntityId(tripIdStr)) {
      throw new Error("Trip is no longer eligible for ride assignment");
    }

    const claimed = await txClient.trip.updateMany({
      where: {
        id: tripIdStr,
        status: "submitted",
        paymentStatus: "paid",
        rideId: null,
      },
      data: {
        rideId: rideRow.id,
        status: "matched",
      },
    });
    if (claimed.count !== 1) {
      throw new Error("Trip is no longer eligible for ride assignment");
    }

    const trip = await txClient.trip.findUnique({
      where: { id: tripIdStr },
      select: {
        userId: true,
        tripNumber: true,
        pickupStation: true,
        dropoffStation: true,
      },
    });

    const rideDto = mapRideToDto(rideRow);
    const nextPassengerNumber = getNextPassengerNumber(
      rideDto.passengers,
      rideRow.passengerNumberSequence,
    );

    await txClient.ridePassenger.create({
      data: {
        id: newEntityId(),
        rideId: rideRow.id,
        tripId: tripIdStr,
        tripNumber: trip?.tripNumber ?? null,
        userId: passenger.userId
          ? String(passenger.userId)
          : (trip?.userId ?? ""),
        passengerNumber: nextPassengerNumber,
        pickupAddress: passenger.pickup.address,
        pickupLat: passenger.pickup.lat,
        pickupLng: passenger.pickup.lng,
        dropoffAddress: passenger.dropoff.address,
        dropoffLat: passenger.dropoff.lat,
        dropoffLng: passenger.dropoff.lng,
        pickupOrder: passenger.pickupOrder,
        dropoffOrder: passenger.dropoffOrder,
        numberOfPassengers: passenger.numberOfPassengers || 1,
        tripCostMinor: toMinor(passenger.tripCost || 0),
        ...(trip?.pickupStation != null
          ? { pickupStation: trip.pickupStation as Prisma.InputJsonValue }
          : {}),
        ...(trip?.dropoffStation != null
          ? { dropoffStation: trip.dropoffStation as Prisma.InputJsonValue }
          : {}),
        seatNumbers: passenger.seatNumbers ?? [],
        status: "waiting",
      },
    });

    const updatedPassengersForRoute: RoutePassenger[] = [
      ...rideDto.passengers.map((p) => ({
        pickupOrder: p.pickupOrder,
        dropoffOrder: p.dropoffOrder,
        numberOfPassengers: p.numberOfPassengers,
        pickup: p.pickup,
        dropoff: p.dropoff,
        pickupStation: toStation(p.pickupStation) ?? undefined,
        dropoffStation: toStation(p.dropoffStation) ?? undefined,
      })),
      {
        pickupOrder: passenger.pickupOrder,
        dropoffOrder: passenger.dropoffOrder,
        numberOfPassengers: passenger.numberOfPassengers || 1,
        pickup: passenger.pickup,
        dropoff: passenger.dropoff,
        pickupStation: toStation(trip?.pickupStation) ?? undefined,
        dropoffStation: toStation(trip?.dropoffStation) ?? undefined,
      },
    ];

    const recalculatedRoute = await recalculateRouteFromPassengers(
      updatedPassengersForRoute,
      normalizeRouteCoordinates(rideRow.routeCoordinates),
    );

    await txClient.rideStop.deleteMany({ where: { rideId: rideRow.id } });
    const stopRows = buildRideStopRows(rideRow.id, recalculatedRoute.stops);
    if (stopRows.length > 0) {
      await txClient.rideStop.createMany({ data: stopRows });
    }

    await txClient.ride.update({
      where: { id: rideRow.id },
      data: {
        passengerNumberSequence: Math.max(
          rideRow.passengerNumberSequence,
          nextPassengerNumber,
        ),
        routeCoordinates:
          recalculatedRoute.coordinates as unknown as Prisma.InputJsonValue,
      },
    });

    const refreshed = await findRideDto(rideRow.id, txClient);
    if (!refreshed) throw new Error("Ride not found");
    return refreshed;
  };

  return tx ? run(tx) : withTx(run);
}

async function removePassengerFromRide(
  rideId: string,
  tripId: string,
  _reason?: string,
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);
  const tripIdStr = String(tripId);

  const run = async (txClient: TxClient) => {
    const rideRow = await findRideRow(rideIdStr, txClient);
    if (!rideRow) throw new Error("Ride not found");
    // Recurring driver Availability is never mutated/consumed by ride lifecycle.

    const passengerRow = rideRow.passengers.find(
      (p) => p.tripId === tripIdStr,
    );
    if (!passengerRow) throw new Error("Passenger not in ride");

    await txClient.ridePassenger.delete({ where: { id: passengerRow.id } });

    const remainingPassengers: RoutePassenger[] = rideRow.passengers
      .filter((p) => p.tripId !== tripIdStr)
      .map((p) => ({
        pickupOrder: p.pickupOrder,
        dropoffOrder: p.dropoffOrder,
        numberOfPassengers: p.numberOfPassengers,
        pickup: {
          address: p.pickupAddress,
          lat: p.pickupLat,
          lng: p.pickupLng,
        },
        dropoff: {
          address: p.dropoffAddress,
          lat: p.dropoffLat,
          lng: p.dropoffLng,
        },
        pickupStation: toStation(p.pickupStation) ?? undefined,
        dropoffStation: toStation(p.dropoffStation) ?? undefined,
      }));

    const recalculatedRoute = await recalculateRouteFromPassengers(
      remainingPassengers,
      normalizeRouteCoordinates(rideRow.routeCoordinates),
    );

    await txClient.rideStop.deleteMany({ where: { rideId: rideRow.id } });
    const stopRows = buildRideStopRows(rideRow.id, recalculatedRoute.stops);
    if (stopRows.length > 0) {
      await txClient.rideStop.createMany({ data: stopRows });
    }

    await txClient.ride.update({
      where: { id: rideRow.id },
      data: {
        routeCoordinates:
          recalculatedRoute.coordinates as unknown as Prisma.InputJsonValue,
      },
    });

    await txClient.trip.updateMany({
      where: { id: tripIdStr },
      data: {
        rideId: null,
        status: "submitted",
        driverId: null,
        assignedDriver: Prisma.DbNull,
        seatNumbers: [],
      },
    });

    const refreshed = await findRideDto(rideRow.id, txClient);
    if (!refreshed) throw new Error("Ride not found");
    return refreshed;
  };

  return tx ? run(tx) : withTx(run);
}

async function recalculateRoute(rideId: string, tx?: TxClient) {
  const rideIdStr = String(rideId);
  const preDb = tx ?? prisma;
  const rideRow = await findRideRow(rideIdStr, preDb);
  if (!rideRow) throw new Error("Ride not found");

  const routePassengers: RoutePassenger[] = rideRow.passengers.map((p) => ({
    pickupOrder: p.pickupOrder,
    dropoffOrder: p.dropoffOrder,
    numberOfPassengers: p.numberOfPassengers,
    pickup: {
      address: p.pickupAddress,
      lat: p.pickupLat,
      lng: p.pickupLng,
    },
    dropoff: {
      address: p.dropoffAddress,
      lat: p.dropoffLat,
      lng: p.dropoffLng,
    },
    pickupStation: toStation(p.pickupStation) ?? undefined,
    dropoffStation: toStation(p.dropoffStation) ?? undefined,
  }));

  const recalculatedRoute = await recalculateRouteFromPassengers(
    routePassengers,
    normalizeRouteCoordinates(rideRow.routeCoordinates),
  );

  const persist = async (txClient: TxClient) => {
    await txClient.rideStop.deleteMany({ where: { rideId: rideRow.id } });
    const stopRows = buildRideStopRows(rideRow.id, recalculatedRoute.stops);
    if (stopRows.length > 0) {
      await txClient.rideStop.createMany({ data: stopRows });
    }
    await txClient.ride.update({
      where: { id: rideRow.id },
      data: {
        routeCoordinates:
          recalculatedRoute.coordinates as unknown as Prisma.InputJsonValue,
      },
    });
    const refreshed = await findRideDto(rideRow.id, txClient);
    if (!refreshed) throw new Error("Ride not found");
    return refreshed;
  };

  return tx ? persist(tx) : withTx(persist);
}

async function getRideByPassengerIncluded(
  passengerId: string,
  tx?: TxClient,
) {
  const pid = String(passengerId);
  if (!isValidEntityId(pid)) return [];
  return findRideDtos(
    {
      passengers: {
        some: {
          OR: [{ tripId: pid }, { userId: pid }],
        },
      },
    },
    { orderBy: [{ date: "desc" }, { startTime: "asc" }] },
    tx ?? prisma,
  );
}

async function cancelRide(
  rideId: string,
  _reason?: string,
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);

  const run = async (txClient: TxClient) => {
    const rideRow = await findRideRow(rideIdStr, txClient);
    if (!rideRow) throw new Error("Ride not found");
    if (rideRow.status === "completed") {
      throw new Error("Completed rides cannot be deleted");
    }

    await txClient.ride.update({
      where: { id: rideRow.id },
      data: { status: "cancelled" },
    });

    const rideDto = mapRideToDto(rideRow);
    const tripIds = collectRideTripIds(rideDto);
    const ridePickupStatusByTripId = new Map(
      rideRow.passengers.map((passenger) => [
        passenger.tripId,
        String(passenger.status ?? "waiting"),
      ]),
    );

    const linkedTrips =
      tripIds.length > 0
        ? await txClient.trip.findMany({
            where: { id: { in: tripIds } },
            select: { id: true, status: true },
          })
        : [];
    const cancellationPlan = getAdminRideCancellationPlan(
      linkedTrips.map((trip) => ({
        id: trip.id,
        status: trip.status,
        pickupStatus: ridePickupStatusByTripId.get(trip.id) ?? "waiting",
      })),
    );
    const notificationTripIds = linkedTrips
      .filter((trip) => trip.status !== "cancelled")
      .map((trip) => trip.id);

    if (cancellationPlan.resetTripIds.length > 0) {
      await txClient.trip.updateMany({
        where: {
          id: { in: cancellationPlan.resetTripIds },
          rideId: rideRow.id,
          status: {
            in: ["matched", "confirmed", "pickup_in_progress", "active"],
          },
        },
        data: {
          rideId: null,
          status: "submitted",
          driverId: null,
          assignedDriver: Prisma.DbNull,
          seatNumbers: [],
        },
      });
    }

    const preservedTrips =
      tripIds.length > 0
        ? await txClient.trip.findMany({
            where: { id: { in: tripIds }, rideId: rideRow.id },
            select: { id: true },
          })
        : [];
    const preservedTripIds = preservedTrips.map((trip) => trip.id);

    // Recurring driver Availability is never released/mutated by ride cancellation.
    const updatedRide = await findRideDto(rideRow.id, txClient);
    if (!updatedRide) throw new Error("Ride not found");

    return {
      ride: updatedRide,
      preservedTripIds,
      notificationTripIds,
    };
  };

  const result = tx ? await run(tx) : await withTx(run);
  await notifyRideCancellationPassengers({
    rideId: result.ride.id,
    tripIds: result.notificationTripIds,
  });
  return {
    ride: result.ride,
    preservedTripIds: result.preservedTripIds,
  };
}

function collectRideTripIds(ride: {
  passengers?: unknown;
  route?: unknown;
}): string[] {
  const ridePassengers = (ride.passengers ?? []) as unknown as Array<{
    tripId?: unknown;
  }>;
  const rideRoute = (ride.route ?? []) as unknown as unknown[];
  return [
    ...new Set(
      [
        ...ridePassengers.map((passenger) => String(passenger.tripId)),
        ...rideRoute
          .flatMap((stop: unknown) => {
            const s = stop as { boarding?: unknown[]; alighting?: unknown[] };
            return [
              ...(Array.isArray(s.boarding) ? s.boarding : []),
              ...(Array.isArray(s.alighting) ? s.alighting : []),
            ];
          })
          .map((passenger: unknown) =>
            String((passenger as { tripId?: unknown }).tripId),
          ),
      ].filter((tripId) => isValidEntityId(tripId)),
    ),
  ];
}

/**
 * Admin-only hard delete: restores linked Trips except terminal no-shows, then
 * permanently removes the Ride document.
 */
async function deleteRideAndRestoreTrips(
  rideId: string,
  tx?: TxClient,
) {
  const rideIdStr = String(rideId);
  if (!isValidEntityId(rideIdStr)) return null;

  const run = async (txClient: TxClient) => {
    const rideRow = await findRideRow(rideIdStr, txClient);
    if (!rideRow) return null;
    if (rideRow.status === "completed") {
      throw new Error("Completed rides cannot be deleted");
    }

    const tripIds = collectRideTripIds(mapRideToDto(rideRow));

    if (tripIds.length > 0) {
      await txClient.trip.updateMany({
        where: { id: { in: tripIds }, status: { not: "no_show" } },
        data: {
          rideId: null,
          status: "submitted",
          driverId: null,
          assignedDriver: Prisma.DbNull,
          seatNumbers: [],
        },
      });
      await txClient.trip.updateMany({
        where: { id: { in: tripIds }, status: "no_show" },
        data: {
          rideId: null,
          seatNumbers: [],
        },
      });
    }

    await txClient.ride.delete({ where: { id: rideRow.id } });
    return true;
  };

  return tx ? run(tx) : withTx(run);
}

async function cancelRideByDriver(
  rideId: string,
  driverUserId: string,
  reason?: string,
  tx?: TxClient,
) {
  const settings = await getAdminSettings();
  const rideIdStr = String(rideId);
  const driverIdStr = String(driverUserId);

  const run = async (txClient: TxClient) => {
    const rideRow = await findRideRow(rideIdStr, txClient);
    if (!rideRow) throw new Error("Ride not found");
    if (
      getDriverRideCancellationDecision("driver", rideRow.status) ===
      "use_incident_report"
    ) {
      throw new Error("USE_INCIDENT_REPORT");
    }
    if (rideRow.status === "completed") {
      throw new Error("Completed rides cannot be cancelled");
    }
    if (rideRow.status === "cancelled") {
      throw new Error("Ride is already cancelled");
    }
    if (String(rideRow.driverId) !== driverIdStr) {
      throw new Error("Unauthorized to cancel this ride");
    }

    const evaluation = getCancellationTier(
      rideRow.date,
      new Date(),
      settings.availabilityLockTime,
      settings.cancellationTiers,
    );

    if (evaluation.action === "blocked") {
      throw new Error(
        "Cancellation is not allowed between 5:00 PM and 7:00 PM.",
      );
    }

    let penaltyAmount = 0;
    const availabilityRemoved = false; // recurring Availability is never removed by cancellation
    const totalCostEgp = fromMinor(rideRow.totalCostMinor);

    if (evaluation.action === "free") {
      // no-op: recurring driver Availability stays untouched
    } else {
      // Penalty applies
      penaltyAmount = Math.round(
        (totalCostEgp * evaluation.penaltyPercent) / 100,
      );

      if (penaltyAmount > 0) {
        const appliedAt = new Date();
        const lockedWallet = await lockOrCreateWallet(txClient, driverIdStr);
        const application = computePenaltyApplication({
          balanceEgp: fromMinor(lockedWallet.balance_minor),
          owedEgp: fromMinor(lockedWallet.owed_minor),
          penaltyEgp: penaltyAmount,
        });

        const nextBalanceMinor = toMinor(application.newBalanceEgp);
        const nextOwedMinor = toMinor(application.newOwedEgp);
        const deductedMinor = toMinor(application.deductedEgp);

        await txClient.wallet.update({
          where: { userId: driverIdStr },
          data: {
            balanceMinor: nextBalanceMinor,
            owedMinor: nextOwedMinor,
            totalDebitedMinor:
              lockedWallet.total_debited_minor + deductedMinor,
            lastTransactionAt: appliedAt,
          },
        });

        if (deductedMinor > BigInt(0)) {
          await txClient.walletTransaction.create({
            data: {
              id: newEntityId(),
              userId: driverIdStr,
              type: "cancellation_penalty",
              amountMinor: deductedMinor,
              status: "completed",
              description: `Cancellation penalty (${evaluation.penaltyPercent}%) for ride #${rideRow.rideNumber || rideRow.id}`,
              balanceAfterMinor: nextBalanceMinor,
              rideId: rideRow.id,
            },
          });
        }

        await txClient.auditLog.create({
          data: {
            id: newEntityId(),
            userId: driverIdStr,
            driverId: driverIdStr,
            rideId: rideRow.id,
            status: "cancelled",
            action: "driver_penalty_applied",
            description: "Driver cancellation penalty applied.",
            actorType: "driver",
            actorId: driverIdStr,
            actionTimestamp: appliedAt,
            metadata: {
              tier: evaluation.tierLabel,
              penaltyEgp: penaltyAmount,
              deductedEgp: application.deductedEgp,
              addedDebtEgp: application.addedDebtEgp,
            },
          },
        });
      }

      // Recurring driver Availability stays untouched regardless of penalty.
    }

    // Set ride status and cancellation metadata
    const cancelledAt = new Date();
    await txClient.ride.update({
      where: { id: rideRow.id },
      data: {
        status: "cancelled",
        cancellation: {
          cancelledAt: cancelledAt.toISOString(),
          tier: evaluation.tierLabel,
          penaltyPercent: evaluation.penaltyPercent,
          penaltyAmount,
          availabilityRemoved,
          reason: reason || "Cancelled by driver",
        } as Prisma.InputJsonValue,
      },
    });

    // Unlink trips / notify passengers
    const tripIds = rideRow.passengers
      .map((p) => String(p.tripId))
      .filter((id) => isValidEntityId(id));
    const notificationTrips =
      tripIds.length > 0
        ? await txClient.trip.findMany({
            where: {
              id: { in: tripIds },
              status: { not: "cancelled" },
            },
            select: { id: true },
          })
        : [];

    if (tripIds.length > 0) {
      await txClient.trip.updateMany({
        where: { id: { in: tripIds } },
        data: {
          rideId: null,
          status: "submitted",
          driverId: null,
          assignedDriver: Prisma.DbNull,
          seatNumbers: [],
        },
      });
    }

    const updatedRide = await findRideDto(rideRow.id, txClient);
    if (!updatedRide) throw new Error("Ride not found");

    return {
      ride: updatedRide,
      notificationTripIds: notificationTrips.map((t) => t.id),
    };
  };

  const result = tx ? await run(tx) : await withTx(run);
  await notifyRideCancellationPassengers({
    rideId: result.ride.id,
    tripIds: result.notificationTripIds,
  });
  return result.ride;
}

export {
  createRide,
  getRideById,
  getDriverRide,
  getRideByNumber,
  getRidesByDriver,
  getRideByPassengerIncluded,
  getActiveRideForDriver,
  listDriverRideOffers,
  getRideByAvailability,
  updateRideStatus,
  updatePassengerStatusInRide,
  addPassengerToRide,
  removePassengerFromRide,
  recalculateRoute,
  cancelRide,
  cancelRideByDriver,
  deleteRideAndRestoreTrips,
};
