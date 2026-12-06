export const PICKUP_ETA_NOTIFICATION_WINDOW_MINUTES = 15;

export interface PickupEtaPassenger {
  tripId?: unknown;
  userId?: unknown;
  status?: unknown;
  pickupOrder?: unknown;
  pickupStation?: { name?: unknown; address?: unknown } | null;
}

export interface PickupEtaStop {
  point?: {
    lat?: unknown;
    lng?: unknown;
    address?: unknown;
  } | null;
}

export interface UpcomingPickup {
  stationIndex: number;
  point: { lat: number; lng: number };
  passengers: Array<{ tripId: string; userId: string }>;
}

export function getNextPickupGroup(
  route: readonly PickupEtaStop[],
  passengers: readonly PickupEtaPassenger[],
): UpcomingPickup | null {
  const groups = new Map<number, UpcomingPickup>();
  const normalizeName = (value: unknown) =>
    typeof value === "string" ? value.trim().toLowerCase() : "";

  for (const passenger of passengers) {
    if (String(passenger.status ?? "").toLowerCase() !== "waiting") continue;

    const pickupOrder = Number(passenger.pickupOrder);
    const pickupStationName = normalizeName(
      passenger.pickupStation?.name ?? passenger.pickupStation?.address,
    );
    const stationIndex =
      Number.isInteger(pickupOrder) &&
      pickupOrder >= 1 &&
      pickupOrder <= route.length
        ? pickupOrder
        : route.findIndex(
              (stop) =>
                pickupStationName !== "" &&
                normalizeName(stop.point?.address) === pickupStationName,
            ) + 1;
    if (
      !Number.isInteger(stationIndex) ||
      stationIndex < 1 ||
      stationIndex > route.length
    ) {
      continue;
    }

    const point = route[stationIndex - 1]?.point;
    const tripId = passenger.tripId ? String(passenger.tripId) : "";
    const userId = passenger.userId ? String(passenger.userId) : "";
    if (
      !point ||
      typeof point.lat !== "number" ||
      !Number.isFinite(point.lat) ||
      typeof point.lng !== "number" ||
      !Number.isFinite(point.lng) ||
      !tripId ||
      !userId
    ) {
      continue;
    }

    const group = groups.get(stationIndex) ?? {
      stationIndex,
      point: { lat: point.lat, lng: point.lng },
      passengers: [],
    };
    group.passengers.push({ tripId, userId });
    groups.set(stationIndex, group);
  }

  const nextStationIndex = Math.min(...groups.keys());
  return Number.isFinite(nextStationIndex)
    ? groups.get(nextStationIndex) ?? null
    : null;
}

export function isPickupEtaWithinNotificationWindow(etaMinutes: number) {
  return (
    Number.isFinite(etaMinutes) &&
    etaMinutes > 0 &&
    etaMinutes <= PICKUP_ETA_NOTIFICATION_WINDOW_MINUTES
  );
}
