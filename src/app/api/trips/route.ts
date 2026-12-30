import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import type { CurrencyCode, Gender, Prisma, RideType } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { newEntityId, nextPublicNumber } from "@/lib/db/ids";
import { toMinor, toOptionalMinor } from "@/lib/db/money";
import { acquireTripSpacingLock } from "@/lib/db/spatial";
import { isTransientTxConflict } from "@/lib/repositories/booking.repo";
import {
  isMultiDayRequestsEnabled,
  shouldCreateRequestGroup,
} from "@/lib/config/featureFlags";
import { logMultiDayEvent } from "@/lib/logging/multiday";
import { getMapSettings } from "@/lib/maps/settings";
import {
  VEHICLES,
  computePrivateTripPriceEgp,
  computeTripPriceEgp,
  priceForSelectedDate,
} from "@/lib/config/vehicles";
import {
  getTripPassengerCount,
  isVehiclePassengerCountAllowed,
} from "@/lib/rideCapacity";
import { getCurrencyConfig } from "@/lib/config/regions";
import { resolveActiveRegion } from "@/lib/regions/resolveActiveRegion";
import { bookingWindow } from "@/lib/time/bookingDates";
import { fetchDirections } from "@/app/api/directions/route";
import { getVerifiedRoute } from "@/lib/pricing/verifiedRoute";
import {
  ARRIVAL_SLOT_END_MIN,
  ARRIVAL_SLOT_START_MIN,
  snapToArrivalSlotMidpoint,
  toMinutes,
} from "@/lib/time/pickupWindow";
import { HOLDING_TRIP_STATUSES } from "@/lib/validation/tripSpacing";
import { getVehicles } from "@/lib/db/getVehicles";
import {
  findNearestStations,
  findNearestStation,
  type Station as GeoStation,
  type StationOption,
} from "@/lib/geo/stations";
import { isPointInAnyZone, isPointInZone } from "@/lib/geo/zones";
import { loadServiceZones } from "@/lib/geo/zones.server";
import type { StopInput, TripInput } from "@/types/forms";
import type { PaymentStatus } from "@/types/booking";
import { listUserTrips } from "@/lib/services/trips";
import {
  createNotification,
  createNotifications,
} from "@/lib/notifications/createNotification";
import {
  buildWaitingListCreatedTripBatchAdminNotifications,
  getSharedRideWaitingListEnabled,
  shouldCreateWaitingListRequest,
} from "@/lib/admin/waitingList";
import {
  buildTripBatchResponse,
  getInitialTripBookingState,
  getTripBatchDateValidationError,
  getTripBatchPayloadError,
  MAX_PENDING_UNPAID_TRIPS,
} from "@/lib/tripBooking";
import {
  createTripBatchWith,
  TooManyPendingTripsError,
  TripBatchSpacingConflictError,
  type PreparedTripBatchCandidate,
} from "@/lib/tripBatchCreation";
import {
  createRequestGroupWith,
  RequestGroupPromoError,
} from "@/lib/requestGroupCreation";
import {
  applyPromoCodeToTrip,
  computePromoDiscountedPrice,
  normalizePromoCode,
} from "@/lib/promoCode";
import { expireStaleForUser } from "@/lib/services/requests";
import {
  notifyAdminsOfWaitingListRequest,
  notifyAdminsOfWaitingListTripBatch,
} from "@/lib/notifications/adminActivity";

function stationPayload(
  station: Pick<GeoStation, "id" | "lat" | "lng" | "name" | "regionCode">,
) {
  return {
    id: station.id,
    regionCode: station.regionCode ?? undefined,
    lat: station.lat,
    lng: station.lng,
    name: station.name,
  };
}

const PAYMENT_STATUSES = new Set<PaymentStatus>([
  "pending",
  "paid",
  "partially_refunded",
  "failed",
  "refunded",
  "expired",
]);

interface BuiltTripRecord {
  id: string;
  tripNumber: number;
  date: string;
  priceEgp: number;
  status: string;
  paymentStatus: string;
  data: Prisma.TripUncheckedCreateInput;
  passengers: Array<{
    idx: number;
    sameAsMain: boolean;
    pickup: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    dropoff: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  }>;
  stops: Array<{
    idx: number;
    pointAddress: string;
    pointLat: number;
    pointLng: number;
    alighting: number;
    boarding: number;
    waitingMinutes: number;
  }>;
}

interface BuiltRequestRecord {
  id: string;
  amountEgp: number;
  status: string;
  paymentStatus: string;
  data: Prisma.RequestUncheckedCreateInput;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const page =
    Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const payment = searchParams.get("paymentStatus");
  const vehicleType = searchParams.get("vehicleType");

  if (payment && !PAYMENT_STATUSES.has(payment as PaymentStatus)) {
    return NextResponse.json(
      { error: "Invalid paymentStatus" },
      { status: 400 },
    );
  }
  if (vehicleType && !(vehicleType in VEHICLES)) {
    return NextResponse.json({ error: "Invalid vehicleType" }, { status: 400 });
  }

