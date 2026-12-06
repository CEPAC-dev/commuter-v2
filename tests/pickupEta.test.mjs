import test from "node:test";
import assert from "node:assert/strict";

const {
  getNextPickupGroup,
  isPickupEtaWithinNotificationWindow,
} = await import("../src/lib/liveLocation/pickupEta.ts");

test("selects only waiting passengers at the nearest upcoming pickup station", () => {
  const nextPickup = getNextPickupGroup(
    [
      { point: { lat: 30, lng: 31 } },
      { point: { lat: 30.1, lng: 31.1 } },
      { point: { lat: 30.2, lng: 31.2 } },
    ],
    [
      { tripId: "later", userId: "user-2", status: "waiting", pickupOrder: 3 },
      { tripId: "onboard", userId: "user-3", status: "on_board", pickupOrder: 1 },
      { tripId: "next-a", userId: "user-1", status: "waiting", pickupOrder: 2 },
      { tripId: "next-b", userId: "user-4", status: "waiting", pickupOrder: 2 },
    ],
  );

  assert.deepEqual(nextPickup, {
    stationIndex: 2,
    point: { lat: 30.1, lng: 31.1 },
    passengers: [
      { tripId: "next-a", userId: "user-1" },
      { tripId: "next-b", userId: "user-4" },
    ],
  });
});

test("does not select a pickup without a valid station or passenger identity", () => {
  assert.equal(
    getNextPickupGroup([{ point: { lat: 30, lng: 31 } }], [
      { tripId: "missing-order", userId: "user-1", status: "waiting" },
      { tripId: "invalid-order", userId: "user-2", status: "waiting", pickupOrder: 4 },
    ]),
    null,
  );
});

test("matches the pickup station name when its ordered index is unavailable", () => {
  const nextPickup = getNextPickupGroup(
    [
      { point: { lat: 30, lng: 31, address: "First stop" } },
      { point: { lat: 30.1, lng: 31.1, address: "Second stop" } },
    ],
    [
      {
        tripId: "legacy-trip",
        userId: "user-1",
        status: "waiting",
        pickupOrder: 0,
        pickupStation: { name: "Second stop" },
      },
    ],
  );

  assert.equal(nextPickup?.stationIndex, 2);
  assert.deepEqual(nextPickup?.passengers, [
    { tripId: "legacy-trip", userId: "user-1" },
  ]);
});

test("the ETA alert fires only for positive estimates within 15 minutes", () => {
  assert.equal(isPickupEtaWithinNotificationWindow(15), true);
  assert.equal(isPickupEtaWithinNotificationWindow(1), true);
  assert.equal(isPickupEtaWithinNotificationWindow(0), false);
  assert.equal(isPickupEtaWithinNotificationWindow(16), false);
});
