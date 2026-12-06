import test from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { Log } from "../src/models/Log.ts";

test("ride no-show logs accept pickup_in_progress as the previous trip status", async () => {
  const log = new Log({
    userId: new Types.ObjectId(),
    status: "no_show",
    previousStatus: "pickup_in_progress",
    action: "trip_no_show_marked",
    description: "Trip marked as no-show at ride completion.",
    actorType: "driver",
  });

  await assert.doesNotReject(() => log.validate());
});