  const result = await listUserTrips(session.userId, {
    page,
    paymentStatus: payment as PaymentStatus | undefined,
    vehicleType: vehicleType ?? undefined,
  });
  return NextResponse.json(
    {
      data: result.rows,
      page: result.page,
      pageSize: 12,
      total: result.total,
      totalPages: Math.ceil(result.total / 12),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.userId;
  await expireStaleForUser(userId);
  let requestGroupEnabledForRequest = false;
  let requestGroupIdForLog: string | null = null;
  let requestGroupDateCount = 0;
  let requestGroupTripCount = 0;

  let body: {
    cityCode?: string;
    date?: string;
    dates?: string[];
    trips: TripInput[];
    note?: string;
    promoCode?: string | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (body.cityCode !== undefined && typeof body.cityCode !== "string") {
    return NextResponse.json({ error: "Invalid City/State." }, { status: 400 });
  }

  const { trips } = body;
  const rawDates: unknown = body.dates ?? (body.date ? [body.date] : []);
  const promoCodeInput =
    typeof body.promoCode === "string" ? body.promoCode : "";
  const promoCode = promoCodeInput.trim()
    ? normalizePromoCode(promoCodeInput)
    : null;
  const note =
    typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";

  if (!Array.isArray(rawDates) || rawDates.length === 0) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  if (rawDates.some((date) => typeof date !== "string")) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  const dates = [...(rawDates as string[])].sort();
  if (!Array.isArray(trips) || trips.length === 0) {
    return NextResponse.json({ error: "Invalid trips" }, { status: 400 });
  }
  const tripCountError = getTripBatchPayloadError(dates.length, trips.length);
  if (tripCountError) {
    return NextResponse.json(
      { errorCode: tripCountError, error: tripCountError },
      { status: 400 },
    );
  }
  if (trips.length !== 1) {
    return NextResponse.json({ error: "Invalid trips" }, { status: 400 });
  }

  for (const trip of trips) {
    if (
      !Number.isFinite(trip.distanceKm) ||
      trip.distanceKm < 0 ||
      !Number.isFinite(trip.durationMinutes) ||
      trip.durationMinutes < 0
    ) {
      return NextResponse.json(
        { error: "Invalid route data" },
        { status: 400 },
      );
    }
  }

  const activeRegion = await resolveActiveRegion({
    userId,
    requestedCity: body.cityCode,
  });
  const allowedBookingDates = bookingWindow(
    new Date(),
    activeRegion.config.timezone,
  );
  const dateValidationError = getTripBatchDateValidationError(
    rawDates as string[],
    allowedBookingDates,
  );
  if (dateValidationError?.code === "TOO_MANY_DATES") {
    return NextResponse.json(
      {
        errorCode: dateValidationError.code,
        error: dateValidationError.code,
      },
      { status: 400 },
    );
  }
  if (dateValidationError?.code === "DUPLICATE_DATES") {
    return NextResponse.json(
      { errorCode: "DUPLICATE_DATES", error: "DUPLICATE_DATES" },
      { status: 400 },
    );
  }
  if (dateValidationError?.code === "INVALID_DATE") {
    return NextResponse.json(
      { error: `Invalid or out-of-window date: ${dateValidationError.date}` },
      { status: 400 },
    );
  }
  const userRegion = activeRegion.code;
  const mapSettings = await getMapSettings(userRegion, activeRegion.cityCode);
  const vehiclesMap = await getVehicles(userRegion, activeRegion.cityCode);
  const zoneFeatures = await loadServiceZones(
    userRegion,
    activeRegion.cityCode,
  );
  if (!zoneFeatures.length) {
    return NextResponse.json(
      { error: "Service zones are not configured for this City/State." },
      { status: 503 },
    );
  }
  for (const trip of trips) {
    for (const point of [trip.pickup, trip.dropoff]) {
      if (!point || !isPointInAnyZone([point.lng, point.lat], zoneFeatures)) {
        return NextResponse.json(
          {
            error:
              "Pickup and dropoff must be inside the selected City/State’s service area.",
          },
          { status: 400 },
        );
      }
    }
  }
  const usesStationsForPoint = (
    point: { lat: number; lng: number },
    vehicleType: string,
  ) => {
    if (mapSettings.stationAssignmentMode !== "zones") {
      return vehiclesMap[vehicleType]?.ride === "shared";
    }
    const pointIsInZoneList = (zoneIds: string[]) =>
      zoneFeatures.some(
        (feature) =>
          feature.id != null &&
          zoneIds.includes(String(feature.id)) &&
          isPointInZone([point.lng, point.lat], feature),
      );
    if (pointIsInZoneList(mapSettings.directPointZoneIds)) return false;
    return pointIsInZoneList(mapSettings.stationZoneIds);
  };
  const allowedVehicleSet = new Set(
    Object.values(vehiclesMap)
      .filter((vehicle) => vehicle.active !== false)
      .map((vehicle) => vehicle.key),
  );
  const stationDocs = await prisma.station.findMany({
    where: {
      regionCode: userRegion,
      cityCode: activeRegion.cityCode,
      active: true,
    },
  });
  const canonicalStations: GeoStation[] = stationDocs.map((station) => ({
    id: station.objectId,
    regionCode: station.regionCode ?? undefined,
    name: station.name || station.direction || "",
    direction: station.direction,
    stationType: station.stationType ?? "",
    lat: station.lat,
    lng: station.lng,
    popupInfo: [station.direction, station.landmark, station.stationType]
      .filter(Boolean)
      .join("\n"),
  }));

  interface ServerTrip {
    pickup: { address: string; lat: number; lng: number };
    dropoff: { address: string; lat: number; lng: number };
    vehicleType: string;
    rideType: RideType;
    arrivalTime: string;
    pickupTime: string;
    distanceKm: number;
    durationMinutes: number;
    routeCoordinates?: [number, number][];
    priceEgp: number;
    extraPassengers: number;
    preferedGender: Gender | null;
    numberOfPassengers: number;
    stops: StopInput[];
    passengers: {
      sameAsMain: boolean;
      pickup: { address: string; lat: number; lng: number } | null;
      dropoff: { address: string; lat: number; lng: number } | null;
    }[];
    pickupStation?: { id: number; lat: number; lng: number; name: string };
    dropoffStation?: { id: number; lat: number; lng: number; name: string };
    pickupStationOptions?: StationOption[];
    dropoffStationOptions?: StationOption[];
    walkingMinToStation?: number;
    walkingMinFromStation?: number;
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { gender: true },
  });
  if (!currentUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  const currentUserGender: Gender | null =
    currentUser.gender === "male" || currentUser.gender === "female"
      ? currentUser.gender
      : null;

  const serverTrips: ServerTrip[] = [];
  for (const t of trips) {
    if (
      t.sameGenderPreference !== undefined &&
      typeof t.sameGenderPreference !== "boolean"
    ) {
      return NextResponse.json(
        { error: "Invalid sameGenderPreference" },
        { status: 400 },
      );
    }
    if (t.sameGenderPreference && !currentUserGender) {
      return NextResponse.json(
        { error: "Select your gender before requesting a same-gender ride." },
        { status: 400 },
      );
    }
    const preferedGender = t.sameGenderPreference ? currentUserGender : null;

    if (!t.pickup?.address || !t.dropoff?.address) {
      return NextResponse.json(
        { error: "Missing pickup/dropoff" },
        { status: 400 },
      );
    }
    if (!allowedVehicleSet.has(t.vehicleType)) {
      return NextResponse.json(
        { error: "Invalid vehicleType" },
        { status: 400 },
      );
    }
    const vKey = t.vehicleType;
    const vehicle = vehiclesMap[vKey];
    const tripRideType: RideType =
      vehicle.ride === "shared" ? "shared" : "private";
    const vehicleCapacity = vehicle.capacity;
    if (!Number.isInteger(vehicleCapacity) || vehicleCapacity < 1) {
      return NextResponse.json(
        { error: "Vehicle capacity is not configured for this region." },
        { status: 503 },
      );
    }
    const requestedPassengerCount = Number(t.numberOfPassengers ?? 1);
    const numberOfPassengers = getTripPassengerCount(
      vKey,
      requestedPassengerCount,
      Number(t.extraPassengers ?? 0),
      tripRideType,
    );
    if (
      !Number.isInteger(requestedPassengerCount) ||
      requestedPassengerCount < 1 ||
      !isVehiclePassengerCountAllowed(vKey, numberOfPassengers, vehicleCapacity)
    ) {
      return NextResponse.json(
        {
          error: "VEHICLE_CAPACITY_EXCEEDED",
          max: vehicleCapacity,
        },
        { status: 400 },
      );
    }
    if (t.routeCoordinates != null) {
      if (
        !Array.isArray(t.routeCoordinates) ||
        t.routeCoordinates.length > 5000 ||
        t.routeCoordinates.some(
          (coordinate) =>
            !Array.isArray(coordinate) ||
            coordinate.length !== 2 ||
            !Number.isFinite(coordinate[0]) ||
            !Number.isFinite(coordinate[1]) ||
            coordinate[0] < -90 ||
            coordinate[0] > 90 ||
            coordinate[1] < -180 ||
            coordinate[1] > 180,
        )
      ) {
        return NextResponse.json(
          { error: "Invalid route geometry" },
          { status: 400 },
        );
      }
    }

    if (tripRideType === "private") {
      if (!t.pickupTime || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.pickupTime)) {
        return NextResponse.json(
          { error: "Invalid pickupTime" },
          { status: 400 },
        );
      }

      if (!Array.isArray(t.stops) || t.stops.length > 4) {
        return NextResponse.json({ error: "Invalid stops" }, { status: 400 });
      }

      const stops: StopInput[] = [];
      let onboard = numberOfPassengers;
      for (const stop of t.stops) {
        if (
          !stop.point?.address ||
          !Number.isFinite(stop.point.lat) ||
          !Number.isFinite(stop.point.lng) ||
          !Number.isInteger(stop.alighting) ||
          !Number.isInteger(stop.boarding) ||
          !Number.isInteger(stop.waitingMinutes) ||
          stop.alighting < 0 ||
          stop.boarding < 0 ||
          stop.waitingMinutes < 0
        ) {
          return NextResponse.json({ error: "Invalid stop" }, { status: 400 });
        }
        if (stop.alighting > onboard - 1) {
          return NextResponse.json(
            { error: "At least one passenger must remain onboard" },
            { status: 400 },
          );
        }
        const afterAlighting = onboard - stop.alighting;
        if (stop.boarding > vehicleCapacity - afterAlighting) {
          return NextResponse.json(
            { error: "VEHICLE_CAPACITY_EXCEEDED", max: vehicleCapacity },
            { status: 400 },
          );
        }
        onboard = afterAlighting + stop.boarding;
        stops.push({
          point: {
            address: stop.point.address,
            lat: stop.point.lat,
            lng: stop.point.lng,
          },
          alighting: stop.alighting,
          boarding: stop.boarding,
          waitingMinutes: stop.waitingMinutes,
        });
      }

      const distinctPassengers = (t.passengers ?? []).filter(
        (passenger) =>
          !passenger.sameAsMain && passenger.pickup && passenger.dropoff,
      );
      if (stops.length > 0 && distinctPassengers.length > 0) {
        return NextResponse.json(
          { error: "Stop points cannot be combined with passenger detours" },
          { status: 400 },
        );
      }
      const serverPassengers = (t.passengers ?? []).map((passenger) =>
        passenger.sameAsMain || !passenger.pickup || !passenger.dropoff
          ? { sameAsMain: true, pickup: null, dropoff: null }
          : {
              sameAsMain: false,
              pickup: passenger.pickup,
              dropoff: passenger.dropoff,
            },
      );

      const submittedLegs = t.routeLegs ?? [];
      if (
        submittedLegs.length !== stops.length + 1 ||
        submittedLegs.some(
          (leg) =>
            !Number.isFinite(leg.distanceKm) ||
            leg.distanceKm < 0 ||
            (leg.passengers != null &&
              (!Number.isInteger(leg.passengers) || leg.passengers < 1)),
        )
      ) {
        return NextResponse.json(
          { error: "Invalid route legs" },
          { status: 400 },
        );
      }
      if (!Number.isFinite(t.durationMinutes) || t.durationMinutes < 0) {
        return NextResponse.json(
          { error: "Invalid trip durationMinutes" },
          { status: 400 },
        );
      }
      const pickupTime = t.pickupTime;
      const arrivalTime = t.arrivalTime;
      if (!arrivalTime || !/^\d{2}:\d{2}$/.test(arrivalTime)) {
        return NextResponse.json(
          { error: "Invalid arrivalTime" },
          { status: 400 },
        );
      }
      const waitingMinutes = stops.reduce(
        (sum, stop) => sum + stop.waitingMinutes,
        0,
      );

      const zoneBasedStations = mapSettings.stationAssignmentMode === "zones";
      const pickupNeedsStation =
        zoneBasedStations && usesStationsForPoint(t.pickup, vKey);
      const dropoffNeedsStation =
        zoneBasedStations && usesStationsForPoint(t.dropoff, vKey);
      const pickupStationOptions = pickupNeedsStation
        ? findNearestStations(
            t.pickup.lat,
            t.pickup.lng,
            canonicalStations,
            vKey,
          )
        : [];
      const dropoffStationOptions = dropoffNeedsStation
        ? findNearestStations(
            t.dropoff.lat,
            t.dropoff.lng,
            canonicalStations,
            vKey,
          )
        : [];
      const selectedPickup = pickupStationOptions.find(
        (station) => station.id === t.pickupStation?.id,
      );
      const selectedDropoff = dropoffStationOptions.find(
        (station) => station.id === t.dropoffStation?.id,
      );
      if (
        (pickupNeedsStation && !selectedPickup) ||
        (dropoffNeedsStation && !selectedDropoff) ||
        (!pickupNeedsStation && t.pickupStation) ||
        (!dropoffNeedsStation && t.dropoffStation)
      ) {
        return NextResponse.json(
          {
            error:
              "The selected station no longer matches the configured zones. Please review the trip locations.",
          },
          { status: 400 },
        );
      }

      const privateRoutePoints =
        stops.length > 0
          ? [
              selectedPickup ?? t.pickup,
              ...stops.map((stop) => stop.point!),
              selectedDropoff ?? t.dropoff,
            ]
          : distinctPassengers.length > 0
            ? [
                t.pickup,
                ...distinctPassengers.map((passenger) => passenger.pickup!),
                ...distinctPassengers.map((passenger) => passenger.dropoff!),
                t.dropoff,
              ]
            : [selectedPickup ?? t.pickup, selectedDropoff ?? t.dropoff];
      const verifiedPrivateRoute = await getVerifiedRoute(
        privateRoutePoints,
        fetchDirections,
      );
      if (!verifiedPrivateRoute) {
        return NextResponse.json(
          { error: "Could not verify the driving route. Please try again." },
          { status: 503 },
        );
      }
      if (distinctPassengers.length > 0) {
        const verifiedBaseRoute = await getVerifiedRoute(
          [t.pickup, t.dropoff],
          fetchDirections,
        );
        if (
          !verifiedBaseRoute ||
          verifiedPrivateRoute.distanceKm > verifiedBaseRoute.distanceKm * 1.25
        ) {
          return NextResponse.json(
            { error: "Passenger detours exceed the allowed route limit." },
            { status: 400 },
          );
        }
      }
      let passengersOnboard = numberOfPassengers;
      const routeLegs = verifiedPrivateRoute.legs.map((verifiedLeg, index) => {
        const leg = {
          distanceKm: verifiedLeg.distanceKm,
          passengers: passengersOnboard,
        };
        const stop = stops[index];
        if (stop) passengersOnboard += stop.boarding - stop.alighting;
        return leg;
      });
      const priceEgp = computePrivateTripPriceEgp(
        routeLegs,
        waitingMinutes,
        vKey,
        vehiclesMap,
      );

      const nearPickup = zoneBasedStations
        ? selectedPickup
        : findNearestStation(
            t.pickup.lat,
            t.pickup.lng,
            canonicalStations,
            vKey,
          );
      const nearDropoff = zoneBasedStations
        ? selectedDropoff
        : findNearestStation(
            t.dropoff.lat,
            t.dropoff.lng,
            canonicalStations,
            vKey,
          );

      serverTrips.push({
        pickup: t.pickup,
        dropoff: t.dropoff,
        vehicleType: vKey,
        rideType: tripRideType,
        arrivalTime,
        pickupTime,
        distanceKm: verifiedPrivateRoute.distanceKm,
        durationMinutes: Math.round(Number(t.durationMinutes)),
        routeCoordinates: verifiedPrivateRoute.coordinates,
        priceEgp,
        extraPassengers: 0,
        preferedGender,
        numberOfPassengers,
        stops,
        passengers: serverPassengers,
        ...(nearPickup && {
          pickupStation: stationPayload(nearPickup),
        }),
        ...(nearDropoff && {
          dropoffStation: stationPayload(nearDropoff),
        }),
        ...(pickupNeedsStation && {
          pickupStationOptions,
          walkingMinToStation: selectedPickup?.walkingMin,
        }),
        ...(dropoffNeedsStation && {
          dropoffStationOptions,
          walkingMinFromStation: selectedDropoff?.walkingMin,
        }),
      });
      continue;
    }

    if (!t.arrivalTime || !/^\d{2}:\d{2}$/.test(t.arrivalTime)) {
      return NextResponse.json(
        { error: "Invalid arrivalTime" },
        { status: 400 },
      );
    }
    const pickupNeedsStation = usesStationsForPoint(t.pickup, vKey);
    const dropoffNeedsStation = usesStationsForPoint(t.dropoff, vKey);
    if (
      (pickupNeedsStation && !Number.isInteger(t.pickupStation?.id)) ||
      (dropoffNeedsStation && !Number.isInteger(t.dropoffStation?.id)) ||
      (!pickupNeedsStation && t.pickupStation) ||
      (!dropoffNeedsStation && t.dropoffStation)
    ) {
      return NextResponse.json(
        {
          error:
            "The selected station no longer matches the configured zones. Please review the trip locations.",
        },
        { status: 400 },
      );
    }

    const pickupStationOptions = pickupNeedsStation
      ? findNearestStations(t.pickup.lat, t.pickup.lng, canonicalStations, vKey)
      : [];
    const dropoffStationOptions = dropoffNeedsStation
      ? findNearestStations(
          t.dropoff.lat,
          t.dropoff.lng,
          canonicalStations,
          vKey,
        )
      : [];
    const selectedPickup = pickupStationOptions.find(
      (station) => station.id === t.pickupStation?.id,
    );
    const selectedDropoff = dropoffStationOptions.find(
      (station) => station.id === t.dropoffStation?.id,
    );
    if (
      (pickupNeedsStation && !selectedPickup) ||
      (dropoffNeedsStation && !selectedDropoff)
    ) {
      return NextResponse.json(
        { error: "Invalid station selection" },
        { status: 400 },
      );
    }

    const verifiedSharedRoute = await getVerifiedRoute(
      [selectedPickup ?? t.pickup, selectedDropoff ?? t.dropoff],
      fetchDirections,
    );
    if (!verifiedSharedRoute) {
      return NextResponse.json(
        { error: "Could not verify the driving route. Please try again." },
        { status: 503 },
      );
    }

    const pickupTime = t.pickupTime;
    if (!pickupTime || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupTime)) {
      return NextResponse.json(
        { error: "Invalid pickupTime" },
        { status: 400 },
      );
    }
    if (!t.arrivalTime || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.arrivalTime)) {
      return NextResponse.json(
        { error: "Invalid arrivalTime" },
        { status: 400 },
      );
    }
    const arrivalMinutes = toMinutes(t.arrivalTime);
    if (
      arrivalMinutes < ARRIVAL_SLOT_START_MIN ||
      arrivalMinutes >= ARRIVAL_SLOT_END_MIN
    ) {
      return NextResponse.json(
        { error: "Invalid arrivalTime" },
        { status: 400 },
      );
    }
    const arrivalTime = snapToArrivalSlotMidpoint(t.arrivalTime);
    const priceEgp = computeTripPriceEgp({
      distanceKm: verifiedSharedRoute.distanceKm,
      vehicleType: vKey,
      extraPassengers: Math.max(0, Math.round(Number(t.extraPassengers ?? 0))),
      vehiclesMap,
    });
    const extraPassengers = Math.max(
      0,
      Math.round(Number(t.extraPassengers ?? 0)),
    );

    serverTrips.push({
      pickup: {
        address: t.pickup.address,
        lat: t.pickup.lat,
        lng: t.pickup.lng,
      },
      dropoff: {
        address: t.dropoff.address,
        lat: t.dropoff.lat,
        lng: t.dropoff.lng,
      },
      vehicleType: vKey,
      rideType: tripRideType,
      arrivalTime,
      pickupTime,
      distanceKm: verifiedSharedRoute.distanceKm,
      durationMinutes: Math.round(Number(t.durationMinutes)),
      routeCoordinates: verifiedSharedRoute.coordinates,
      priceEgp,
      extraPassengers,
      preferedGender,
      numberOfPassengers,
      stops: [],
      passengers: [],
      ...(selectedPickup && {
        pickupStation: stationPayload(selectedPickup),
      }),
      ...(selectedDropoff && {
        dropoffStation: stationPayload(selectedDropoff),
      }),
      pickupStationOptions,
      dropoffStationOptions,
      ...(selectedPickup && {
        walkingMinToStation: selectedPickup.walkingMin,
      }),
      ...(selectedDropoff && {
        walkingMinFromStation: selectedDropoff.walkingMin,
      }),
    });
  }

