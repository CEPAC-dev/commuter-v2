import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const stateKey = "commuter.admin.trips-search-test";
const state = {
  authorized: true,
  users: [],
  userSearch: null,
  tripQuery: null,
  tripSort: null,
  aggregatePipeline: null,
  trips: [],
};
globalThis[Symbol.for(stateKey)] = state;

const mockedModules = new Map([
  [
    "@/lib/middleware/adminAuth",
    `export async function adminAuth() {
      return { authorized: true, userId: "admin" };
    }`,
  ],
  ["@/lib/db/mongoose", "export async function connectDB() {}"],
  ["@/models/Request", "export {};"],
  ["@/models/Ride", "export {};"],
  [
    "@/models/User",
    `const state = globalThis[Symbol.for(${JSON.stringify(stateKey)})];
    export const User = {
      collection: { name: "users" },
      find(query) {
        state.userSearch = query;
        return { select() { return { lean: async () => state.users }; } };
      },
    };`,
  ],
  [
    "@/models/Trip",
    `const state = globalThis[Symbol.for(${JSON.stringify(stateKey)})];
    export const Trip = {
      find(query) {
        state.tripQuery = query;
        const builder = {
          sort(sort) {
            state.tripSort = sort;
            return builder;
          },
          skip() { return builder; },
          limit() { return builder; },
          populate() { return builder; },
          lean: async () => state.trips,
        };
        return builder;
      },
      aggregate(pipeline) {
        state.aggregatePipeline = pipeline;
        return { exec: async () => state.trips };
      },
      populate: async (rows) => rows,
      countDocuments: async () => 0,
    };`,
  ],
  [
    "@/types/booking",
    `export const TRIP_STATUSES = [
      "pending_payment", "waiting_list", "private_ride_offered", "approved",
      "rejected", "submitted", "matched", "nomatch", "confirmed", "active",
      "completed", "no_show", "refunded", "cancelled", "time_out"
    ];`,
  ],
  [
    "@/lib/admin/transactionDescriptionFilters",
    `export function escapeRegexLiteral(value) {
      return value.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
    }`,
  ],
]);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = mockedModules.get(specifier);
    if (source) {
      return {
        url: `data:text/javascript,${encodeURIComponent(source)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { GET } = await import("../src/app/api/admin/trips/route.ts");

beforeEach(() => {
  state.authorized = true;
  state.users = [{ _id: "user-1" }, { _id: "user-2" }];
  state.userSearch = null;
  state.tripQuery = null;
  state.tripSort = null;
  state.aggregatePipeline = null;
  state.trips = [];
});

test("username searches are case-insensitive, escaped, and can combine with status", async () => {
  const response = await GET(
    new Request(
      "http://localhost/api/admin/trips?q=Ali%20%28.*%29&searchBy=username&status=submitted",
    ),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(state.userSearch, {
    name: { $regex: "Ali \\(\\.\\*\\)", $options: "i" },
  });
  assert.deepEqual(state.tripQuery, {
    userId: { $in: ["user-1", "user-2"] },
    status: "submitted",
  });
});

test("invalid trip statuses are rejected", async () => {
  const response = await GET(
    new Request("http://localhost/api/admin/trips?status=unknown"),
  );

  assert.equal(response.status, 400);
  assert.equal(state.tripQuery, null);
});

test("created date can be sorted ascending", async () => {
  const response = await GET(
    new Request(
      "http://localhost/api/admin/trips?sortBy=createdAt&sortDirection=asc",
    ),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(state.tripSort, { createdAt: 1, _id: 1 });
});

test("user sorting uses the associated user's name before pagination", async () => {
  const response = await GET(
    new Request(
      "http://localhost/api/admin/trips?sortBy=user&sortDirection=desc&page=2&limit=5",
    ),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(state.aggregatePipeline[3], {
    $sort: { "_sortUser.name": -1, _id: 1 },
  });
  assert.deepEqual(state.aggregatePipeline.slice(4, 6), [
    { $skip: 5 },
    { $limit: 5 },
  ]);
});
