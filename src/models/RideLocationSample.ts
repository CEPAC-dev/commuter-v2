import { Schema, model, models, Types, type InferSchemaType } from "mongoose";

const RideLocationSampleSchema = new Schema(
  {
    rideId: { type: Types.ObjectId, ref: "Ride", required: true },
    driverId: { type: Types.ObjectId, ref: "User", required: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    accuracy: {
      type: Number,
      required: false,
      min: 0,
      max: 1_000,
      default: null,
    },
    heading: { type: Number, required: false, min: 0, max: 360, default: null },
    speed: { type: Number, required: false, min: 0, default: null },
    recordedAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false, collection: "ridelocationsamples" },
);

RideLocationSampleSchema.index({ rideId: 1, recordedAt: 1 });
RideLocationSampleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RideLocationSampleDoc = InferSchemaType<
  typeof RideLocationSampleSchema
>;
export const RideLocationSample =
  models.RideLocationSample ||
  model("RideLocationSample", RideLocationSampleSchema);
