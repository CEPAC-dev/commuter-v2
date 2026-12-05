import { Schema, model, models, Types, type InferSchemaType } from "mongoose";
import { PointSchema, StationSchema } from "./Trip";

export const AssignedDriverSchema = new Schema(
  {
    name: { type: String, required: false },
    phone: { type: String, required: false },
    profilePic: { type: String, required: false },
    profilePicture: { type: String, required: false },
    carBrand: { type: String, required: false },
    carModel: { type: String, required: false },
    carType: { type: String, required: false },
    vehicleColor: { type: String, required: false },
    carCapacity: { type: Number, required: false },
    modelYear: { type: String, required: false },
    carImage: { type: String, required: false },
    plate: { type: String, required: false },
    plateChar1: { type: String, required: false },
    plateChar2: { type: String, required: false },
    plateChar3: { type: String, required: false },
    plateDigits: { type: String, required: false },
  },
  { _id: false },
); // same shape as Trip's — extract this too if you want a single source of truth

const RidePassengerSchema = new Schema(
  {
    tripId: { type: Types.ObjectId, ref: "Trip", required: true },
    tripNumber: { type: Number, required: false },
    userId: { type: Types.ObjectId, ref: "User", required: true },
    passengerNumber: { type: Number, required: false, min: 1 },
    pickup: { type: PointSchema, required: true },
    dropoff: { type: PointSchema, required: true },
    pickupOrder: { type: Number, required: true, min: 0 },
    dropoffOrder: { type: Number, required: true, min: 0 },
    numberOfPassengers: { type: Number, required: true, min: 1, default: 1 },
    tripCost: { type: Number, required: true, min: 0, default: 0 },
    pickupStation: { type: StationSchema, required: false },
    dropoffStation: { type: StationSchema, required: false },
    seatNumbers: { type: [Number], default: [] },
    arrivedAt: { type: Date, required: false, default: null },
    noShowAt: { type: Date, required: false, default: null },
    status: {
      type: String,
      required: true,
      default: "waiting",
      enum: [
        "waiting",
        "boarding",
        "on_board",
        "picked_up",
        "dropped_off",
        "no_show",
        "cancelled",
      ],
    },
  },
  { _id: false },
);

