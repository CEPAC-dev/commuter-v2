import { Schema, model, models, Types, type InferSchemaType } from "mongoose";

const NOTIFICATION_TYPES = [
  "payment_required",
  "payment_paid",
  "payment_failed",
  "request_created",
  "trip_submitted",
  "driver_assigned",
  "ride_assigned",
  "trip_completed",
  "trip_chat_message",
  "trip_refund_update",
  "request_cancelled",
  "withdrawal_approved",
  "withdrawal_rejected",
  "referral_bonus",
  "ride_offer",
  "admin_broadcast",
  "waiting_list_created",
  "waiting_list_approved",
  "waiting_list_rejected",
  "private_ride_offer",
  "station_suggestion_submitted",
  "station_suggestion_reviewed",
  "ride_incident",
  "ride_incident_resolution",
  "no_show_trip",
  "driver_en_route",
  "trip_active",
  "pickup_eta_15m",
] as const;

const NotificationSchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    type: {
      type: String,
      required: true,
      enum: NOTIFICATION_TYPES,
    },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    titleAr: { type: String, default: "", trim: true, maxlength: 120 },
    bodyAr: { type: String, default: "", trim: true, maxlength: 500 },
    data: { type: Schema.Types.Mixed, default: {} },
    sentAt: { type: Date, default: Date.now, index: true },
    deliveryStatus: {
      type: String,
      enum: ["pending", "delivered", "seen", "read"],
      default: "pending",
      index: true,
    },
    deliveredAt: { type: Date, default: null },
    seenAt: { type: Date, default: null },
    isRead: { type: Boolean, required: true, default: false, index: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "notifications" },
);

NotificationSchema.index({ userId: 1, createdAt: -1 });

export type NotificationDoc = InferSchemaType<typeof NotificationSchema>;

const existingNotificationModel = models.Notification;
if (existingNotificationModel) {
  for (const [path, definition] of [
    ["titleAr", { type: String, default: "", trim: true, maxlength: 120 }],
    ["bodyAr", { type: String, default: "", trim: true, maxlength: 500 }],
  ] as const) {
    if (!existingNotificationModel.schema.path(path)) {
      existingNotificationModel.schema.add({ [path]: definition });
    }
  }
  const typePath = existingNotificationModel.schema.path("type");
  if (typePath && "enumValues" in typePath) {
    typePath.validators = typePath.validators.filter(
      (validator: { type?: string }) => validator.type !== "enum",
    );
    typePath.enum(...NOTIFICATION_TYPES);
  }
}

export const Notification =
  existingNotificationModel || model("Notification", NotificationSchema);
