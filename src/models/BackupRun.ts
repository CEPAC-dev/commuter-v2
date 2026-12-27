import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const BACKUP_KINDS = ["backup", "restore-check"] as const;
export const BACKUP_STATUSES = ["queued", "running", "ok", "failed"] as const;

const BackupRunSchema = new Schema(
  {
    kind: { type: String, enum: BACKUP_KINDS, required: true },
    status: { type: String, enum: BACKUP_STATUSES, default: "queued", index: true },
    trigger: { type: String, enum: ["manual", "schedule"], default: "manual" },
    requestedBy: { type: String, default: null },
    archiveName: { type: String, default: null },
    sizeBytes: { type: Number, default: null },
    sameVolume: { type: Boolean, default: null },
    collectionCount: { type: Number, default: null },
    documentCount: { type: Number, default: null },
    error: { type: String, default: null }, // redacted
    logTail: { type: String, default: null }, // redacted
    claimedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "backupruns" },
);
BackupRunSchema.index({ createdAt: -1 });

export type BackupRunDoc = InferSchemaType<typeof BackupRunSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const BackupRun: Model<BackupRunDoc> =
  (mongoose.models.BackupRun as Model<BackupRunDoc>) ||
  mongoose.model<BackupRunDoc>("BackupRun", BackupRunSchema);

/** Singleton heartbeat + archive inventory published by the local runner. */
const BackupRunnerStateSchema = new Schema(
  {
    _id: { type: String, default: "runner" },
    lastSeenAt: { type: Date, default: null },
    host: { type: String, default: null },
    inventory: { type: Schema.Types.Mixed, default: null }, // names/sizes/dates only
  },
  { collection: "backuprunnerstate" },
);

export const BackupRunnerState =
  (mongoose.models.BackupRunnerState as Model<{
    _id: string;
    lastSeenAt: Date | null;
    host: string | null;
    inventory: unknown;
  }>) ||
  mongoose.model("BackupRunnerState", BackupRunnerStateSchema);
