"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  getTripPassengerCount,
  isVehiclePassengerCountAllowed,
} from "@/lib/rideCapacity";
import {
  Plus,
  Eye,
  ArrowLeft,
  ArrowRight,
  Car,
  MapPin,
  Flag,
  Clock,
  Route,
  Users,
  Navigation,
  Info,
} from "lucide-react";
import { useTripStore } from "@/lib/store/useTripStore";
import { getSharedRideWaitingListEnabled } from "@/lib/admin/waitingList";
import { useClientLocale } from "@/lib/locale.client";
import {
  formatTime,
  formatTimeRange,
  formatEgp,
  formatDistanceKm,
  formatMinutes,
} from "@/lib/i18n";
import type { TripPoint } from "@/lib/store/useTripStore";
import AppHeader from "@/components/layout/AppHeader";
import DatePicker from "./DatePicker";
import TripCycle, { type TripData } from "./TripCycle";
const CreateMap = dynamic(() => import("./CreateMapOsm"), { ssr: false });
const CreateMapGoogle = dynamic(() => import("./CreateMapGoogle"), {
  ssr: false,
});
import type { SavedAddress } from "@/types/shared";
import { haversineKm } from "@/lib/geo/stations";
import type { Station } from "@/lib/geo/stations";
import {
  computeTripPriceEgp,
  getVehiclePassengerCapacity,
  priceForSelectedDate,
  priceForSelectedDates,
} from "@/lib/config/vehicles";
import {
  DEFAULT_REGION,
  getMapConfig,
  type RegionCode,
  type RegionConfig,
} from "@/lib/config/regions";
import type { MapSettings } from "@/lib/config/mapSettings";
import { MapSearchProvider } from "@/lib/MapSearchContext";

interface Props {
  userEmail: string;
  userName: string;
  userGender: "male" | "female" | null;
  region?: RegionCode;
  cityCode: string;
  mapConfig?: RegionConfig["map"];
  mapSettings: MapSettings;
  multiDayRequestsEnabled: boolean;
  onAddressSaved?: (saved: SavedAddress) => void;
}

function makeTripId() {
  return Math.random().toString(36).slice(2, 9);
}

function defaultTrip(
  pickup: TripPoint | null,
  dropoff: TripPoint | null,
): TripData {
  return {
    id: makeTripId(),
    pickup,
    dropoff,
    vehicleType: "",
    arrivalTime: "",
    pickupTime: "",
    distanceKm: null,
    durationMinutes: null,
    priceEgp: null,
    routeCoordinates: null,
    routeLegs: [],
    extraPassengers: 0,
    sameGenderPreference: false,
    numberOfPassengers: 1,
    stops: [],
    pickupStation: null,
    dropoffStation: null,
    pickupStationOptions: [],
    dropoffStationOptions: [],
    walkingMinToStation: null,
    walkingMinFromStation: null,
    passengers: [],
    baseDistanceKm: null,
    passengerDetourKm: null,
  };
}

const MOBILE_DRAWER_MIN_VH = 42;
const MOBILE_DRAWER_MAX_VH = 100;
const MOBILE_DRAWER_DEFAULT_VH = 74;
type BookingStep = "vehicle" | "locations" | "timing" | "passengers";
const BOOKING_STEPS: BookingStep[] = [
  "vehicle",
  "locations",
  "timing",
  "passengers",
];

function clampDrawerHeight(vh: number): number {
  return Math.max(MOBILE_DRAWER_MIN_VH, Math.min(MOBILE_DRAWER_MAX_VH, vh));
}

