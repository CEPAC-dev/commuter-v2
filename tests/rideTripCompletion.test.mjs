import test from "node:test";
import assert from "node:assert/strict";

const {
  areRidePassengersTerminal,
  getCompletableTripIds,
  getNoShowTripIds,
} = await import("../src/lib/rideTripCompletion.ts");

test("ride passengers are terminal only after everyone is dropped off, no-show, or cancelled", () => {
  assert.equal(
    areRidePassengersTerminal([
      { status: "dropped_off" },
      { status: "no_show" },
      { status: "cancelled" },
    ]),
    true,
  );
  assert.equal(
    areRidePassengersTerminal([{ status: "dropped_off" }, { status: "waiting" }]),
    false,
  );
  assert.equal(areRidePassengersTerminal([]), false);
});

test("only active trips confirmed as dropped off are completable", () => {
  const result = getCompletableTripIds(
    [
      { tripId: "cancelled-active", status: "cancelled" },
      { tripId: "no-show-active", status: "no_show" },
      { tripId: "picked-up", status: "boarding" },
      { tripId: "dropped-off", status: "dropped_off" },
      { tripId: "still-confirmed", status: "waiting" },
    ],
    [
      { _id: "cancelled-active", status: "active" },
      { _id: "no-show-active", status: "active" },
      { _id: "picked-up", status: "active" },
      { _id: "dropped-off", status: "active" },
      { _id: "cancelled-trip", status: "cancelled" },
      { _id: "refunded-trip", status: "refunded" },
      { _id: "still-confirmed", status: "confirmed" },
    ],
  );

  assert.deepEqual(result, ["dropped-off"]);
});

test("returns no completion candidates when no active trips exist", () => {
  assert.deepEqual(
    getCompletableTripIds([], [
      { _id: "confirmed", status: "confirmed" },
      { _id: "cancelled", status: "cancelled" },
    ]),
    [],
  );
});

test("only matched, confirmed, or pickup-in-progress no-shows move to terminal Trip status", () => {
  assert.deepEqual(
    getNoShowTripIds(
      [
        { tripId: "matched", status: "no_show" },
        { tripId: "confirmed", status: "no_show" },
        { tripId: "pickup-in-progress", status: "no_show" },
        { tripId: "active", status: "no_show" },
        { tripId: "completed", status: "no_show" },
        { tripId: "cancelled", status: "no_show" },
        { tripId: "refunded", status: "no_show" },
        { tripId: "present", status: "on_board" },
      ],
      [
        { _id: "matched", status: "matched" },
        { _id: "confirmed", status: "confirmed" },
        { _id: "pickup-in-progress", status: "pickup_in_progress" },
        { _id: "active", status: "active" },
        { _id: "completed", status: "completed" },
        { _id: "cancelled", status: "cancelled" },
        { _id: "refunded", status: "refunded" },
        { _id: "present", status: "matched" },
      ],
    ),
    ["matched", "confirmed", "pickup-in-progress"],
  );
});

test("end-ride no-show transition has guarded status and IDs-only audit", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(
    new URL("../src/app/api/actions/ride/[rideId]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /getNoShowTripIds\(actionPassengers, linkedTrips\)/);
  assert.match(
    route,
    /status: \{\s*\$in: \["matched", "confirmed", "pickup_in_progress"\],?\s*\}[\s\S]*?\$set: \{ status: "no_show", noShowAt \}/,
  );
  assert.match(route, /action: "trip_no_show_marked"/);
  assert.match(
    route,
    /description: "Trip marked as no-show at ride end\."/,
  );
});