// Append-only audit trail of every driver action/status change on this ride.
const RideLogEntrySchema = new Schema(
  {
    action: { type: String, required: true },
    tripId: { type: Types.ObjectId, ref: "Trip", required: false },
    userId: { type: Types.ObjectId, ref: "User", required: false },
    stationIndex: { type: Number, required: false },
    stationName: { type: String, required: false },
    previousStatus: { type: String, required: false },
    newStatus: { type: String, required: false },
    metadata: { type: Schema.Types.Mixed, required: false, default: {} },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const RideRouteStopSchema = new Schema(
  {
    point: { type: PointSchema, required: true },
    arrival: { type: String, required: false },
    departure: { type: String, required: false },
    waitingMinutes: { type: Number, required: false, default: 0 },
    boardingNumber: { type: Number, required: true, default: 0, min: 0 },
    alightingNumber: { type: Number, required: true, default: 0, min: 0 },
    boarding: { type: Schema.Types.Mixed, default: [] },
    alighting: { type: Schema.Types.Mixed, default: [] },
  },
  { _id: false },
);

const RideSchema = new Schema(
  {
    rideNumber: {
      type: Number,
      required: true,
      unique: true,
      sparse: true,
      immutable: true,
    },
    regionCode: {
      type: String,
      enum: ["EGY", "KSA", "UAE"],
      default: null,
      index: true,
    },
    cityCode: { type: String, required: false, trim: true, lowercase: true, index: true },
    availabilityId: {
      type: Types.ObjectId,
      ref: "Availability",
      required: false,
      default: null,
    },
    driverId: {
      type: Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    assignedDriver: {
      type: AssignedDriverSchema,
      required: false,
      default: null,
    },
    date: { type: String, required: true, index: true },
    rideType: { type: String, required: true, enum: ["private", "shared"] },
    vehicleType: {
      type: String,
      required: true,
      enum: [
        "private_car",
        "taxi_private",
        "taxi_shared",
        "shared_car",
        "van_shared",
        "microbus_shared",
        "mini_bus",
      ],
    },
    // combined, ordered pickup/dropoff sequence across all passengers on this ride
    route: { type: [RideRouteStopSchema], default: [] },
    routeCoordinates: {
      type: [{ lat: { type: Number, required: true }, lng: { type: Number, required: true } }],
      default: [],
    },
    pickupStation: { type: StationSchema, required: false },
    dropoffStation: { type: StationSchema, required: false },
    driverOrigin: { type: PointSchema, required: false },
    driverDestination: { type: PointSchema, required: false },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    passengers: { type: [RidePassengerSchema], default: [] },
    passengersCount: { type: Number, min: 0, required: false },
    passengerNumberSequence: { type: Number, required: true, min: 0, default: 0 },
    totalCost: { type: Number, required: true, default: 0 },
    additionalFees: { type: Number, required: false, default: 0 },
    kmRate: { type: Number, required: false, default: 0 },
    hrRate: { type: Number, required: false, default: 0 },
    // Audit trail of every action/status change made on this ride.
    logs: { type: [RideLogEntrySchema], default: [] },
    cancellation: {
      type: {
        cancelledAt: { type: Date },
        tier: { type: String },
        penaltyPercent: { type: Number },
        penaltyAmount: { type: Number },
        availabilityRemoved: { type: Boolean },
        reason: { type: String },
      },
      required: false,
    },
    status: {
      type: String,
      required: true,
      default: "matched",
      enum: ["matched", "confirmed", "active", "completed", "cancelled"],
    },
    completedAt: { type: Date, required: false },
    // Broadcast ride-offer bookkeeping — does not change the status enum above.
    offeredToDriverIds: { type: [Types.ObjectId], ref: "User", default: [] },
    rejectedByDriverIds: { type: [Types.ObjectId], ref: "User", default: [] },
    needsManualAssignment: { type: Boolean, required: true, default: false },
    hasOpenIncident: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, collection: "rides" },
);

RideSchema.index({ driverId: 1, date: -1 });
RideSchema.index({ availabilityId: 1 });
RideSchema.index({ "passengers.tripId": 1 });
RideSchema.index(
  { date: -1, startTime: -1 },
  { name: "ride_admin_date_start_desc" },
);

const existingRideModel = models.Ride;
if (existingRideModel && !existingRideModel.schema.path("regionCode")) {
  existingRideModel.schema.add({ regionCode: RideSchema.obj.regionCode });
}
if (existingRideModel && !existingRideModel.schema.path("cityCode")) {
  existingRideModel.schema.add({
    cityCode: { type: String, required: false, trim: true, lowercase: true, index: true },
  });
}
if (existingRideModel && !existingRideModel.schema.path("passengersCount")) {
  existingRideModel.schema.add({
    passengersCount: RideSchema.obj.passengersCount,
  });
}
if (existingRideModel && !existingRideModel.schema.path("hasOpenIncident")) {
  existingRideModel.schema.add({
    hasOpenIncident: RideSchema.obj.hasOpenIncident,
  });
}
if (existingRideModel && !existingRideModel.schema.path("routeCoordinates")) {
  existingRideModel.schema.add({
    routeCoordinates: RideSchema.obj.routeCoordinates,
  });
}
const existingPassengersPath = existingRideModel?.schema.path("passengers");
if (
  existingPassengersPath instanceof Schema.Types.DocumentArray &&
  !existingPassengersPath.schema.path("tripNumber")
) {
  existingPassengersPath.schema.add({
    tripNumber: RidePassengerSchema.obj.tripNumber,
  });
}

export type RideDoc = InferSchemaType<typeof RideSchema>;
export const Ride = existingRideModel || model("Ride", RideSchema);
