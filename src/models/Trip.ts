import { Schema, model, models, Types, type InferSchemaType } from "mongoose";

export const PointSchema = new Schema(
  {
    address: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false },
);

const PassengerDetailSchema = new Schema(
  {
    sameAsMain: { type: Boolean, required: true, default: true },
    pickup: { type: PointSchema, required: false },
    dropoff: { type: PointSchema, required: false },
  },
  { _id: false },
);

export const StationSchema = new Schema(
  {
    id: { type: Number, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    name: { type: String, required: true },
  },
  { _id: false },
);

const StationOptionSchema = new Schema(
  {
    id: { type: Number, required: true },
    name: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    distanceKm: { type: Number, required: true, min: 0 },
    walkingMin: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

export const StopSchema = new Schema(
  {
    point: { type: PointSchema, required: true },
    alighting: { type: Number, required: true, min: 0 },
    boarding: { type: Number, required: true, min: 0 },
    waitingMinutes: { type: Number, required: true, min: 0 },
    departure: { type: String, required: false },
    arrival: { type: String, required: false },
    boardingPoint: { type: PointSchema, required: false },
    alightingPoint: { type: PointSchema, required: false },
    seatNumber: { type: Number, required: false },
    passengerNumber: { type: Number, required: false },
    rideType: { type: String, required: false },
    tripNumber: { type: Number, required: false },
  },
  { _id: false },
);

const AssignedDriverSchema = new Schema(
  {
    name: { type: String, required: false },
    phone: { type: String, required: false },
    profilePic: { type: String, required: false },
    profilePicture: { type: String, required: false },
    carBrand: { type: String, required: false },
    carModel: { type: String, required: false },
    carType: { type: String, required: false },
    modelYear: { type: String, required: false },
    vehicleColor: { type: String, required: false },
    carCapacity: { type: Number, required: false },
    carImage: { type: String, required: false },
    plate: { type: String, required: false },
    plateChar1: { type: String, required: false },
    plateChar2: { type: String, required: false },
    plateChar3: { type: String, required: false },
    plateDigits: { type: String, required: false },
  },
  { _id: false },
);

const PrivateRideOfferSchema = new Schema(
  {
    vehicleType: {
      type: String,
      required: true,
      enum: ["private_car", "taxi_private"],
    },
    priceEgp: { type: Number, required: true, min: 0 },
    offeredBy: { type: Types.ObjectId, ref: "User", required: true },
    offeredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    respondedAt: { type: Date, required: false, default: null },
    decision: {
      type: String,
      required: false,
      enum: ["accepted", "cancelled", "expired"],
    },
  },
  { _id: false },
);

const TripSchema = new Schema(
  {
    tripNumber: {
      type: Number,
      required: true,
      unique: true,
      sparse: true,
      immutable: true,
    },
    requestId: {
      type: Types.ObjectId,
      ref: "Request",
      required: false,
      index: true,
    },
    batchId: { type: String, required: false, index: true },
    regionCode: {
      type: String,
      enum: ["EGY", "KSA", "UAE"],
      default: null,
      index: true,
    },
    cityCode: { type: String, required: false, trim: true, lowercase: true, index: true },
    currencyCode: {
      type: String,
      enum: ["EGP", "SAR", "AED"],
      default: "EGP",
      index: true,
    },
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    driverId: {
      type: Types.ObjectId,
      ref: "User",
      required: false,
      index: true,
    },
    assignedDriver: {
      type: AssignedDriverSchema,
      required: false,
      default: null,
    },
    date: { type: String, required: true, index: true },
    cycleIndex: { type: Number, required: true, min: 0 },
    pickup: { type: PointSchema, required: true },
    dropoff: { type: PointSchema, required: true },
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
    retryAllowed: { type: Boolean, required: true, default: false },
    rideType: { type: String, required: true, enum: ["private", "shared"] },
    arrivalTime: { type: String, required: true },
    pickupTime: { type: String, required: true },
    distanceKm: { type: Number, required: true },
    durationMinutes: { type: Number, required: true },
    routeCoordinates: { type: [[Number]], required: false },
    priceEgp: { type: Number, required: true },
    basePriceEgp: { type: Number, required: false, min: 0 },
    appliedPromoCode: {
      type: Types.ObjectId,
      ref: "PromoCode",
      required: false,
      index: true,
      default: null,
    },
    promoDiscountType: {
      type: String,
      required: false,
      enum: ["percentage", "fixed"],
      default: null,
    },
    promoDiscountValue: {
      type: Number,
      required: false,
      min: 0,
      default: null,
    },
    // The actual EGP amount subtracted from the base fare by the promo code.
    promoDiscountAmountEgp: {
      type: Number,
      required: false,
      min: 0,
      default: null,
    },
    note: { type: String, required: false, trim: true, maxlength: 1000 },
    reviewedBy: {
      type: Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    reviewedAt: { type: Date, required: false, default: null },
    rejectionReason: {
      type: String,
      required: false,
      trim: true,
      maxlength: 500,
      default: null,
    },
    privateRideOffer: {
      type: PrivateRideOfferSchema,
      required: false,
      default: null,
    },
    kashierSessionId: { type: String, required: false },
    kashierOrderId: { type: String, required: false },
    kashierTransactionIds: {
      type: [String],
      required: false,
      default: [],
    },
    paidAt: { type: Date, required: false },
    settlementPaymentId: {
      type: Types.ObjectId,
      ref: "Payment",
      required: false,
    },
    // Vehicle-specific limits are validated against vehicles.ts at booking time.
    extraPassengers: { type: Number, default: 0, min: 0 },
    preferedGender: {
      type: String,
      enum: ["male", "female", null],
      default: null,
    },
    passengers: { type: [PassengerDetailSchema], default: [] },
    numberOfPassengers: { type: Number, default: 1, min: 1 },
    stops: { type: [StopSchema], default: [] },
    pickupStation: { type: StationSchema, required: false },
    dropoffStation: { type: StationSchema, required: false },
    seatNumbers: { type: [Number], default: [] },
    pickupStationOptions: { type: [StationOptionSchema], default: [] },
    dropoffStationOptions: { type: [StationOptionSchema], default: [] },
    walkingMinToStation: { type: Number, min: 0 },
    walkingMinFromStation: { type: Number, min: 0 },
    paymentStatus: {
      type: String,
      required: true,
      default: "pending",
      enum: ["pending", "paid", "failed", "refunded", "expired"],
    },
    status: {
      type: String,
      required: true,
      default: "pending_payment",
      enum: [
        "pending_payment",
        "waiting_list",
        "private_ride_offered",
        "approved",
        "rejected",
        "submitted",
        "matched",
        "nomatch",
        "confirmed",
        "active",
        "completed",
        "no_show",
        "refunded",
        "cancelled",
        "time_out",
      ],
    },
    cancelledBy: {
      type: String,
      required: false,
      enum: ["passenger", "driver", "admin", "admin_rejected", "system"],
    },
    cancelReason: { type: String, required: false },
    rideId: {
      type: Types.ObjectId,
      ref: "Ride",
      required: false,
      index: true,
      default: null,
    },
    pinVersion: { type: Number, required: true, min: 0, default: 0 },
    pinFailedAttempts: { type: Number, required: true, min: 0, default: 0 },
    pinLockedUntil: { type: Date, required: false },
    noShowAt: { type: Date, required: false, default: null },
    noShowReviewRequestedAt: { type: Date, required: false, default: null },
    summary: {
      type: Schema.Types.Mixed,
      default: null,
    },
    details: {
      type: Schema.Types.Mixed,
      default: null,
    },
    cancellation: {
      type: new Schema(
        {
          cancelledAt: { type: Date, required: true },
          tierLabel: { type: String, required: true },
          refundPercent: { type: Number, required: true },
          penaltyPercent: { type: Number, required: true },
          refundAmount: { type: Number, required: true },
          retainedAmount: { type: Number, required: true },
          refundStatus: {
            type: String,
            required: false,
            enum: ["pending", "approved", "rejected", "none"],
            default: "none",
          },
          reason: { type: String, required: false },
        },
        { _id: false },
      ),
      required: false,
      default: null,
    },
    adminRefund: {
      type: new Schema(
        {
          status: {
            type: String,
            required: true,
            enum: ["processing", "completed", "failed"],
          },
          paymentId: { type: Types.ObjectId, ref: "Payment", required: true },
          refundOperationId: { type: String, required: true },
          refundedAt: { type: Date },
          refundedBy: { type: Types.ObjectId, ref: "User", required: true },
          refundAmountEgp: { type: Number, required: true, min: 0 },
          gatewayRefundAmountEgp: { type: Number, min: 0 },
          kashierRefundId: { type: String },
          compensationPercent: {
            type: Number,
            required: true,
            min: 0,
            max: 100,
          },
          compensationAmountEgp: { type: Number, required: true, min: 0 },
          totalReturnEgp: { type: Number, required: true, min: 0 },
          reason: { type: String, required: false, maxlength: 300 },
          failureReason: { type: String, required: false, maxlength: 300 },
          retryAllowed: { type: Boolean, required: true, default: false },
        },
        { _id: false },
      ),
      required: false,
      default: null,
    },
  },
  { timestamps: true, collection: "trips" },
);

TripSchema.index({ requestId: 1, date: 1 });
TripSchema.index({ userId: 1, date: -1 });
TripSchema.index(
  { userId: 1, date: 1, cycleIndex: 1 },
  { name: "trip_user_date_cycle_asc" },
);
TripSchema.index({ userId: 1, createdAt: -1 });
TripSchema.index({ userId: 1, requestId: 1, createdAt: -1 });
TripSchema.index({ userId: 1, status: 1, date: -1 });
TripSchema.index({ userId: 1, paymentStatus: 1, date: -1 });
TripSchema.index({ userId: 1, regionCode: 1, cityCode: 1, date: -1 });
TripSchema.index({ driverId: 1, date: -1 });
TripSchema.index(
  { driverId: 1, date: 1, cycleIndex: 1 },
  { name: "trip_driver_date_cycle_asc" },
);
TripSchema.index(
  { date: -1, pickupTime: -1 },
  { name: "trip_admin_date_pickup_desc" },
);
TripSchema.index(
  { requestId: 1, createdAt: 1, _id: 1 },
  {
    name: "trip_waiting_request_created_asc",
    partialFilterExpression: { status: "waiting_list" },
  },
);
TripSchema.index(
  { status: 1 },
  { partialFilterExpression: { status: "waiting_list" } },
);
TripSchema.index({ kashierOrderId: 1 }, { sparse: true });

export type TripDoc = InferSchemaType<typeof TripSchema>;
const existingTripModel = models.Trip;
if (existingTripModel && !existingTripModel.schema.path("regionCode")) {
  existingTripModel.schema.add({ regionCode: TripSchema.obj.regionCode });
}
if (existingTripModel && !existingTripModel.schema.path("cityCode")) {
  existingTripModel.schema.add({
    cityCode: { type: String, required: false, trim: true, lowercase: true, index: true },
  });
}
if (existingTripModel && !existingTripModel.schema.path("preferedGender")) {
  existingTripModel.schema.add({
    preferedGender: TripSchema.obj.preferedGender,
  });
}
if (existingTripModel && !existingTripModel.schema.path("privateRideOffer")) {
  existingTripModel.schema.add({
    privateRideOffer: TripSchema.obj.privateRideOffer,
  });
}
if (existingTripModel) {
  const privateRideOfferPath =
    existingTripModel.schema.path("privateRideOffer");
  if (
    privateRideOfferPath &&
    "schema" in privateRideOfferPath &&
    !privateRideOfferPath.schema.path("expiresAt")
  ) {
    privateRideOfferPath.schema.add({
      expiresAt: PrivateRideOfferSchema.obj.expiresAt,
    });
  }
  if (privateRideOfferPath && "schema" in privateRideOfferPath) {
    const decisionPath = privateRideOfferPath.schema.path("decision");
    if (decisionPath) {
      decisionPath.validators = decisionPath.validators.filter(
        (validator: { type?: string }) => validator.type !== "enum",
      );
      decisionPath.enum("accepted", "cancelled", "expired");
    }
  }
}
if (existingTripModel) {
  const statusPath = existingTripModel.schema.path("status");
  if (statusPath) {
    statusPath.validators = statusPath.validators.filter(
      (validator: { type?: string }) => validator.type !== "enum",
    );
    statusPath.enum(
      "pending_payment",
      "waiting_list",
      "private_ride_offered",
      "approved",
      "rejected",
      "submitted",
      "matched",
      "nomatch",
      "confirmed",
      "active",
      "completed",
      "no_show",
      "refunded",
      "cancelled",
      "time_out",
    );
  }
}
export const Trip = existingTripModel || model("Trip", TripSchema);