  const batchId = randomUUID();
  const tripInstances = dates.map((date) => ({
    id: newEntityId(),
    date,
    cycleIndex: 0,
    trip: serverTrips[0],
  }));
  const hasSharedRide = serverTrips.some((trip) => trip.rideType === "shared");
  const settings = await prisma.adminSettings.findFirst({
    orderBy: { createdAt: "asc" },
    select: { sharedRideWaitingListEnabled: true },
  });
  const sharedRideWaitingListEnabled = getSharedRideWaitingListEnabled(
    settings?.sharedRideWaitingListEnabled,
  );
  const isWaitingListTrip = shouldCreateWaitingListRequest(
    hasSharedRide,
    sharedRideWaitingListEnabled,
  );
  const batchCandidates = tripInstances.map((instance) => ({
    id: instance.id,
    date: instance.date,
    arrivalTime: instance.trip.arrivalTime,
    basePriceEgp:
      instance.trip.rideType === "private"
        ? 0
        : priceForSelectedDate(
            instance.trip.priceEgp,
            instance.date,
            dates,
            allowedBookingDates,
          ),
    promoEligible: instance.trip.rideType !== "private",
    countsTowardPendingLimit:
      isWaitingListTrip || instance.trip.rideType !== "private",
    payload: instance,
  }));
  const requiresPayment =
    !isWaitingListTrip &&
    serverTrips.some((trip) => trip.rideType !== "private");
  const hasPromoEligibleTrips = batchCandidates.some(
    (candidate) => candidate.promoEligible !== false,
  );
  const currencyCode = getCurrencyConfig(userRegion).code as CurrencyCode;