export default function CreateClient({
  userEmail,
  userName,
  userGender: initialUserGender,
  region = DEFAULT_REGION,
  cityCode,
  mapConfig: suppliedMapConfig,
  mapSettings,
  multiDayRequestsEnabled,
}: Props) {
  const mapConfig = suppliedMapConfig ?? getMapConfig(region);
  const { pickup, dropoff } = useTripStore();
  const [mounted, setMounted] = useState(false);
  const [bookingDates, setBookingDates] = useState<string[]>([]);
  const [bookingDatesLoading, setBookingDatesLoading] = useState(true);
  const [bookingDatesLoadError, setBookingDatesLoadError] = useState(false);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [trips, setTrips] = useState<TripData[]>([]);
  const [existingTripsByDate, setExistingTripsByDate] = useState<
    Record<string, TripSpacingWindow[]>
  >({});
  const [spacingCheckLoading, setSpacingCheckLoading] = useState(true);
  const [spacingCheckFailed, setSpacingCheckFailed] = useState(false);
  const [tripSteps, setTripSteps] = useState<Record<string, BookingStep>>({});
  const [collapsedTrips, setCollapsedTrips] = useState<Record<string, boolean>>(
    {},
  );
  const [requestDatesCollapsed, setRequestDatesCollapsed] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createdBooking, setCreatedBooking] = useState<{
    id: string;
    representativeTripId: string;
    amountEgp: number;
    waitingList?: boolean;
    requestGroup?: boolean;
    requiresPayment: boolean;
  } | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [useWallet, setUseWallet] = useState(false);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [walletAvailable, setWalletAvailable] = useState<number | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [bookingNote, setBookingNote] = useState("");
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestSentTripId, setRequestSentTripId] = useState<string | null>(
    null,
  );
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [promoFieldOpen, setPromoFieldOpen] = useState(false);
  const [noteFieldOpen, setNoteFieldOpen] = useState(false);
  const [promoCodeDraft, setPromoCodeDraft] = useState("");
  const [promoCodeValid, setPromoCodeValid] = useState(false);
  const [promoCodeDiscountType, setPromoCodeDiscountType] = useState<
    "percentage" | "fixed"
  >("percentage");
  const [promoCodeDiscountValue, setPromoCodeDiscountValue] = useState(0);
  const [promoCodeMessage, setPromoCodeMessage] = useState("");
  const [promoCodeChecking, setPromoCodeChecking] = useState(false);
  const [promoWarning, setPromoWarning] = useState("");
  const [vehiclesMap, setVehiclesMap] = useState<Record<
    string,
    (typeof VEHICLES)[keyof typeof VEHICLES]
  > | null>(null);
  const [sharedRideWaitingListEnabled, setSharedRideWaitingListEnabled] =
    useState(() => getSharedRideWaitingListEnabled(undefined));
  const [tripErrors, setTripErrors] = useState<Record<string, string | null>>(
    {},
  );
  const [picking, setPicking] = useState<{
    tripId: string;
    field: "pickup" | "dropoff" | "stop";
    stopId?: string;
  } | null>(null);
  const [drawerHeightVh, setDrawerHeightVh] = useState(
    MOBILE_DRAWER_DEFAULT_VH,
  );
  const [draggingDrawer, setDraggingDrawer] = useState(false);
  const drawerDragRef = useRef({
    active: false,
    pointerId: -1,
    startY: 0,
    startHeightVh: MOBILE_DRAWER_DEFAULT_VH,
  });
  const { t, locale } = useClientLocale();
  const [userGender, setUserGender] = useState<"male" | "female" | null>(
    initialUserGender,
  );
  const [genderSaving, setGenderSaving] = useState(false);
  const [genderSaveError, setGenderSaveError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadBookingDates() {
      try {
        const response = await fetch("/api/trips/booking-window", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Booking-window lookup failed with status ${response.status}`);
        }

        const payload: unknown = await response.json();
        if (
          !payload ||
          typeof payload !== "object" ||
          !("data" in payload) ||
          !payload.data ||
          typeof payload.data !== "object" ||
          !("dates" in payload.data) ||
          !Array.isArray(payload.data.dates) ||
          payload.data.dates.length !== 7 ||
          !payload.data.dates.every((date) => typeof date === "string")
        ) {
          throw new Error("Booking-window response was invalid");
        }

        const dates = payload.data.dates;
        if (controller.signal.aborted) return;
        setBookingDates(dates);
        setSelectedDates((current) =>
          current.length === 0
            ? [dates[0]]
            : current.filter((date) => dates.includes(date)),
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load available booking dates:", error);
        setBookingDatesLoadError(true);
      } finally {
        if (!controller.signal.aborted) setBookingDatesLoading(false);
      }
    }

    void loadBookingDates();
    return () => controller.abort();
  }, []);

  async function saveUserGender(gender: "male" | "female") {
    setGenderSaving(true);
    setGenderSaveError("");
    try {
      const response = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: userName, gender }),
      });
      if (!response.ok) {
        setGenderSaveError(t("create.gender_save_failed"));
        return;
      }
      setUserGender(gender);
    } catch {
      setGenderSaveError(t("create.gender_save_failed"));
    } finally {
      setGenderSaving(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    async function loadExistingTrips() {
      setSpacingCheckLoading(true);
      setSpacingCheckFailed(false);
      if (selectedDates.length === 0) {
        setExistingTripsByDate({});
        setSpacingCheckLoading(false);
        return;
      }

      try {
        const results = await Promise.all(
          selectedDates.map(async (date) => {
            const response = await fetch(
              `/api/trips/spacing?date=${encodeURIComponent(date)}`,
              { cache: "no-store", signal: controller.signal },
            );
            if (!response.ok) {
              throw new Error(
                `Trip-spacing lookup failed with status ${response.status}`,
              );
            }
            const result = (await response.json()) as {
              data: TripSpacingWindow[];
            };
            return [date, result.data] as const;
          }),
        );
        if (controller.signal.aborted) return;
        setExistingTripsByDate(Object.fromEntries(results));
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load existing trip arrival windows:", error);
        setSpacingCheckFailed(true);
      } finally {
        if (!controller.signal.aborted) setSpacingCheckLoading(false);
      }
    }

    void loadExistingTrips();
    return () => controller.abort();
  }, [selectedDates]);

  // Hydrate from store after mount (avoid SSR mismatch)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
    const firstTrip = defaultTrip(pickup, dropoff);
    setTrips([firstTrip]);
    setTripSteps({ [firstTrip.id]: "vehicle" });
    setCollapsedTrips({ [firstTrip.id]: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load wallet balance, saved addresses, and transit stations
  useEffect(() => {
    fetch(
      `/api/stations?region=${encodeURIComponent(region)}&cityCode=${encodeURIComponent(cityCode)}`,
      {
      cache: "no-store",
      },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.stations) setStations(d.stations as Station[]);
      })
      .catch(() => {});
  }, [region, cityCode]);

  useEffect(() => {
    (async () => {
      try {
        await fetch("/api/wallet/reconcile", { method: "POST" });
      } catch {
        /* non-fatal */
      }
      try {
        const r = await fetch("/api/wallet", { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          setWalletBalance(d.balanceEgp);
          setWalletAvailable(
            typeof d.availableEgp === "number" ? d.availableEgp : d.balanceEgp,
          );
        }
      } catch {
        /* non-fatal */
      }
      try {
        const r = await fetch("/api/auth/addresses", { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          setSavedAddresses(d.savedAddresses ?? []);
        }
      } catch {
        /* non-fatal */
      }
    })();
  }, []);

  // Vehicles — DB-hydrated (mobile-parity source of truth); falls back to static config on failure
  useEffect(() => {
    fetch(
      `/api/vehicles?region=${encodeURIComponent(region)}&cityCode=${encodeURIComponent(cityCode)}`,
      {
      cache: "no-store",
      },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!Array.isArray(d?.vehicles)) return;
        setSharedRideWaitingListEnabled(
          getSharedRideWaitingListEnabled(d.sharedRideWaitingListEnabled),
        );
        const map: Record<string, (typeof VEHICLES)[keyof typeof VEHICLES]> =
          {};
        for (const v of d.vehicles) map[v.key] = v;
        setVehiclesMap(map);
      })
      .catch(() => {});
  }, [region, cityCode]);

  const handleMapPick = useCallback(
    (point: TripPoint) => {
      if (!picking) return;
      setTrips((prev) =>
        prev.map((t) => {
          if (t.id !== picking.tripId) return t;
          if (picking.field === "stop") {
            return {
              ...t,
              stops: t.stops.map((stop) =>
                stop.id === picking.stopId ? { ...stop, point } : stop,
              ),
            };
          }
          return { ...t, [picking.field]: point };
        }),
      );
      setPicking(null);
    },
    [picking],
  );

  const handleStationSelect = useCallback(
    (tripId: string, field: "pickup" | "dropoff", stationId: number) => {
      setTrips((previousTrips) =>
        previousTrips.map((trip) => {
          if (trip.id !== tripId) return trip;
          const options =
            field === "pickup"
              ? trip.pickupStationOptions
              : trip.dropoffStationOptions;
          const station = options.find((option) => option.id === stationId);
          if (!station) return trip;

          const selectedStation = {
            id: station.id,
            regionCode: station.regionCode,
            lat: station.lat,
            lng: station.lng,
            name: station.name,
            direction: station.direction,
            stationType: station.stationType,
          };
          return {
            ...trip,
            pickupStation:
              field === "pickup" ? selectedStation : trip.pickupStation,
            dropoffStation:
              field === "dropoff" ? selectedStation : trip.dropoffStation,
            distanceKm: null,
            durationMinutes: null,
            priceEgp: null,
            pickupTime: "",
            routeCoordinates: null,
            routeLegs: [],
            baseDistanceKm: null,
            passengerDetourKm: null,
          };
        }),
      );
    },
    [],
  );

  const handleTripStopErrorChange = useCallback(
    (tripId: string, error: string | null) => {
      setTripErrors((prev) => {
        if (prev[tripId] === error) return prev;
        return { ...prev, [tripId]: error };
      });
    },
    [],
  );

  const getSingleTripPrice = useCallback(
    (trip: TripData) => {
      const hasPickup = !!(
        trip.pickup?.address ||
        (trip.pickup?.lat && trip.pickup?.lng)
      );
      const hasDropoff = !!(
        trip.dropoff?.address ||
        (trip.dropoff?.lat && trip.dropoff?.lng)
      );
      const hasTime = !!(
        trip.arrivalTime && trip.arrivalTime.trim().length > 0
      );

      if (!trip.vehicleType || !hasPickup || !hasDropoff || !hasTime) return 0;

      const vehicle =
        vehiclesMap?.[trip.vehicleType] ?? VEHICLES[trip.vehicleType];
      const singleTripPrice =
        vehicle.ride === "private"
          ? 0
          : computeTripPriceEgp({
              distanceKm: trip.distanceKm ?? undefined,
              vehicleType: trip.vehicleType,
              extraPassengers: trip.extraPassengers ?? 0,
              vehiclesMap: vehiclesMap ?? undefined,
            });
      return singleTripPrice;
    },
    [vehiclesMap],
  );

  const getTripPriceForSubmission = useCallback(
    (trip: TripData) =>
      priceForSelectedDates(getSingleTripPrice(trip), selectedDates, bookingDates),
    [bookingDates, getSingleTripPrice, selectedDates],
  );

  async function createBooking() {
    setSubmitting(true);
    setSubmitError("");
    setPromoWarning("");
    try {
      const res = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cityCode,
          date: selectedDates[0],
          dates: selectedDates,
          note: bookingNote,
          promoCode: promoCodeDraft.trim() || null,
          trips: trips.map((t) => ({
            pickup: t.pickup,
            dropoff: t.dropoff,
            vehicleType: t.vehicleType,
            arrivalTime: t.arrivalTime,
            pickupTime: t.pickupTime,
            distanceKm: t.distanceKm,
            durationMinutes: t.durationMinutes,
            routeCoordinates: t.routeCoordinates,
            routeLegs: t.routeLegs.map((leg) => ({
              distanceKm: leg.distanceKm,
              passengers: leg.passengers,
            })),
            extraPassengers: t.extraPassengers,
            sameGenderPreference: t.sameGenderPreference,
            passengers: t.passengers,
            numberOfPassengers: t.numberOfPassengers,
            priceEgp: getTripPriceForSubmission(t),
            stops: t.stops.map((stop) => ({
              point: stop.point,
              alighting: stop.alighting,
              boarding: stop.boarding,
              waitingMinutes: stop.waitingMinutes,
            })),
            ...(t.pickupStation
              ? {
                  pickupStation: t.pickupStation,
                  pickupStationOptions: t.pickupStationOptions,
                  walkingMinToStation: t.walkingMinToStation,
                }
              : {}),
            ...(t.dropoffStation
              ? {
                  dropoffStation: t.dropoffStation,
                  dropoffStationOptions: t.dropoffStationOptions,
                  walkingMinFromStation: t.walkingMinFromStation,
                }
              : {}),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(
          data.error === "VEHICLE_CAPACITY_EXCEEDED"
            ? t("create.vehicle_capacity_exceeded", {
                max: Number(data.max) || 1,
              })
            : data.error === "TRIP_SPACING_CONFLICT" &&
                typeof data.conflict?.date === "string" &&
                typeof data.conflict?.arrivalTime === "string" &&
                typeof data.conflict?.window?.start === "string" &&
                typeof data.conflict?.window?.end === "string"
              ? formatSpacingConflict({
                  date: data.conflict.date,
                  arrivalTime: data.conflict.arrivalTime,
                  window: {
                    start: data.conflict.window.start,
                    end: data.conflict.window.end,
                  },
                })
              : data.error === "MULTIPLE_DATES_NOT_SUPPORTED"
                ? t("errors.MULTIPLE_DATES_NOT_SUPPORTED")
                : data.error === "MULTIPLE_TRIPS_NOT_SUPPORTED"
                  ? t("errors.MULTIPLE_TRIPS_NOT_SUPPORTED")
                  : data.errorCode === "BOOKING_BUSY"
                    ? t("errors.BOOKING_BUSY")
                    : data.error === "INVALID_TRIP_COUNT"
                      ? t("errors.INVALID_TRIP_COUNT")
                      : (data.error ?? t("create.booking_create_failed")),
        );
        return null;
      }

      if (data?.promoCodeUnavailable) {
        setPromoWarning(
          data?.promoCodeMessage ?? t("create.promo_unavailable_fallback"),
        );
      } else if (data?.promoCodePartiallyApplied) {
        setPromoWarning(t("create.promo_partially_applied"));
      }

      const isRequestGroup =
        multiDayRequestsEnabled && typeof data.requestId === "string";
      const tripIdsAreValid =
        Array.isArray(data.tripIds) &&
        data.tripIds.length === selectedDates.length &&
        data.tripIds.every((tripId: unknown) => typeof tripId === "string");
      if (
        !Number.isFinite(data.amountEgp) ||
        !tripIdsAreValid ||
        (isRequestGroup
          ? data.bookingId !== data.requestId || selectedDates.length < 2
          : typeof data.bookingId !== "string" ||
            typeof data.tripId !== "string" ||
            data.bookingId !== data.tripId ||
            data.tripIds.length !== 1 ||
            data.tripIds[0] !== data.tripId)
      ) {
        setSubmitError(t("create.booking_create_failed"));
        return null;
      }
      const booking = {
        id: data.bookingId,
        representativeTripId: isRequestGroup ? data.tripIds[0] : data.tripId,
        amountEgp: data.amountEgp,
        waitingList: data.waitlist === true || data.waitingList === true,
        requestGroup: isRequestGroup,
        requiresPayment: data.requiresPayment !== false,
      };
      setCreatedBooking(booking);
      return booking;
    } catch {
      setSubmitError(t("create.network_error_retry"));
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmRequest() {
    const hasSharedRide = trips.some((trip) => {
      const vehicle =
        vehiclesMap?.[trip.vehicleType] ?? VEHICLES[trip.vehicleType];
      return vehicle?.ride === "shared";
    });
    if (hasSharedRide && sharedRideWaitingListEnabled) {
      setShowPreview(false);
      setShowRequestModal(true);
      return;
    }
    if (!hasSharedRide) {
      await handleSubmit();
      return;
    }
    setShowPreview(false);
    if (grandTotalEgp === 0) setUseWallet(true);
    setShowPaymentModal(true);
  }

  async function handleSendRequest() {
    const booking = createdBooking ?? (await createBooking());
    if (!booking) return;
    setShowRequestModal(false);
    if (booking.requestGroup) {
      window.location.assign("/my-trips");
      return;
    }
    if (booking.waitingList) {
      setRequestSentTripId(booking.representativeTripId);
      return;
    }
    if (!booking.requiresPayment) {
      window.location.assign(`/my-trips/${booking.representativeTripId}`);
      return;
    }
    if (grandTotalEgp === 0) setUseWallet(true);
    setShowPaymentModal(true);
  }

  async function handleSubmit() {
    const booking = createdBooking ?? (await createBooking());
    if (!booking) return;
    setShowPreview(false);
    if (booking.requestGroup) {
      window.location.assign("/my-trips");
      return;
    }
    if (booking.waitingList) {
      setShowPaymentModal(false);
      setRequestSentTripId(booking.representativeTripId);
      return;
    }
    if (!booking.requiresPayment) {
      setShowPaymentModal(false);
      window.location.assign(`/my-trips/${booking.representativeTripId}`);
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    let navigating = false;
    try {
      const payRes = await fetch("/api/payments/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: booking.id, useWallet }),
      });
      const payData = await payRes.json();
      if (!payRes.ok) {
        setSubmitError(payData.error ?? t("create.payment_init_failed"));
        return;
      }
      navigating = true;
      if (payData.walletOnly && payData.redirect) {
        window.location.assign(payData.redirect);
        return;
      }
      window.location.assign(payData.sessionUrl);
    } catch {
      setSubmitError(t("create.network_error_retry"));
    } finally {
      if (!navigating) setSubmitting(false);
    }
  }

  async function handleValidatePromoCode() {
    const normalized = promoCodeDraft.trim().toUpperCase();
    if (!normalized) {
      setPromoCodeValid(false);
      setPromoCodeDiscountType("percentage");
      setPromoCodeDiscountValue(0);
      setPromoCodeMessage("");
      return;
    }

    setPromoCodeChecking(true);
    setPromoCodeMessage("");
    try {
      const response = await fetch("/api/promo-codes/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalized }),
      });
      const result = await response.json();
      if (!response.ok) {
        setPromoCodeValid(false);
        setPromoCodeDiscountType("percentage");
        setPromoCodeDiscountValue(0);
        setPromoCodeMessage(result.error ?? t("create.promo_check_failed"));
        return;
      }

      setPromoCodeValid(Boolean(result.valid));
      setPromoCodeDiscountType(
        result.discountType === "fixed" ? "fixed" : "percentage",
      );
      setPromoCodeDiscountValue(
        result.valid && typeof result.discountValue === "number"
          ? result.discountValue
          : 0,
      );
      setPromoCodeMessage(
        result.message ??
          (result.valid ? t("create.promo_valid") : t("create.promo_invalid")),
      );
      if (typeof result.normalizedCode === "string") {
        setPromoCodeDraft(result.normalizedCode);
      }
    } catch {
      setPromoCodeValid(false);
      setPromoCodeDiscountType("percentage");
      setPromoCodeDiscountValue(0);
      setPromoCodeMessage(t("create.promo_check_failed"));
    } finally {
      setPromoCodeChecking(false);
    }
  }

  function handlePromoCodeInputChange(value: string) {
    setPromoCodeDraft(value.toUpperCase());
    setPromoCodeValid(false);
    setPromoCodeDiscountType("percentage");
    setPromoCodeDiscountValue(0);
    setPromoCodeMessage("");
    setPromoWarning("");
  }

  const updateTrip = useCallback((id: string, updated: TripData) => {
    setTrips((prev) => {
      const tripIndex = prev.findIndex((t) => t.id === id);

      // Exclusive: only one trip can be a return trip at a time
      if (updated.returnTrip) {
        return prev.map((t) =>
          t.id === id ? updated : { ...t, returnTrip: false },
        );
      }

      // Sync the immediate next trip if it has returnTrip: true
      // and this trip's pickup or dropoff just changed
      const pickupChanged =
        JSON.stringify(updated.pickup) !==
        JSON.stringify(prev[tripIndex]?.pickup);
      const dropoffChanged =
        JSON.stringify(updated.dropoff) !==
        JSON.stringify(prev[tripIndex]?.dropoff);

      if (pickupChanged || dropoffChanged) {
        const nextTrip = prev[tripIndex + 1];
        if (nextTrip?.returnTrip) {
          return prev.map((t, idx) => {
            if (t.id === id) return updated;
            if (idx === tripIndex + 1) {
              return {
                ...t,
                pickup: updated.dropoff,
                dropoff: updated.pickup,
                distanceKm: null,
                durationMinutes: null,
                priceEgp: null,
                pickupTime: "",
                routeCoordinates: null,
                routeLegs: [],
                pickupStation: null,
                dropoffStation: null,
                pickupStationOptions: [],
                dropoffStationOptions: [],
                walkingMinToStation: null,
                walkingMinFromStation: null,
                passengers: [],
                numberOfPassengers: 1,
                stops: [],
                baseDistanceKm: null,
                passengerDetourKm: null,
              };
            }
            return t;
          });
        }
      }

      return prev.map((t) => (t.id === id ? updated : t));
    });
  }, []);

  const removeTrip = useCallback((id: string) => {
    setTrips((prev) => prev.filter((t) => t.id !== id));
    setTripSteps((prev) => {
      const remaining = { ...prev };
      delete remaining[id];
      return remaining;
    });
    setCollapsedTrips((prev) => {
      const remaining = { ...prev };
      delete remaining[id];
      return remaining;
    });
  }, []);

  const stepLabels: Record<BookingStep, string> = {
    vehicle: t("create.vehicle_type"),
    locations: t("create.step_pickup_dropoff_locations"),
    timing: t("create.step_pickup_dropoff_time"),
    passengers: t("create.passengers_step_title"),
  };

  function getTripStep(tripId: string): BookingStep {
    return tripSteps[tripId] ?? "vehicle";
  }

  function isStepComplete(trip: TripData, step: BookingStep) {
    if (step === "vehicle") return Boolean(trip.vehicleType);
    if (step === "locations") return Boolean(trip.pickup && trip.dropoff);
    if (step === "timing") return Boolean(trip.arrivalTime && trip.pickupTime);
    return true;
  }

  function canOpenStep(trip: TripData, index: number, target: number) {
    if (index === 0 && target > 0 && selectedDates.length === 0) return false;
    return BOOKING_STEPS.slice(0, target).every((step) =>
      isStepComplete(trip, step),
    );
  }

  function setTripStep(trip: TripData, step: BookingStep) {
    setValidationError("");
    setTripSteps((prev) => ({ ...prev, [trip.id]: step }));
    setCollapsedTrips((prev) => ({ ...prev, [trip.id]: false }));
  }

  function goToNextStep(trip: TripData, index: number) {
    const bookingStep = getTripStep(trip.id);
    if (
      bookingStep === "vehicle" &&
      (!isStepComplete(trip, bookingStep) ||
        (index === 0 && selectedDates.length === 0))
    ) {
      setValidationError(
        index === 0
          ? t("create.step_vehicle_date_required")
          : t("create.step_vehicle_required"),
      );
      return;
    }
    if (bookingStep === "locations" && !isStepComplete(trip, bookingStep)) {
      setValidationError(t("create.step_locations_required"));
      return;
    }
    if (bookingStep === "timing" && !isStepComplete(trip, bookingStep)) {
      setValidationError(t("create.step_time_required"));
      return;
    }
    setValidationError("");
    const nextIndex = BOOKING_STEPS.indexOf(bookingStep) + 1;
    if (nextIndex < BOOKING_STEPS.length)
      setTripStep(trip, BOOKING_STEPS[nextIndex]);
  }

  function goToPreviousStep(trip: TripData) {
    const bookingStep = getTripStep(trip.id);
    setValidationError("");
    const previousIndex = BOOKING_STEPS.indexOf(bookingStep) - 1;
    if (previousIndex >= 0) setTripStep(trip, BOOKING_STEPS[previousIndex]);
  }

  function handleDrawerPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (window.innerWidth > 767) return;
    drawerDragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeightVh: drawerHeightVh,
    };
    setDraggingDrawer(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function handleDrawerPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = drawerDragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) return;
    const deltaY = event.clientY - drag.startY;
    const deltaVh = (deltaY / window.innerHeight) * 100;
    setDrawerHeightVh(clampDrawerHeight(drag.startHeightVh - deltaVh));
  }

  function handleDrawerPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = drawerDragRef.current;
    if (drag.pointerId !== event.pointerId) return;
    drawerDragRef.current.active = false;
    setDraggingDrawer(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
  }

  const drawerStyleVars = {
    ["--drawer-height-vh" as string]: String(drawerHeightVh),
  } as React.CSSProperties;

  function getSpacingConflict(
    arrivalTime: string,
    excludeTripId?: string,
  ): SpacingConflict | null {
    for (const date of selectedDates) {
      const otherSubmissionTrips = trips
        .filter(
          (trip) => trip.id !== excludeTripId && Boolean(trip.arrivalTime),
        )
        .map((trip) => ({
          date,
          arrivalTime: trip.arrivalTime,
          status: "pending_payment",
        }));
      const conflict = findSpacingConflict({ date, arrivalTime }, [
        ...(existingTripsByDate[date] ?? []),
        ...otherSubmissionTrips,
      ]);
      if (conflict) return conflict;
    }
    return null;
  }

  function formatSpacingConflict(conflict: SpacingConflict): string {
    return t("create.trip_spacing_conflict")
      .replace("{date}", conflict.date)
      .replace(
        "{window}",
        `${formatTime(locale, conflict.window.start)}–${formatTime(
          locale,
          conflict.window.end,
        )}`,
      );
  }

  // Validate all trips before preview
  function validate(): string | null {
    if (selectedDates.length === 0) return t("create.select_at_least_one_date");
    for (let i = 0; i < trips.length; i++) {
      const trip = trips[i];
      const n = i + 1;
      if (!trip.vehicleType)
        return t("create.validate_vehicle_required", { n });
      if (!trip.pickup) return t("create.validate_pickup_required", { n });
      if (!trip.dropoff) return t("create.validate_dropoff_required", { n });
      const vehicle =
        vehiclesMap?.[trip.vehicleType] ?? VEHICLES[trip.vehicleType];
      const vehicleCapacity =
        vehiclesMap?.[trip.vehicleType]?.capacity ??
        getVehiclePassengerCapacity(trip.vehicleType);
      const isPrivate = vehicle.ride === "private";
      if (
        !Number.isInteger(trip.numberOfPassengers) ||
        trip.numberOfPassengers < 1 ||
        !isVehiclePassengerCountAllowed(
          trip.vehicleType,
          getTripPassengerCount(
            trip.vehicleType,
            trip.numberOfPassengers,
            trip.extraPassengers,
            vehicle.ride,
          ),
          vehicleCapacity,
        )
      ) {
        return t("create.validate_passenger_count", {
          n,
          max: vehicleCapacity,
        });
      }
      if (trip.sameGenderPreference && !userGender) {
        return t("create.gender_required");
      }

      if (isPrivate) {
        if (!trip.pickupTime)
          return t("create.validate_pickup_time_required", { n });
        if (!trip.arrivalTime || !trip.distanceKm || !trip.durationMinutes)
          return t("create.validate_route_calculating", { n });
        if (trip.stops.length > 4) return t("create.validate_max_stops", { n });

        let onboard = trip.numberOfPassengers;
        for (let stopIndex = 0; stopIndex < trip.stops.length; stopIndex++) {
          const stop = trip.stops[stopIndex];
          const stopN = stopIndex + 1;
          if (!stop.point)
            return t("create.validate_stop_location_required", {
              n,
              stop: stopN,
            });
          if (
            !Number.isInteger(stop.alighting) ||
            !Number.isInteger(stop.boarding) ||
            !Number.isFinite(stop.waitingMinutes) ||
            stop.alighting < 0 ||
            stop.boarding < 0 ||
            stop.waitingMinutes < 0
          )
            return t("create.validate_stop_invalid", { n, stop: stopN });
          if (stop.alighting > onboard - 1)
            return t("create.validate_stop_min_passenger", { n, stop: stopN });
          const afterAlighting = onboard - stop.alighting;
          if (stop.boarding > vehicleCapacity - afterAlighting)
            return t("create.validate_stop_occupancy", { n, stop: stopN });
          onboard = afterAlighting + stop.boarding;
        }
      } else {
        if (!trip.arrivalTime)
          return t("create.validate_arrival_required", { n });
        if (!trip.pickupTime)
          return t("create.validate_pickup_not_computed", { n });
      }
      if (
        trip.passengerDetourKm != null &&
        trip.baseDistanceKm != null &&
        trip.passengerDetourKm > trip.baseDistanceKm * 1.25
      )
        return t("create.validate_detour_exceeded", { n });
      // Time ordering: each trip must arrive after the previous trip
      if (i > 0) {
        const prev = trips[i - 1];
        if (
          prev.arrivalTime &&
          toMinutes(trip.arrivalTime) <= toMinutes(prev.arrivalTime)
        ) {
          return t("create.validate_arrival_after_previous", {
            n,
            prev: i,
            time: formatTime(locale, prev.arrivalTime),
          });
        }
      }
    }

    if (spacingCheckLoading) return t("create.spacing_check_loading");
    if (spacingCheckFailed) return t("create.spacing_check_failed");
    for (const trip of trips) {
      if (!trip.arrivalTime) continue;
      const conflict = getSpacingConflict(trip.arrivalTime, trip.id);
      if (conflict) return formatSpacingConflict(conflict);
    }

    return null;
  }

  const [validationError, setValidationError] = useState("");

  function handlePreview() {
    const err = validate();
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError("");
    setAgreedTerms(false);
    setShowPreview(true);
  }

  const validationWarning = validate();
  const hasStopErrors = Object.values(tripErrors).some(Boolean);
  const hasInvalidLocations = trips.some((t) => {
    if (!t.pickup || !t.dropoff) return false;
    if (t.pickup.lat === t.dropoff.lat && t.pickup.lng === t.dropoff.lng) {
      return true;
    }
    if (t.distanceKm != null) return t.distanceKm < 0.5;
    const straightLine = haversineKm(
      t.pickup.lat,
      t.pickup.lng,
      t.dropoff.lat,
      t.dropoff.lng,
    );
    return straightLine < 0.5;
  });
  const previewDisabled =
    !!validationWarning || hasStopErrors || hasInvalidLocations;
  const allTripsAtFinalStep =
    trips.length > 0 &&
    trips.every((trip) => getTripStep(trip.id) === "passengers");

  const totalEgp = trips.reduce(
    (sum, t) => sum + getTripPriceForSubmission(t),
    0,
  );
  const baseInstancePrices = trips.flatMap((trip) => {
    const singleTripPrice = getSingleTripPrice(trip);
    return selectedDates.map((date) =>
      priceForSelectedDate(singleTripPrice, date, selectedDates, bookingDates),
    );
  });
  const baseGrandTotalEgp = baseInstancePrices.reduce(
    (sum, price) => sum + price,
    0,
  );
  const discountedInstancePrices = baseInstancePrices.map((price) =>
    (() => {
      if (!promoCodeValid) return price;
      const priceAfterPromo =
        promoCodeDiscountType === "fixed"
          ? price - promoCodeDiscountValue
          : price * (1 - promoCodeDiscountValue / 100);
      return Math.round(Math.max(0, priceAfterPromo));
    })(),
  );
  const grandTotalEgp = discountedInstancePrices.reduce(
    (sum, price) => sum + price,
    0,
  );
  const totalSavingsEgp = Math.max(0, baseGrandTotalEgp - grandTotalEgp);
  const checkoutTotalEgp = createdBooking?.amountEgp ?? grandTotalEgp;

  if (!mounted) {
    return (
      <div
        style={{
          height: "100dvh",
          overflow: "hidden",
          background: "#f8f9fa",
          display: "flex",
          flexDirection: "column",
          // alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div style={{ color: "#5A6A7A", fontSize: 14 }}>Loading…</div>
      </div>
    );
  }

  return (
    <MapSearchProvider provider={mapSettings.provider}>
      <div
        style={{
          height: "100dvh",
          display: "flex",
          flexDirection: "column",
          background: "#f8f9fa",
        }}
      >
        {/* Top nav bar */}
        <AppHeader authed email={userEmail} variant="app" />

        {/* Main split layout */}
        <div
          style={{ flex: 1, display: "flex", overflow: "hidden" }}
          className="create-layout"
        >
          {/* ── Left: form panel ── */}
          <aside
            style={{
              ...drawerStyleVars,
              width: 520,
              flexShrink: 0,
              background: "#ffffff",
              borderRight: "1px solid #eef0f3",
              overflowY: draggingDrawer ? "hidden" : "auto",
              display: "flex",
              flexDirection: "column",
              margin: "40px 0 40px 40px",
              border: "1px solid #ccc",
              borderRadius: 15,
            }}
            className="create-left"
          >
            <div
              className="mobile-drawer-handle-wrap"
              aria-hidden="true"
              onPointerDown={handleDrawerPointerDown}
              onPointerMove={handleDrawerPointerMove}
              onPointerUp={handleDrawerPointerUp}
              onPointerCancel={handleDrawerPointerUp}
            >
              <span className="mobile-drawer-handle" />
            </div>
            <div
              style={{
                padding: "32px 20px",
                display: "flex",
                flexDirection: "column",
                gap: 20,
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    color: "#0B1E3D",
                    margin: "0 0 4px",
                    letterSpacing: "-0.02em",
                  }}
                >
                  {t("create.book_a_ride_heading")}
                </h1>
              </div>

              {/* One selected date for this Trip. */}
              <section
                aria-label={t("create.trip_date")}
                style={{
                  background: "#ffffff",
                  border: "1.5px solid rgb(200, 232, 228)",
                  borderRadius: 12,
                  boxShadow: "0 2px 8px rgba(11,30,61,0.04)",
                }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setRequestDatesCollapsed((collapsed) => !collapsed)
                  }
                  aria-expanded={!requestDatesCollapsed}
                  style={{
                    width: "100%",
                    minHeight: 48,
                    padding: "10px 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    border: "none",
                    background: "transparent",
                    color: "#0B1E3D",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    fontSize: 14,
                    fontWeight: 750,
                    textAlign: "start",
                  }}
                >
                  <span>{t("create.trip_date")}</span>
                  <span
                    aria-hidden="true"
                    className="create-request-dates-toggle"
                    style={{
                      fontSize: 18,
                      lineHeight: 1,
                      transform: requestDatesCollapsed
                        ? "rotate(0deg)"
                        : "rotate(45deg)",
                    }}
                  >
                    +
                  </span>
                </button>
                <div
                  className="create-request-dates-content"
                  aria-hidden={requestDatesCollapsed}
                  style={{
                    maxHeight: requestDatesCollapsed ? 0 : 360,
                    opacity: requestDatesCollapsed ? 0 : 1,
                    overflow: "hidden",
                    padding: requestDatesCollapsed ? "0 14px" : "0 14px 14px",
                    pointerEvents: requestDatesCollapsed ? "none" : "auto",
                  }}
                >
                  <div style={{ minHeight: 0 }}>
                    <DatePicker
                      value={selectedDates}
                      onChange={setSelectedDates}
                      days={bookingDates}
                      loading={bookingDatesLoading}
                      loadError={bookingDatesLoadError}
                      singleSelect={!multiDayRequestsEnabled}
                    />
                  </div>
                </div>
              </section>
              {spacingCheckLoading && (
                <p role="status" style={{ fontSize: 13, color: "#5A6A7A" }}>
                  {t("create.spacing_check_loading")}
                </p>
              )}
              {spacingCheckFailed && (
                <p role="alert" style={{ fontSize: 13, color: "#e74c3c" }}>
                  {t("create.spacing_check_failed")}
                </p>
              )}

              {/* Trip cycles */}
              <div
                style={{ display: "flex", flexDirection: "column", gap: 16 }}
              >
                {trips.map((trip, i) => {
                  const bookingStep = getTripStep(trip.id);
                  const currentStepIndex = BOOKING_STEPS.indexOf(bookingStep);
                  const allVehicles = vehiclesMap
                    ? Object.values(vehiclesMap)
                    : VEHICLE_LIST;
                  const vehicleList = allVehicles;
                  // Minimum arrival time = prev trip's arrival + this trip's drive + buffer
                  let minArrivalTime: string | null = null;
                  if (i > 0) {
                    const prev = trips[i - 1];
                    if (prev.arrivalTime) {
                      const prevMins = toMinutes(prev.arrivalTime);
                      if (trip.durationMinutes && trip.vehicleType) {
                        const vWindow = (
                          vehiclesMap?.[trip.vehicleType] ??
                          VEHICLES[trip.vehicleType]
                        ).window;
                        minArrivalTime = toHHMM(
                          prevMins + trip.durationMinutes + vWindow,
                        );
                      } else {
                        minArrivalTime = toHHMM(prevMins + 1);
                      }
                    }
                  }
                  // Return trip source = immediately preceding trip.
                  // Hide checkbox if prev trip is itself a return trip.
                  const prevTrip = i > 0 ? trips[i - 1] : null;
                  const canBeReturn =
                    !!prevTrip &&
                    !prevTrip.returnTrip &&
                    !!(prevTrip.pickup && prevTrip.dropoff);
                  const blockedArrivalTimes =
                    spacingCheckLoading || spacingCheckFailed
                      ? []
                      : getDayHalfHourSlots()
                          .filter((slot) =>
                            selectedDates.some((date) => {
                              const otherSubmissionTrips = trips
                                .filter(
                                  (otherTrip) =>
                                    otherTrip.id !== trip.id &&
                                    Boolean(otherTrip.arrivalTime),
                                )
                                .map((otherTrip) => ({
                                  date,
                                  arrivalTime: otherTrip.arrivalTime,
                                  status: "pending_payment",
                                }));
                              return hasSpacingConflict(
                                { date, arrivalTime: slot.value },
                                [
                                  ...(existingTripsByDate[date] ?? []),
                                  ...otherSubmissionTrips,
                                ],
                              );
                            }),
                          )
                          .map((slot) => slot.value);
                  const spacingConflict = trip.arrivalTime
                    ? getSpacingConflict(trip.arrivalTime, trip.id)
                    : null;
                  return (
                    <TripCycle
                      key={trip.id}
                      data={trip}
                      index={i}
                      canRemove={trips.length > 1}
                      regionCode={region}
                      cityCode={cityCode}
                      mapSettings={mapSettings}
                      onChange={(updated) => updateTrip(trip.id, updated)}
                      onRemove={() => removeTrip(trip.id)}
                      picking={picking?.tripId === trip.id ? picking : null}
                      onPickFromMap={(field, stopId) =>
                        setPicking({ tripId: trip.id, field, stopId })
                      }
                      sourceTripData={canBeReturn ? prevTrip : null}
                      savedAddresses={savedAddresses}
                      onAddressSaved={(s) =>
                        setSavedAddresses((prev) => [...prev, s])
                      }
                      stations={stations}
                      minArrivalTime={minArrivalTime}
                      blockedArrivalTimes={blockedArrivalTimes}
                      spacingConflict={spacingConflict}
                      vehiclesMap={vehiclesMap ?? undefined}
                      vehicleList={vehicleList}
                      disabledVehicleKeys={vehicleList
                        .filter((vehicle) => vehicle.active === false)
                        .map((vehicle) => vehicle.key)}
                      onStopErrorChange={(error) =>
                        handleTripStopErrorChange(trip.id, error)
                      }
                      stage={bookingStep}
                      userGender={userGender}
                      genderSaving={genderSaving}
                      genderError={genderSaveError}
                      onGenderChange={saveUserGender}
                      collapsed={Boolean(collapsedTrips[trip.id])}
                      onToggleCollapsed={() =>
                        setCollapsedTrips((prev) => ({
                          ...prev,
                          [trip.id]: !prev[trip.id],
                        }))
                      }
                      beforeFields={
                        <>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 12,
                            }}
                            aria-label={t("create.trip_step_progress")
                              .replace("{trip}", String(i + 1))
                              .replace(
                                "{current}",
                                String(currentStepIndex + 1),
                              )
                              .replace("{total}", String(BOOKING_STEPS.length))}
                          >
                            <div>
                              <p
                                style={{
                                  margin: 0,
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: "#00C2A8",
                                  textTransform: "uppercase",
                                  letterSpacing: ".06em",
                                }}
                              >
                                {t("create.step_progress")
                                  .replace(
                                    "{current}",
                                    String(currentStepIndex + 1),
                                  )
                                  .replace(
                                    "{total}",
                                    String(BOOKING_STEPS.length),
                                  )}
                              </p>
                              <h2
                                style={{
                                  margin: "3px 0 0",
                                  fontSize: 16,
                                  color: "#0B1E3D",
                                }}
                              >
                                {stepLabels[bookingStep]}
                              </h2>
                            </div>
                            <div style={{ display: "flex", gap: 2 }}>
                              {BOOKING_STEPS.map((step, stepIndex) => {
                                const canOpen = canOpenStep(trip, i, stepIndex);
                                const active = stepIndex === currentStepIndex;
                                return (
                                  <button
                                    key={step}
                                    type="button"
                                    aria-label={t("create.go_to_step").replace(
                                      "{step}",
                                      stepLabels[step],
                                    )}
                                    aria-current={active ? "step" : undefined}
                                    disabled={!canOpen}
                                    onClick={() =>
                                      canOpen && setTripStep(trip, step)
                                    }
                                    style={{
                                      width: 32,
                                      height: 36,
                                      padding: 0,
                                      border: "none",
                                      background: "transparent",
                                      cursor: canOpen
                                        ? "pointer"
                                        : "not-allowed",
                                      opacity: canOpen ? 1 : 0.45,
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                    }}
                                  >
                                    <span
                                      className={`create-step-dash${active ? " is-active" : canOpen ? " is-ready" : ""}`}
                                      style={{
                                        width: 22,
                                        height: 4,
                                        borderRadius: 99,
                                        background:
                                          active || canOpen
                                            ? "#00C2A8"
                                            : "#dce4ea",
                                      }}
                                    />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </>
                      }
                      afterFields={
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              bookingStep === "vehicle" ? "1fr" : "1fr 1fr",
                            gap: 10,
                          }}
                        >
                          {bookingStep !== "vehicle" && (
                            <button
                              type="button"
                              onClick={() => goToPreviousStep(trip)}
                              style={{
                                height: 48,
                                border: "1.5px solid #d0d8e0",
                                borderRadius: 12,
                                background: "#fff",
                                color: "#0B1E3D",
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 7,
                                fontFamily: "inherit",
                              }}
                            >
                              <ArrowLeft size={16} aria-hidden="true" />{" "}
                              {t("create.back")}
                            </button>
                          )}
                          {bookingStep !== "passengers" && (
                            <button
                              type="button"
                              onClick={() => goToNextStep(trip, i)}
                              style={{
                                height: 48,
                                border: "none",
                                borderRadius: 12,
                                background: "#0B1E3D",
                                color: "#fff",
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 7,
                                fontFamily: "inherit",
                              }}
                            >
                              {t("create.next")}{" "}
                              <ArrowRight size={16} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      }
                    />
                  );
                })}
              </div>

              {/* Validation error */}
              {validationError && (
                <p
                  role="alert"
                  aria-live="assertive"
                  style={{
                    fontSize: 13,
                    color: "#e74c3c",
                    background: "rgba(231,76,60,0.07)",
                    border: "1px solid rgba(231,76,60,0.2)",
                    borderRadius: 8,
                    padding: "10px 14px",
                    margin: 0,
                  }}
                >
                  {validationError}
                </p>
              )}

              {/* Preview CTA */}
              {allTripsAtFinalStep && (
                <div
                  style={{
                    background: "#ffffff",
                    borderTop: "1px solid #eef0f3",
                    borderRadius: 12,
                    position: "sticky",
                    bottom: 0,
                    paddingTop: 12,
                    paddingBottom: 8,
                    marginTop: -4,
                    zIndex: 99,
                  }}
                >
                  {totalEgp > 0 && (
                    <p
                      style={{
                        textAlign: "center",
                        fontSize: 13,
                        color: "#5A6A7A",
                        margin: "0 0 10px",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {locale === "ar" ? "السعر المتوقع :" : "Estimated total:"}{" "}
                      <strong
                        style={{
                          color: "#00C2A8",
                          fontSize: 15,
                          fontWeight: 800,
                        }}
                      >
                        {formatEgp(locale, grandTotalEgp, region)}
                      </strong>
                      {
                        selectedDates.length > 1
                        // && ` × ${selectedDates.length} days`
                      }
                    </p>
                  )}

                  {totalSavingsEgp > 0 && (
                    <p
                      style={{
                        textAlign: "center",
                        fontSize: 12,
                        color: "#00877A",
                        margin: "0 0 10px",
                        fontWeight: 700,
                      }}
                    >
                      {t("create.discount_savings_label").replace(
                        "{amount}",
                        String(totalSavingsEgp),
                      )}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handlePreview}
                    disabled={previewDisabled}
                    style={{
                      width: "100%",
                      height: 52,
                      background: previewDisabled ? "#7b8a9a" : "#0B1E3D",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 15,
                      border: "none",
                      borderRadius: 12,
                      cursor: previewDisabled ? "not-allowed" : "pointer",
                      opacity: previewDisabled ? 0.55 : 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      fontFamily: "inherit",
                      transition: "background 0.2s, opacity 0.2s",
                    }}
                    onMouseEnter={
                      previewDisabled
                        ? undefined
                        : (e) => {
                            e.currentTarget.style.background = "#00C2A8";
                          }
                    }
                    onMouseLeave={
                      previewDisabled
                        ? undefined
                        : (e) => {
                            e.currentTarget.style.background = "#0B1E3D";
                          }
                    }
                  >
                    <Eye size={17} aria-hidden="true" />
                    {t("create.preview_booking")}
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* ── Right: map placeholder (Phase 4 will fill this) ── */}
          <main
            style={{
              flex: 1,
              position: "relative",
              overflow: "hidden",
              margin: 40,
              borderRadius: 15,
            }}
            aria-label={t("create.map_area_aria")}
            className="create-right"
          >
            {mapSettings.provider === "google" ? (
              <CreateMapGoogle
                regionCode={region}
                mapConfig={mapConfig}
                mapSettings={mapSettings}
                trips={trips}
                picking={picking}
                onMapPick={handleMapPick}
                onStationSelect={handleStationSelect}
                onCancelPick={() => setPicking(null)}
              />
            ) : (
              <CreateMap
                regionCode={region}
                mapConfig={mapConfig}
                mapSettings={mapSettings}
                trips={trips}
                picking={picking}
                onMapPick={handleMapPick}
                onStationSelect={handleStationSelect}
                onCancelPick={() => setPicking(null)}
              />
            )}
          </main>
        </div>

        {/* ── Preview modal ── */}
        {showPreview && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("create.booking_preview_aria")}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 200,
              background: "rgba(11,30,61,0.55)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowPreview(false);
            }}
          >
            <div
              style={{
                background: "#ffffff",
                borderRadius: "20px 20px 0 0",
                width: "100%",
                maxWidth: 520,
                maxHeight: "85dvh",
                display: "flex",
                flexDirection: "column",
              }}
            >
              {/* Header — fixed */}
              <div
                style={{
                  flexShrink: 0,
                  padding: "16px 24px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  borderBottom: "1px solid #eef0f3",
                }}
              >
                <h2
                  style={{
                    fontSize: 17,
                    fontWeight: 800,
                    color: "#0B1E3D",
                    margin: 0,
                  }}
                >
                  {t("create.booking_summary_heading")}
                </h2>
                <button
                  onClick={() => setShowPreview(false)}
                  aria-label={t("create.close_preview_aria")}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "#5A6A7A",
                    padding: 4,
                    minWidth: 36,
                    minHeight: 36,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  ✕
                </button>
              </div>

              {/* Scrollable middle */}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  padding: "16px 24px",
                }}
              >
                <p
                  style={{ fontSize: 13, color: "#5A6A7A", margin: "0 0 16px" }}
                >
                  {selectedDates.length > 1
                    ? t("create.dates_label")
                    : t("create.date_label")}
                  :{" "}
                  <strong style={{ color: "#0B1E3D" }}>
                    {selectedDates.join(", ")}
                  </strong>
                  {selectedDates.length > 1 &&
                    ` ${t("create.days_suffix").replace("{n}", String(selectedDates.length))}`}
                </p>

                {trips.map((trip, i) => {
                  const isPrivate =
                    trip.vehicleType !== "" &&
                    (
                      vehiclesMap?.[trip.vehicleType] ??
                      VEHICLES[trip.vehicleType]
                    ).ride === "private";
                  const routePoints = [
                    {
                      label: t("create.route_pickup_label"),
                      point: trip.pickup,
                      icon: Navigation,
                    },
                    ...trip.stops.map((stop, stopIndex) => ({
                      label: t("create.stop_label").replace(
                        "{n}",
                        String(stopIndex + 1),
                      ),
                      point: stop.point,
                      icon: MapPin,
                    })),
                    {
                      label: t("create.route_dropoff_label"),
                      point: trip.dropoff,
                      icon: Flag,
                    },
                  ];
                  const showTripHeader = trips.length > 1;
                  const vehicle = trip.vehicleType
                    ? (vehiclesMap?.[trip.vehicleType] ??
                      VEHICLES[trip.vehicleType])
                    : null;
                  return (
                    <div
                      key={trip.id}
                      style={
                        showTripHeader
                          ? {
                              padding: "14px 16px",
                              background: "#f8f9fa",
                              borderRadius: 12,
                              marginBottom: 12,
                              border: "1px solid #eef0f3",
                            }
                          : { marginBottom: 16 }
                      }
                    >
                      {showTripHeader && (
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            marginBottom: 8,
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 700,
                              fontSize: 14,
                              color: "#0B1E3D",
                            }}
                          >
                            {t("create.trip_number").replace(
                              "{n}",
                              String(i + 1),
                            )}
                          </span>
                          <span
                            style={{
                              fontWeight: 800,
                              fontSize: 15,
                              color: "#00C2A8",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {formatEgp(
                              locale,
                              getTripPriceForSubmission(trip),
                              region,
                            )}
                          </span>
                        </div>
                      )}

                      {/* Primary: route */}
                      {isPrivate ? (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                          }}
                        >
                          {routePoints.map((routePoint, pointIndex) => {
                            const Icon = routePoint.icon;
                            return (
                              <div key={routePoint.label}>
                                <span
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 8,
                                    fontSize: 14,
                                    color: "#0B1E3D",
                                  }}
                                >
                                  <Icon
                                    size={15}
                                    color={
                                      pointIndex === routePoints.length - 1
                                        ? "#F5A623"
                                        : pointIndex === 0
                                          ? "#0B1E3D"
                                          : "#00C2A8"
                                    }
                                    aria-hidden="true"
                                    style={{ flexShrink: 0 }}
                                  />
                                  <strong style={{ fontWeight: 700 }}>
                                    {routePoint.label}
                                  </strong>
                                  <span style={{ color: "#5A6A7A" }}>
                                    {routePoint.point?.address
                                      ? formatDisplayName(
                                          routePoint.point.address,
                                        )
                                      : "—"}
                                  </span>
                                </span>

                                {trip.stops[pointIndex - 1] && (
                                  <span
                                    style={{
                                      display: "block",
                                      margin: "4px 0 0 23px",
                                      fontSize: 12,
                                      color: "#5A6A7A",
                                    }}
                                  >
                                    Alighting:{" "}
                                    {trip.stops[pointIndex - 1].alighting} ·
                                    Boarding:{" "}
                                    {trip.stops[pointIndex - 1].boarding}
                                    {trip.stops[pointIndex - 1].waitingMinutes >
                                      0 &&
                                      ` · Wait: ${trip.stops[pointIndex - 1].waitingMinutes} min`}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                          }}
                        >
                          <span
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 14,
                              fontWeight: 600,
                              color: "#0B1E3D",
                            }}
                          >
                            <MapPin
                              size={15}
                              color="#00C2A8"
                              aria-hidden="true"
                              style={{ flexShrink: 0 }}
                            />
                            {trip.pickup?.address
                              ? formatDisplayName(trip.pickup.address)
                              : "—"}
                          </span>
                          <span
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 14,
                              fontWeight: 600,
                              color: "#0B1E3D",
                            }}
                          >
                            <Flag
                              size={15}
                              color="#F5A623"
                              aria-hidden="true"
                              style={{ flexShrink: 0 }}
                            />
                            {trip.dropoff?.address
                              ? formatDisplayName(trip.dropoff.address)
                              : "—"}
                          </span>
                        </div>
                      )}

                      {/* Subtle pickup-time-variance note */}
                      {vehicle && (
                        <span
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 6,
                            marginTop: 8,
                            fontSize: 11.5,
                            color: "#5A6A7A",
                            lineHeight: 1.5,
                          }}
                        >
                          <Info
                            size={13}
                            aria-hidden="true"
                            style={{ flexShrink: 0, marginTop: 1 }}
                          />
                          <span>
                            {locale === "ar"
                              ? "يختلف وقت الالتقاء بحوالي"
                              : "Pickup time may vary by about"}{" "}
                            ±{Math.max(5, Math.round(vehicle.window / 2))}
                            {locale === "ar" ? " دقيقة" : " min"}
                            {locale === "ar"
                              ? " لنوع هذه المركبة."
                              : " for this vehicle type."}
                          </span>
                        </span>
                      )}

                      {/* Secondary: compact meta row */}
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          rowGap: 6,
                          columnGap: 16,
                          marginTop: 12,
                          fontSize: 12,
                          color: "#5A6A7A",
                        }}
                      >
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                          }}
                        >
                          <Users size={14} aria-hidden="true" />
                          {isPrivate
                            ? `${trip.numberOfPassengers} ${
                                trip.numberOfPassengers === 1
                                  ? t("create.passenger_count_suffix")
                                  : t("create.passengers_count_suffix")
                              }`
                            : `${trip.extraPassengers} ${
                                trip.extraPassengers === 1
                                  ? t("create.extra_passenger_count_suffix")
                                  : t("create.extra_passengers_count_suffix")
                              }`}
                        </span>
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                          }}
                        >
                          <Car size={14} aria-hidden="true" />
                          {VEHICLE_LIST_LABEL(trip.vehicleType, t)}
                        </span>
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                          }}
                        >
                          <Clock size={14} aria-hidden="true" />
                          {isPrivate
                            ? formatTime(locale, trip.pickupTime)
                            : formatTimeRange(
                                locale,
                                pickupWindowRange(trip.pickupTime),
                              )}
                          {" → "}
                          {formatTime(locale, trip.arrivalTime)}
                        </span>
                        {trip.distanceKm && (
                          <span
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 5,
                            }}
                          >
                            <Route size={14} aria-hidden="true" />
                            {formatDistanceKm(
                              locale,
                              trip.distanceKm ?? 0,
                            )} ·{" "}
                            {formatMinutes(locale, trip.durationMinutes ?? 0)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Promo code — collapsed by default */}
                <div
                  style={{
                    marginTop: 8,
                    paddingTop: 16,
                    borderTop: "1px solid #eef0f3",
                  }}
                >
                  {promoFieldOpen || promoCodeDraft ? (
                    <>
                      <label
                        htmlFor="promo-code"
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: "#0B1E3D",
                          display: "block",
                          marginBottom: 8,
                        }}
                      >
                        {t("create.promo_input_label")}
                      </label>
                      <div style={{ display: "flex", gap: 8 }}>
                        <input
                          id="promo-code"
                          type="text"
                          autoFocus={promoFieldOpen}
                          value={promoCodeDraft}
                          onChange={(event) =>
                            handlePromoCodeInputChange(event.target.value)
                          }
                          placeholder="PROMO-XXXXXX"
                          style={{
                            flex: 1,
                            minWidth: 0,
                            height: 38,
                            borderRadius: 10,
                            border: "1.5px solid #d0d8e0",
                            padding: "0 10px",
                            fontSize: 13,
                            color: "#0B1E3D",
                            fontFamily: "inherit",
                            textTransform: "uppercase",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void handleValidatePromoCode()}
                          disabled={promoCodeChecking || !promoCodeDraft.trim()}
                          style={{
                            height: 38,
                            padding: "0 14px",
                            border: 0,
                            borderRadius: 10,
                            background:
                              promoCodeChecking || !promoCodeDraft.trim()
                                ? "#9aa8b5"
                                : "#0B1E3D",
                            color: "#fff",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor:
                              promoCodeChecking || !promoCodeDraft.trim()
                                ? "not-allowed"
                                : "pointer",
                          }}
                        >
                          {promoCodeChecking
                            ? t("create.promo_checking")
                            : t("create.promo_apply_action")}
                        </button>
                      </div>
                      {promoCodeMessage ? (
                        <p
                          style={{
                            margin: "8px 0 0",
                            fontSize: 12,
                            color: promoCodeValid ? "#00877A" : "#e74c3c",
                            fontWeight: promoCodeValid ? 700 : 600,
                          }}
                        >
                          {promoCodeMessage}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPromoFieldOpen(true)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        background: "none",
                        border: "none",
                        padding: 0,
                        color: "#00877A",
                        fontWeight: 700,
                        fontSize: 13,
                        fontFamily: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      {t("create.promo_input_label")}
                    </button>
                  )}

                  {totalSavingsEgp > 0 && (
                    <p
                      style={{
                        margin: "8px 0 0",
                        fontSize: 12,
                        color: "#00877A",
                        fontWeight: 700,
                      }}
                    >
                      {t("create.discount_savings_label").replace(
                        "{amount}",
                        String(totalSavingsEgp),
                      )}
                    </p>
                  )}
                </div>

                {/* Note — collapsed by default */}
                <div style={{ marginTop: 16 }}>
                  {noteFieldOpen || bookingNote ? (
                    <>
                      <label
                        htmlFor="booking-note"
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "#0B1E3D",
                          display: "block",
                          marginBottom: 6,
                        }}
                      >
                        {t("create.add_note_label")}
                      </label>
                      <textarea
                        id="booking-note"
                        autoFocus={noteFieldOpen}
                        value={bookingNote}
                        onChange={(event) =>
                          setBookingNote(event.target.value.slice(0, 1000))
                        }
                        placeholder={t(
                          "create.pickup_instructions_placeholder",
                        )}
                        rows={3}
                        style={{
                          width: "100%",
                          boxSizing: "border-box",
                          resize: "vertical",
                          minHeight: 72,
                          padding: "10px 12px",
                          borderRadius: 12,
                          border: "1.5px solid #e8edf0",
                          background: "#f8f9fa",
                          color: "#0B1E3D",
                          fontSize: 13,
                          fontFamily: "inherit",
                          lineHeight: 1.45,
                          outline: "none",
                        }}
                      />
                      <p
                        style={{
                          fontSize: 11,
                          color: "#5A6A7A",
                          margin: "5px 0 0",
                        }}
                      >
                        {bookingNote.length}/1000
                      </p>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setNoteFieldOpen(true)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        background: "none",
                        border: "none",
                        padding: 0,
                        color: "#00877A",
                        fontWeight: 700,
                        fontSize: 13,
                        fontFamily: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      {t("create.add_note_label")}
                    </button>
                  )}
                </div>
              </div>

              {/* Sticky footer — Total + terms + Confirm, always visible */}
              <div
                style={{
                  flexShrink: 0,
                  padding: "14px 24px",
                  borderTop: "1px solid #eef0f3",
                  background: "#ffffff",
                }}
              >
                {totalEgp > 0 && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 12,
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 700,
                        fontSize: 15,
                        color: "#0B1E3D",
                      }}
                    >
                      {t("create.total_label")}
                      {selectedDates.length > 1 &&
                        ` ${t("create.days_suffix").replace("{n}", String(selectedDates.length))}`}
                    </span>
                    <span
                      style={{
                        fontWeight: 900,
                        fontSize: 20,
                        color: "#0B1E3D",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatEgp(locale, grandTotalEgp, region)}
                    </span>
                  </div>
                )}

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                    cursor: "pointer",
                    marginBottom: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={agreedTerms}
                    onChange={(e) => setAgreedTerms(e.target.checked)}
                    style={{
                      marginTop: 2,
                      width: 16,
                      height: 16,
                      accentColor: "#00C2A8",
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      fontSize: 13,
                      color: "#0B1E3D",
                      fontWeight: 600,
                      lineHeight: 1.5,
                    }}
                  >
                    {t("create.terms_agree_prefix")}{" "}
                    <Link
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#00C2A8", fontWeight: 700 }}
                    >
                      {t("create.terms_link_text")}
                    </Link>{" "}
                    ·{" "}
                    <Link
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#00C2A8", fontWeight: 700 }}
                    >
                      {t("privacy.notice")}
                    </Link>{" "}
                    {t("create.terms_agree_suffix")}
                  </span>
                </label>

                {submitError && (
                  <p
                    role="alert"
                    style={{
                      fontSize: 13,
                      color: "#e74c3c",
                      margin: "0 0 12px",
                    }}
                  >
                    {submitError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void handleConfirmRequest()}
                  disabled={!agreedTerms || submitting}
                  style={{
                    width: "100%",
                    height: 52,
                    background:
                      agreedTerms && !submitting ? "#0B1E3D" : "#d0d8e0",
                    color: agreedTerms && !submitting ? "#ffffff" : "#9aa5b4",
                    fontWeight: 700,
                    fontSize: 15,
                    border: "none",
                    borderRadius: 12,
                    cursor:
                      agreedTerms && !submitting ? "pointer" : "not-allowed",
                    fontFamily: "inherit",
                    transition: "background 0.2s",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                  onMouseEnter={(e) => {
                    if (agreedTerms && !submitting)
                      e.currentTarget.style.background = "#00C2A8";
                  }}
                  onMouseLeave={(e) => {
                    if (agreedTerms && !submitting)
                      e.currentTarget.style.background = "#0B1E3D";
                  }}
                >
                  {submitting
                    ? t("create.submitting")
                    : t("create.confirm_request")}
                </button>
              </div>
            </div>
          </div>
        )}

        {showRequestModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("create.request_modal_aria")}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 200,
              background: "rgba(11,30,61,0.55)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget && !submitting) {
                setShowRequestModal(false);
              }
            }}
          >
            <div
              style={{
                background: "#ffffff",
                borderRadius: "20px 20px 0 0",
                width: "100%",
                maxWidth: 520,
                padding: "20px 24px 32px",
              }}
            >
              <h2
                style={{
                  fontSize: 18,
                  fontWeight: 800,
                  color: "#0B1E3D",
                  margin: 0,
                }}
              >
                {t("create.request_modal_heading")}
              </h2>
              <p
                style={{
                  margin: "10px 0 16px",
                  fontSize: 14,
                  color: "#5A6A7A",
                  lineHeight: 1.5,
                }}
              >
                {t("create.request_modal_description")}
              </p>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: "#f8f9fa",
                  border: "1.5px solid #eef0f3",
                  color: "#0B1E3D",
                  fontSize: 14,
                  fontWeight: 700,
                }}
              >
                <span>{t("create.total_amount_label")}</span>
                <strong>{formatEgp(locale, grandTotalEgp, region)}</strong>
              </div>
              <p
                style={{
                  margin: "14px 0 18px",
                  fontSize: 13,
                  color: "#00877A",
                  lineHeight: 1.5,
                  fontWeight: 700,
                }}
              >
                {t("create.request_modal_no_payment")}
              </p>
              {submitError && (
                <p
                  role="alert"
                  style={{ fontSize: 13, color: "#e74c3c", margin: "0 0 12px" }}
                >
                  {submitError}
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleSendRequest()}
                disabled={submitting}
                style={{
                  width: "100%",
                  height: 52,
                  background: submitting ? "#5A6A7A" : "#0B1E3D",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 15,
                  border: "none",
                  borderRadius: 12,
                  cursor: submitting ? "not-allowed" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {submitting ? t("create.processing") : t("create.send_request")}
              </button>
            </div>
          </div>
        )}

        {requestSentTripId && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("create.request_sent_aria")}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 210,
              background: "rgba(11,30,61,0.55)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                background: "#ffffff",
                borderRadius: "20px 20px 0 0",
                width: "100%",
                maxWidth: 520,
                padding: "24px 24px 32px",
              }}
            >
              <h2
                style={{
                  fontSize: 18,
                  fontWeight: 800,
                  color: "#0B1E3D",
                  margin: 0,
                }}
              >
                {t("create.request_sent_heading")}
              </h2>
              <p
                style={{
                  margin: "10px 0 20px",
                  fontSize: 14,
                  color: "#5A6A7A",
                  lineHeight: 1.5,
                }}
              >
                {t("create.trip_waitlist_confirmation")}
              </p>
              <Link
                href={`/my-trips/${requestSentTripId}`}
                onClick={() => setRequestSentTripId(null)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "100%",
                  height: 52,
                  boxSizing: "border-box",
                  background: "#0B1E3D",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 15,
                  borderRadius: 12,
                  textDecoration: "none",
                }}
              >
                {t("create.view_request")}
              </Link>
              <button
                type="button"
                onClick={() => setRequestSentTripId(null)}
                style={{
                  width: "100%",
                  marginTop: 10,
                  height: 44,
                  background: "transparent",
                  color: "#5A6A7A",
                  border: "none",
                  fontFamily: "inherit",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {t("create.close_request_sent")}
              </button>
            </div>
          </div>
        )}

        {/* ── Payment modal ── */}
        {showPaymentModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("create.payment_aria")}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 200,
              background: "rgba(11,30,61,0.55)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowPaymentModal(false);
            }}
          >
            <div
              style={{
                background: "#ffffff",
                borderRadius: "20px 20px 0 0",
                width: "100%",
                maxWidth: 520,
                maxHeight: "70dvh",
                overflowY: "auto",
                padding: "0 0 32px",
              }}
            >
              <div
                style={{
                  padding: "16px 24px 0",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <h2
                  style={{
                    fontSize: 17,
                    fontWeight: 800,
                    color: "#0B1E3D",
                    margin: 0,
                  }}
                >
                  {t("create.payment_heading")}
                </h2>
                <button
                  onClick={() => setShowPaymentModal(false)}
                  aria-label={t("create.close_payment_aria")}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "#5A6A7A",
                    padding: 4,
                    minWidth: 36,
                    minHeight: 36,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  ✕
                </button>
              </div>

              <div style={{ padding: "16px 24px 0" }}>
                {/* Total recap */}
                <div
                  style={{
                    padding: "12px 14px",
                    background: "#f8f9fa",
                    borderRadius: 12,
                    border: "1.5px solid #eef0f3",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 18,
                  }}
                >
                  <span
                    style={{ fontSize: 14, fontWeight: 600, color: "#5A6A7A" }}
                  >
                    {t("create.total_amount_label")}
                    {selectedDates.length > 1 &&
                      ` ${t("create.days_suffix").replace("{n}", String(selectedDates.length))}`}
                  </span>
                  <span
                    style={{
                      fontSize: 18,
                      fontWeight: 900,
                      color: "#0B1E3D",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatEgp(locale, checkoutTotalEgp, region)}
                  </span>
                </div>

                {/* Payment split — wallet portion + card portion */}
                {(() => {
                  const avail = walletAvailable ?? 0;
                  const walletPortion = useWallet
                    ? Math.min(checkoutTotalEgp, avail)
                    : 0;
                  const cardPortion = checkoutTotalEgp - walletPortion;
                  const walletDisabled = checkoutTotalEgp > 0 && avail <= 0;
                  return (
                    <div>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: "#0B1E3D",
                          display: "block",
                          marginBottom: 10,
                        }}
                      >
                        {t("create.payment_method_label")}
                      </span>

                      {checkoutTotalEgp > 0 && (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "12px 14px",
                            borderRadius: 12,
                            border: "1.5px solid #0B1E3D",
                            background: "rgba(11,30,61,0.04)",
                            marginBottom: 10,
                          }}
                        >
                          <span>
                            <span
                              style={{
                                display: "block",
                                fontSize: 14,
                                fontWeight: 700,
                                color: "#0B1E3D",
                              }}
                            >
                              Card
                            </span>
                            <span style={{ fontSize: 12, color: "#5A6A7A" }}>
                              Pay via Kashier
                            </span>
                          </span>
                          <strong
                            style={{
                              fontSize: 14,
                              color: "#0B1E3D",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {formatEgp(locale, cardPortion, region)}
                          </strong>
                        </div>
                      )}

                      <label
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "12px 14px",
                          borderRadius: 12,
                          border: useWallet
                            ? "1.5px solid #00C2A8"
                            : "1.5px solid #eef0f3",
                          background: useWallet
                            ? "rgba(0,194,168,0.08)"
                            : "#fff",
                          cursor: walletDisabled ? "not-allowed" : "pointer",
                          opacity: walletDisabled ? 0.55 : 1,
                          marginBottom: 10,
                        }}
                      >
                        <span>
                          <span
                            style={{
                              display: "block",
                              fontSize: 14,
                              fontWeight: 700,
                              color: "#0B1E3D",
                            }}
                          >
                            {t("create.pay_wallet")}
                          </span>
                          <span style={{ fontSize: 12, color: "#5A6A7A" }}>
                            {walletBalance === null
                              ? t("create.loading_balance")
                              : `${t("create.wallet_balance_label").replace(
                                  "{amount}",
                                  formatEgp(locale, walletBalance, region),
                                )}${
                                  walletAvailable !== null &&
                                  walletAvailable !== walletBalance
                                    ? ` · ${formatEgp(locale, walletAvailable, region)} available`
                                    : ""
                                }`}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={useWallet}
                          disabled={walletDisabled}
                          onChange={(e) => setUseWallet(e.target.checked)}
                          style={{
                            width: 18,
                            height: 18,
                            accentColor: "#00C2A8",
                            cursor: walletDisabled ? "not-allowed" : "pointer",
                          }}
                        />
                      </label>

                      <div
                        style={{
                          padding: "12px 14px",
                          borderRadius: 12,
                          background: "#f8f9fa",
                          border: "1.5px solid #eef0f3",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                          fontSize: 13,
                          color: "#0B1E3D",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                          }}
                        >
                          <span>Trip total</span>
                          <strong
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {formatEgp(locale, checkoutTotalEgp, region)}
                          </strong>
                        </div>
                        {walletPortion > 0 && (
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              color: "#00877A",
                            }}
                          >
                            <span>Paid from wallet</span>
                            <strong
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              −{formatEgp(locale, walletPortion, region)}
                            </strong>
                          </div>
                        )}
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            borderTop: "1px solid #e5e9ee",
                            paddingTop: 6,
                            marginTop: 2,
                          }}
                        >
                          <span>
                            {cardPortion === 0
                              ? "Wallet covers the total"
                              : "Pay by card (Kashier)"}
                          </span>
                          <strong
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {formatEgp(locale, cardPortion, region)}
                          </strong>
                        </div>
                      </div>

                      {walletBalance !== null && walletDisabled && (
                        <p
                          style={{
                            fontSize: 12,
                            color: "#5A6A7A",
                            margin: "8px 0 0",
                          }}
                        >
                          <Link
                            href="/wallet"
                            style={{ color: "#00C2A8", fontWeight: 600 }}
                          >
                            {t("create.top_up_wallet")}
                          </Link>
                        </p>
                      )}
                    </div>
                  );
                })()}

                {submitError && (
                  <p
                    role="alert"
                    aria-live="assertive"
                    style={{
                      fontSize: 13,
                      color: "#e74c3c",
                      background: "rgba(231,76,60,0.07)",
                      border: "1px solid rgba(231,76,60,0.2)",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginTop: 12,
                      marginBottom: 0,
                    }}
                  >
                    {submitError}
                  </p>
                )}

                {promoWarning && (
                  <p
                    role="status"
                    aria-live="polite"
                    style={{
                      fontSize: 13,
                      color: "#0B1E3D",
                      background: "rgba(245,166,35,0.12)",
                      border: "1px solid rgba(245,166,35,0.45)",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginTop: 12,
                      marginBottom: 0,
                    }}
                  >
                    {promoWarning}
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  style={{
                    marginTop: 16,
                    width: "100%",
                    height: 52,
                    background: submitting ? "#5A6A7A" : "#0B1E3D",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 15,
                    border: "none",
                    borderRadius: 12,
                    cursor: submitting ? "not-allowed" : "pointer",
                    fontFamily: "inherit",
                    transition: "background 0.2s",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                  onMouseEnter={(e) => {
                    if (!submitting)
                      e.currentTarget.style.background = "#00C2A8";
                  }}
                  onMouseLeave={(e) => {
                    if (!submitting)
                      e.currentTarget.style.background = "#0B1E3D";
                  }}
                >
                  {submitting ? (
                    <>
                      <span
                        style={{
                          width: 16,
                          height: 16,
                          border: "2px solid rgba(255,255,255,0.4)",
                          borderTopColor: "#fff",
                          borderRadius: "50%",
                          display: "inline-block",
                          animation: "spin 0.7s linear infinite",
                        }}
                        aria-hidden="true"
                      />
                      {t("create.processing")}
                    </>
                  ) : (
                    t("create.confirm_and_pay")
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        <style>{`
        .email-desktop { display: block; }
        .create-request-dates-content {
          transition: max-height 240ms ease, opacity 180ms ease, padding 240ms ease;
        }
        .create-request-dates-toggle,
        .create-trip-collapse-icon {
          display: inline-flex;
          transition: transform 220ms ease;
        }
        .create-step-dash {
          display: block;
          transition: box-shadow 180ms ease, opacity 180ms ease, transform 180ms ease;
        }
        .create-step-dash.is-ready {
          box-shadow: 0 0 0 3px rgba(0, 194, 168, 0.1);
        }
        .create-step-dash.is-active {
          animation: create-step-dash-glow 1.6s ease-in-out infinite;
          box-shadow: 0 0 0 4px rgba(0, 194, 168, 0.16), 0 0 12px rgba(0, 194, 168, 0.62);
        }
        @keyframes create-step-dash-glow {
          0%, 100% {
            transform: scaleX(1);
            box-shadow: 0 0 0 4px rgba(0, 194, 168, 0.16), 0 0 9px rgba(0, 194, 168, 0.48);
          }
          50% {
            transform: scaleX(1.12);
            box-shadow: 0 0 0 5px rgba(0, 194, 168, 0.2), 0 0 17px rgba(0, 194, 168, 0.76);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .create-request-dates-content,
          .create-request-dates-toggle,
          .create-trip-collapse-icon,
          .create-step-dash {
            animation: none !important;
            transition: none !important;
          }
        }
        @media (max-width: 767px) {
          .create-layout {
            position: relative !important;
            display: block !important;
            overflow: hidden !important;
            height: 100% !important;
          }
          .create-left {
            position: absolute !important;
            left: 0 !important;
            right: 0 !important;
            bottom: 0 !important;
            z-index: 20 !important;
            width: auto !important;
            height: min(100dvh, calc(var(--drawer-height-vh, 74) * 1dvh)) !important;
            max-height: 90dvh !important;
            margin: 0 !important;
            border: 1px solid #dfe5eb !important;
            border-bottom: none !important;
            border-radius: 20px 20px 0 0 !important;
            background: #ffffff !important;
            box-shadow: 0 -12px 30px rgba(11, 30, 61, 0.14) !important;
            overflow-y: auto !important;
          }
          .create-right {
            position: relative !important;
            margin: 0 !important;
            border-radius: 0 !important;
            height: 100% !important;
            min-height: 0 !important;
          }
          .mobile-drawer-handle-wrap {
            position: sticky;
            top: 0;
            z-index: 1;
            display: flex;
            justify-content: center;
            padding: 10px 0 6px;
            background: linear-gradient(180deg, #ffffff 70%, rgba(255,255,255,0.92) 100%);
            touch-action: none;
            cursor: ns-resize;
            user-select: none;
          }
          .mobile-drawer-handle {
            width: 44px;
            height: 5px;
            border-radius: 999px;
            background: #cfd8e2;
            display: inline-block;
          }
          .create-left > div:last-child {
            padding-top: 12px !important;
          }
          .email-desktop { display: none !important; }
        }
        @media (min-width: 768px) {
          .mobile-drawer-handle-wrap { display: none; }
        }
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
      </div>
    </MapSearchProvider>
  );
}

/* ── Helpers local to this file ── */
import { VEHICLE_LIST, VEHICLES } from "@/lib/config/vehicles";
import { formatDisplayName } from "@/lib/nominatim";
import {
  getDayHalfHourSlots,
  toMinutes,
  toHHMM,
  pickupWindowRange,
} from "@/lib/time/pickupWindow";
import {
  findSpacingConflict,
  hasSpacingConflict,
  type SpacingConflict,
  type TripSpacingWindow,
} from "@/lib/validation/tripSpacing";

function VEHICLE_LIST_LABEL(key: string, t: (key: string) => string) {
  const translated = t(`vehicles.${key}`);
  if (translated !== `vehicles.${key}`) return translated;
  return VEHICLE_LIST.find((v) => v.key === key)?.label ?? key;
}
