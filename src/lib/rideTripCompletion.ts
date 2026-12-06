export function getCompletableTripIds(
  ridePassengers: readonly { tripId?: unknown; status?: unknown }[],
  trips: readonly { _id: unknown; status?: unknown }[],
): string[] {
  const droppedOffTripIds = new Set(
    ridePassengers
      .filter(
        (passenger) =>
          String(passenger.status ?? "").toLowerCase() === "dropped_off",
      )
      .map((passenger) => String(passenger.tripId ?? ""))
      .filter(Boolean),
  );

  return trips
    .filter(
      (trip) =>
        trip.status === "active" && droppedOffTripIds.has(String(trip._id)),
    )
    .map((trip) => String(trip._id));
}

export function areRidePassengersTerminal(
  ridePassengers: readonly { status?: unknown }[],
): boolean {
  const terminalStatuses = new Set(["dropped_off", "no_show", "cancelled"]);
  return (
    ridePassengers.length > 0 &&
    ridePassengers.every((passenger) =>
      terminalStatuses.has(String(passenger.status ?? "").toLowerCase()),
    )
  );
}

export function getNoShowTripIds(
  ridePassengers: readonly { tripId?: unknown; status?: unknown }[],
  trips: readonly { _id: unknown; status?: unknown }[],
): string[] {
  const noShowTripIds = new Set(
    ridePassengers
      .filter(
        (passenger) =>
          String(passenger.status ?? "").toLowerCase() === "no_show",
      )
      .map((passenger) => String(passenger.tripId ?? ""))
      .filter(Boolean),
  );

  return trips
    .filter(
      (trip) =>
        noShowTripIds.has(String(trip._id)) &&
        ["matched", "confirmed", "pickup_in_progress"].includes(
          String(trip.status ?? ""),
        ),
    )
    .map((trip) => String(trip._id));
}