  try {
    const requestGroupEnabled = shouldCreateRequestGroup(
      isMultiDayRequestsEnabled(userId),
      dates.length,
    );
    const requestId = requestGroupEnabled ? newEntityId() : null;
    requestGroupEnabledForRequest = requestGroupEnabled;
    requestGroupIdForLog = requestId;
    requestGroupDateCount = dates.length;
    requestGroupTripCount = tripInstances.length;

    const batchStore = {
      async withTransaction<TResult>(
        work: (tx: TxClient) => Promise<TResult>,
      ) {
        return withTx(work);
      },
      async acquireLocks(tx: TxClient, selectedDates: readonly string[]) {
        for (const date of selectedDates) {
          await acquireTripSpacingLock(tx, userId, date);
        }
        await acquireTripSpacingLock(tx, userId, "pending-cap");
      },
      async countPendingUnpaid(tx: TxClient, pendingUserId: string) {
        return tx.trip.count({
          where: {
            userId: pendingUserId,
            OR: [
              {
                status: {
                  in: [
                    "pending_payment",
                    "waiting_list",
                    "private_ride_offered",
                  ],
                },
                paymentStatus: { in: ["pending", "failed"] },
              },
              {
                status: "approved",
                paymentStatus: { notIn: ["paid", "refunded", "expired"] },
              },
            ],
          },
        });
      },
      async findSpacingWindows(
        tx: TxClient,
        spacingUserId: string,
        selectedDates: readonly string[],
      ) {
        const existingTrips = await tx.trip.findMany({
          where: {
            userId: spacingUserId,
            date: { in: [...selectedDates] },
            status: { in: [...HOLDING_TRIP_STATUSES] },
          },
          select: {
            date: true,
            arrivalTime: true,
            status: true,
            requestId: true,
          },
        });
        return existingTrips.map((trip) => ({
          date: trip.date,
          arrivalTime: trip.arrivalTime,
          status: trip.status,
          requestId: trip.requestId ?? null,
        }));
      },
      async applyPromo(
        tx: TxClient,
        promoUserId: string,
        tripId: string,
      ) {
        if (!promoCode) return { success: false as const, message: "" };
        const result = await applyPromoCodeToTrip(
          promoCode,
          promoUserId,
          tripId,
          tx,
        );
        if (
          result.success &&
          result.discountType &&
          typeof result.discountValue === "number" &&
          result.promoCodeId &&
          result.usageId
        ) {
          return {
            success: true as const,
            discountType: result.discountType,
            discountValue: result.discountValue,
            promoCodeId: result.promoCodeId,
            usageId: result.usageId,
          };
        }
        return { success: false as const, message: result.message };
      },
      async insert(tx: TxClient, documents: BuiltTripRecord[]) {
        for (const doc of documents) {
          await tx.trip.create({ data: doc.data });
          if (doc.passengers.length > 0) {
            await tx.tripPassenger.createMany({
              data: doc.passengers.map((p) => ({
                id: newEntityId(),
                tripId: doc.id,
                idx: p.idx,
                sameAsMain: p.sameAsMain,
                pickup: p.pickup,
                dropoff: p.dropoff,
              })),
            });
          }
          if (doc.stops.length > 0) {
            await tx.tripStop.createMany({
              data: doc.stops.map((s) => ({
                id: newEntityId(),
                tripId: doc.id,
                idx: s.idx,
                pointAddress: s.pointAddress,
                pointLat: s.pointLat,
                pointLng: s.pointLng,
                alighting: s.alighting,
                boarding: s.boarding,
                waitingMinutes: s.waitingMinutes,
              })),
            });
          }
        }
      },
    };

    const buildTripDocument = async (
      candidate: PreparedTripBatchCandidate<(typeof tripInstances)[number]>,
      tx: TxClient,
    ): Promise<BuiltTripRecord> => {
      const instance = candidate.payload;
      const t = instance.trip;
      const tripNumber = await nextPublicNumber("trip", tx);
      const initialState = getInitialTripBookingState(
        isWaitingListTrip && !requestId,
        !isWaitingListTrip && t.rideType === "private",
      );
      const paidAt =
        !isWaitingListTrip && t.rideType === "private" ? new Date() : null;

      return {
        id: instance.id,
        tripNumber,
        date: candidate.date,
        priceEgp: candidate.priceEgp,
        status: initialState.status,
        paymentStatus: initialState.paymentStatus,
        data: {
          id: instance.id,
          tripNumber,
          regionCode: userRegion,
          cityCode: activeRegion.cityCode,
          currencyCode,
          userId,
          date: candidate.date,
          cycleIndex: instance.cycleIndex,
          requestId,
          batchId: requestId ? null : batchId,
          pickupAddress: t.pickup.address,
          pickupLat: t.pickup.lat,
          pickupLng: t.pickup.lng,
          dropoffAddress: t.dropoff.address,
          dropoffLat: t.dropoff.lat,
          dropoffLng: t.dropoff.lng,
          vehicleType: t.vehicleType,
          rideType: t.rideType,
          arrivalTime: t.arrivalTime,
          pickupTime: t.pickupTime,
          distanceKm: t.distanceKm,
          durationMinutes: t.durationMinutes,
          routeCoordinates: (t.routeCoordinates ?? null) as Prisma.InputJsonValue,
          basePriceMinor: toMinor(candidate.basePriceEgp),
          priceMinor: toMinor(candidate.priceEgp),
          appliedPromoCodeId: candidate.promoApply?.promoCodeId ?? null,
          promoDiscountType: candidate.promoApply?.discountType ?? null,
          promoDiscountValue: candidate.promoApply?.discountValue ?? null,
          promoDiscountMinor: candidate.promoApply
            ? toOptionalMinor(candidate.promoDiscountAmountEgp)
            : null,
          note: note || null,
          extraPassengers: t.extraPassengers,
          preferedGender: t.preferedGender,
          numberOfPassengers: t.numberOfPassengers,
          pickupStation: (t.pickupStation ?? null) as Prisma.InputJsonValue,
          dropoffStation: (t.dropoffStation ?? null) as Prisma.InputJsonValue,
          pickupStationOptions: (t.pickupStationOptions ??
            null) as unknown as Prisma.InputJsonValue,
          dropoffStationOptions: (t.dropoffStationOptions ??
            null) as unknown as Prisma.InputJsonValue,
          walkingMinToStation: t.walkingMinToStation ?? null,
          walkingMinFromStation: t.walkingMinFromStation ?? null,
          status: initialState.status,
          paymentStatus: initialState.paymentStatus,
          paidAt,
        },
        passengers: t.passengers.map((p, idx) => ({
          idx,
          sameAsMain: p.sameAsMain,
          pickup: (p.pickup ?? null) as Prisma.InputJsonValue,
          dropoff: (p.dropoff ?? null) as Prisma.InputJsonValue,
        })),
        stops: t.stops.map((s, idx) => ({
          idx,
          pointAddress: s.point!.address,
          pointLat: s.point!.lat,
          pointLng: s.point!.lng,
          alighting: s.alighting,
          boarding: s.boarding,
          waitingMinutes: s.waitingMinutes,
        })),
      };
    };

    const groupResult = requestId
      ? await createRequestGroupWith<
          TxClient,
          BuiltTripRecord,
          BuiltRequestRecord,
          (typeof tripInstances)[number]
        >(
          {
            ...batchStore,
            async saveRequest(tx: TxClient, request: BuiltRequestRecord) {
              await tx.request.create({ data: request.data });
            },
          },
          {
            userId,
            dates,
            allowedDates: allowedBookingDates,
            routeCount: serverTrips.length,
            cycleCount: trips.length,
            candidates: batchCandidates,
            maxPendingUnpaidTrips: MAX_PENDING_UNPAID_TRIPS,
            promoCode,
            computeDiscountedPrice: computePromoDiscountedPrice,
            buildDocument: buildTripDocument,
            buildRequest: (candidates, _documents, amountEgp) => {
              const status = isWaitingListTrip
                ? "waiting_list"
                : requiresPayment
                  ? "pending_payment"
                  : "submitted";
              const paymentStatus =
                isWaitingListTrip || requiresPayment ? "pending" : "paid";
              return {
                id: requestId,
                amountEgp,
                status,
                paymentStatus,
                data: {
                  id: requestId,
                  userId,
                  regionCode: userRegion,
                  cityCode: activeRegion.cityCode,
                  currencyCode,
                  dates: candidates.map((candidate) => candidate.date),
                  amountMinor: toMinor(amountEgp),
                  note,
                  paymentStatus,
                  status,
                  paidAt:
                    !isWaitingListTrip && !requiresPayment ? new Date() : null,
                },
              };
            },
          },
        )
      : null;

    const batchResult =
      groupResult ??
      (await createTripBatchWith<
        TxClient,
        BuiltTripRecord,
        (typeof tripInstances)[number]
      >(batchStore, {
        userId,
        dates,
        candidates: batchCandidates,
        maxPendingUnpaidTrips: MAX_PENDING_UNPAID_TRIPS,
        promoCode,
        computeDiscountedPrice: computePromoDiscountedPrice,
        buildDocument: buildTripDocument,
      }));

    const tripDocuments = batchResult.documents;
    if (groupResult) {
      const reqId = groupResult.request.id;
      const tripIds = tripDocuments.map((trip) => trip.id);
      logMultiDayEvent({
        event: "group_created",
        requestId: reqId,
        userId,
        counts: { dates: dates.length, trips: tripIds.length },
      });
      const amountEgp = groupResult.request.amountEgp;
      const promoCodeAppliedTrips = groupResult.candidates.filter(
        (candidate) => candidate.promoApply,
      ).length;
      const promoCodeApplied = promoCodeAppliedTrips > 0;
      const promoCodePartiallyApplied =
        promoCodeAppliedTrips > 0 &&
        promoCodeAppliedTrips < groupResult.candidates.length;
      const promoCodeUnavailable =
        Boolean(promoCode && hasPromoEligibleTrips) && !promoCodeApplied;
      const promoFailureMessage = groupResult.promoFailureMessage;

      if (isWaitingListTrip) {
        try {
          const routeSummary = `${serverTrips[0].pickup.address} → ${serverTrips[0].dropoff.address}`;
          await notifyAdminsOfWaitingListRequest({
            requestId: reqId,
            userId,
            tripCount: tripIds.length,
            date: dates[0],
            routeSummary,
          });
          const admins = await prisma.user.findMany({
            where: { role: "admin" },
            select: { id: true },
          });
          await createNotifications(
            admins.map((admin) => ({
              userId: admin.id,
              type: "waiting_list_created",
              title: "New multi-day shared-ride Request",
              body: `${tripIds.length} days are waiting for review: ${routeSummary}.`,
              titleAr: "طلب رحلة مشتركة متعدد الأيام",
              bodyAr: `${tripIds.length} أيام مستنية المراجعة: ${routeSummary}.`,
              data: {
                requestId: reqId,
                bookingId: reqId,
                tripIds,
                tripCount: tripIds.length,
                linkUrl: "/admin/waiting-list",
                linkLabel: "Review waiting list",
              },
            })),
          );
        } catch (error) {
          console.error(
            `[Waiting list] Admin notification failed for Request ${reqId}:`,
            error,
          );
        }
      }

      try {
        await createNotification({
          userId,
          type: "request_created",
          title: isWaitingListTrip
            ? "Your shared-ride Request was received"
            : requiresPayment
              ? "Your Request is ready for payment"
              : "Your private-ride Request is confirmed",
          body: isWaitingListTrip
            ? `Your ${tripIds.length}-day Request is waiting for review.`
            : requiresPayment
              ? `Your ${tripIds.length}-day Request is ready for payment.`
              : `Your ${tripIds.length}-day Request is confirmed at no charge.`,
          data: {
            requestId: reqId,
            bookingId: reqId,
            tripIds,
            linkUrl: "/my-trips",
            amountEgp,
            waitlist: isWaitingListTrip,
            requiresPayment,
          },
        });
      } catch (error) {
        console.error(
          `[Trip booking] Passenger notification failed for Request ${reqId}:`,
          error,
        );
      }

      return NextResponse.json(
        {
          requestId: reqId,
          bookingId: reqId,
          tripIds,
          trips: tripDocuments.map((trip) => ({
            id: trip.id,
            tripNumber: trip.tripNumber,
            date: trip.date,
            priceEgp: trip.priceEgp,
            status: trip.status,
            paymentStatus: trip.paymentStatus,
          })),
          amountEgp,
          status: groupResult.request.status,
          paymentStatus: groupResult.request.paymentStatus,
          waitlist: isWaitingListTrip,
          requiresPayment,
          promoCode,
          promoCodeApplied,
          promoCodeAppliedTrips,
          promoCodePartiallyApplied,
          promoCodeUnavailable,
          ...(promoFailureMessage
            ? { promoCodeMessage: promoFailureMessage }
            : {}),
        },
        { status: 201 },
      );
    }

    const batchResponse = buildTripBatchResponse({
      batchId,
      candidates: batchResult.candidates,
      waitlist: isWaitingListTrip,
    });
    const amountEgp = batchResponse.totalEgp;
    const promoCodeAppliedTrips = batchResult.candidates.filter(
      (candidate) => candidate.promoApply,
    ).length;
    const promoCodeApplied = promoCodeAppliedTrips > 0;
    const promoCodePartiallyApplied =
      promoCodeAppliedTrips > 0 &&
      promoCodeAppliedTrips < batchResult.candidates.length;
    const promoCodeUnavailable =
      Boolean(promoCode && hasPromoEligibleTrips) && !promoCodeApplied;
    const promoFailureMessage = batchResult.promoFailureMessage;
    const tripIds = tripDocuments.map((trip) => trip.id);
    const representativeTripId = tripIds[0];

    if (isWaitingListTrip) {
      try {
        await notifyAdminsOfWaitingListTripBatch({
          batchId,
          userId,
          tripCount: tripIds.length,
          date: dates[0],
          routeSummary: `${serverTrips[0].pickup.address} → ${serverTrips[0].dropoff.address}`,
        });
        const admins = await prisma.user.findMany({
          where: { role: "admin" },
          select: { id: true },
        });
        await createNotifications(
          buildWaitingListCreatedTripBatchAdminNotifications({
            adminIds: admins.map((admin) => admin.id),
            tripId: representativeTripId,
            batchId,
            tripCount: tripIds.length,
            routeSummary: `${serverTrips[0].pickup.address} → ${serverTrips[0].dropoff.address}`,
            date: dates[0],
          }),
        );
      } catch (error) {
        console.error(
          `[Waiting list] Admin notification failed for batch ${batchId}:`,
          error,
        );
      }
    }
    try {
      await createNotification({
        userId,
        type: "request_created",
        title: isWaitingListTrip
          ? "Shared-ride trips received"
          : requiresPayment
            ? "Trips ready for payment"
            : "Private trips confirmed",
        body: isWaitingListTrip
          ? `Your ${tripIds.length} shared-ride ${tripIds.length === 1 ? "trip is" : "trips are"} waiting for review.`
          : requiresPayment
            ? `Your ${tripIds.length} ${tripIds.length === 1 ? "trip is" : "trips are"} ready for payment.`
            : `Your ${tripIds.length} private ${tripIds.length === 1 ? "trip is" : "trips are"} confirmed at no charge.`,
        data: {
          batchId,
          tripIds,
          tripId: representativeTripId,
          linkUrl: "/my-trips",
          amountEgp,
          waitlist: isWaitingListTrip,
          requiresPayment,
        },
      });
    } catch (error) {
      console.error(
        `[Trip booking] Passenger notification failed for trip ${representativeTripId}:`,
        error,
      );
    }

    return NextResponse.json(
      {
        ...batchResponse,
        trips: tripDocuments.map((trip) => ({
          id: trip.id,
          date: trip.date,
          priceEgp: trip.priceEgp,
          status: trip.status,
          paymentStatus: trip.paymentStatus,
        })),
        requiresPayment,
        ...(isWaitingListTrip
          ? {
              status: "waiting_list",
            }
          : {}),
        promoCode,
        promoCodeApplied,
        promoCodeAppliedTrips,
        promoCodePartiallyApplied,
        promoCodeUnavailable,
        ...(promoFailureMessage
          ? { promoCodeMessage: promoFailureMessage }
          : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    if (requestGroupEnabledForRequest) {
      const reason =
        err instanceof RequestGroupPromoError
          ? "REQUEST_PROMO_UNAVAILABLE"
          : err instanceof TripBatchSpacingConflictError
            ? "TRIP_SPACING_CONFLICT"
            : err instanceof TooManyPendingTripsError
              ? "TOO_MANY_PENDING_TRIPS"
              : isTransientTxConflict(err)
                ? "BOOKING_BUSY"
                : "CREATION_FAILED";
      logMultiDayEvent({
        event: "group_create_rejected",
        requestId: requestGroupIdForLog,
        userId,
        counts: {
          dates: requestGroupDateCount,
          trips: requestGroupTripCount,
        },
        reason,
      });
    }
    if (err instanceof RequestGroupPromoError) {
      return NextResponse.json(
        {
          errorCode: "REQUEST_PROMO_UNAVAILABLE",
          error: err.message,
        },
        { status: 409 },
      );
    }
    if (err instanceof TripBatchSpacingConflictError) {
      return NextResponse.json(
        { error: "TRIP_SPACING_CONFLICT", conflict: err.conflict },
        { status: 409 },
      );
    }
    if (err instanceof TooManyPendingTripsError) {
      return NextResponse.json(
        {
          errorCode: "TOO_MANY_PENDING_TRIPS",
          error: "TOO_MANY_PENDING_TRIPS",
        },
        { status: 409 },
      );
    }
    if (isTransientTxConflict(err)) {
      return NextResponse.json(
        {
          errorCode: "BOOKING_BUSY",
          error: "BOOKING_BUSY",
        },
        { status: 503, headers: { "Retry-After": "2" } },
      );
    }
    console.error("Trip booking failed:", err);
    return NextResponse.json(
      { error: "Failed to create trips" },
      { status: 500 },
    );
  }
}
