import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db/mongoose";
import { redact, requireRunner } from "@/lib/backup/runnerAuth";
import { BackupRun } from "@/models/BackupRun";

export const dynamic = "force-dynamic";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function POST(req: NextRequest) {
  const denied = requireRunner(req);
  if (denied) return denied;

  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b.id !== "string" || !mongoose.isValidObjectId(b.id)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }
  if (b.status !== "ok" && b.status !== "failed") {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }
  const archive =
    typeof b.archiveName === "string" && /^[A-Za-z0-9._-]+\.tar\.gz\.gpg$/.test(b.archiveName)
      ? b.archiveName
      : undefined;

  await connectDB();
  const set: Record<string, unknown> = {
    status: b.status,
    finishedAt: new Date(),
    sizeBytes: num(b.sizeBytes),
    sameVolume: typeof b.sameVolume === "boolean" ? b.sameVolume : null,
    collectionCount: num(b.collectionCount),
    documentCount: num(b.documentCount),
    error: b.status === "failed" ? redact(String(b.error ?? "Failed"), 1000) : null,
    logTail: redact(String(b.logTail ?? ""), 4000),
  };
  if (archive) set.archiveName = archive;

  const res = await BackupRun.updateOne({ _id: b.id, status: "running" }, { $set: set });
  if (!res.matchedCount) {
    return NextResponse.json({ error: "Run not found or not running" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
