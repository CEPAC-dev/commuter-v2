import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db/mongoose";
import { requireRunner } from "@/lib/backup/runnerAuth";
import { BackupRun, BackupRunnerState } from "@/models/BackupRun";

export const dynamic = "force-dynamic";

/**
 * Runner heartbeat + job claim. Body (optional): { host, inventory }.
 * Inventory must contain file names/sizes/dates only; never paths with secrets.
 */
export async function POST(req: NextRequest) {
  const denied = requireRunner(req);
  if (denied) return denied;
  await connectDB();

  const body = (await req.json().catch(() => ({}))) as {
    host?: string;
    inventory?: unknown;
  };
  const update: Record<string, unknown> = { lastSeenAt: new Date() };
  if (typeof body.host === "string") update.host = body.host.slice(0, 80);
  if (body.inventory && JSON.stringify(body.inventory).length < 50_000) {
    update.inventory = body.inventory;
  }
  await BackupRunnerState.updateOne({ _id: "runner" }, { $set: update }, { upsert: true });

  // Anything stuck "running" for >2h means the runner died; fail it so the queue unblocks.
  await BackupRun.updateMany(
    { status: "running", claimedAt: { $lt: new Date(Date.now() - 2 * 3600_000) } },
    { $set: { status: "failed", error: "Runner timed out", finishedAt: new Date() } },
  );

  const job = await BackupRun.findOneAndUpdate(
    { status: "queued" },
    { $set: { status: "running", claimedAt: new Date() } },
    { sort: { createdAt: 1 }, new: true },
  ).lean();

  if (!job) return NextResponse.json({ job: null });
  return NextResponse.json({
    job: { id: String(job._id), kind: job.kind, archiveName: job.archiveName },
  });
}
