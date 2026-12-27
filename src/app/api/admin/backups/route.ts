import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { connectDB } from "@/lib/db/mongoose";
import {
  BACKUP_KINDS,
  BackupRun,
  BackupRunnerState,
} from "@/models/BackupRun";

export const dynamic = "force-dynamic";

const RUNNER_ONLINE_MS = 2 * 60 * 1000;
const BACKUP_STALE_MS = 26 * 60 * 60 * 1000;

async function guard() {
  const auth = await adminAuth();
  if (!auth.authorized) return { response: auth.response };
  // Only unrestricted admins (no fine-grained permission list) may touch backups.
  if (auth.permissions.length > 0) {
    return {
      response: NextResponse.json({ error: "Full admin access required" }, { status: 403 }),
    };
  }
  return { userId: auth.userId };
}

export async function GET() {
  const g = await guard();
  if (g.response) return g.response;
  await connectDB();

  const [runs, state, lastBackupOk, lastRestoreOk] = await Promise.all([
    BackupRun.find().sort({ createdAt: -1 }).limit(30).lean(),
    BackupRunnerState.findById("runner").lean(),
    BackupRun.findOne({ kind: "backup", status: "ok" }).sort({ finishedAt: -1 }).lean(),
    BackupRun.findOne({ kind: "restore-check", status: "ok" }).sort({ finishedAt: -1 }).lean(),
  ]);

  const latestVerified = lastBackupOk?.archiveName
    ? await BackupRun.exists({
        kind: "restore-check",
        status: "ok",
        archiveName: lastBackupOk.archiveName,
      })
    : null;

  const now = Date.now();
  const lastSeen = state?.lastSeenAt ? new Date(state.lastSeenAt).getTime() : 0;
  const lastBackupAt = lastBackupOk?.finishedAt
    ? new Date(lastBackupOk.finishedAt).getTime()
    : 0;

  return NextResponse.json({
    runner: {
      online: now - lastSeen < RUNNER_ONLINE_MS,
      lastSeenAt: state?.lastSeenAt ?? null,
      host: state?.host ?? null,
    },
    health: {
      lastBackupAt: lastBackupOk?.finishedAt ?? null,
      lastBackupArchive: lastBackupOk?.archiveName ?? null,
      lastRestoreCheckAt: lastRestoreOk?.finishedAt ?? null,
      backupStale: !lastBackupAt || now - lastBackupAt > BACKUP_STALE_MS,
      // The latest backup has no passing restore-check yet.
      restoreUnverified: !!lastBackupOk && !latestVerified,
    },
    inventory: state?.inventory ?? null,
    runs: runs.map((r) => ({
      id: String(r._id),
      kind: r.kind,
      status: r.status,
      trigger: r.trigger,
      archiveName: r.archiveName,
      sizeBytes: r.sizeBytes,
      sameVolume: r.sameVolume,
      collectionCount: r.collectionCount,
      documentCount: r.documentCount,
      error: r.error,
      logTail: r.logTail,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    })),
  });
}

export async function POST(req: NextRequest) {
  const g = await guard();
  if (g.response) return g.response;

  const body = (await req.json().catch(() => ({}))) as {
    kind?: string;
    archiveName?: string;
  };
  if (!body.kind || !(BACKUP_KINDS as readonly string[]).includes(body.kind)) {
    return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  }
  // Archive names only: never accept a path from the browser.
  let archiveName: string | null = null;
  if (body.kind === "restore-check") {
    if (!body.archiveName || !/^[A-Za-z0-9._-]+\.tar\.gz\.gpg$/.test(body.archiveName)) {
      return NextResponse.json({ error: "Invalid archive name" }, { status: 400 });
    }
    archiveName = body.archiveName;
  }

  await connectDB();
  const busy = await BackupRun.exists({ status: { $in: ["queued", "running"] } });
  if (busy) {
    return NextResponse.json(
      { error: "Another backup job is already queued or running" },
      { status: 409 },
    );
  }

  const run = await BackupRun.create({
    kind: body.kind as (typeof BACKUP_KINDS)[number],
    archiveName,
    status: "queued",
    trigger: "manual",
    requestedBy: "userId" in g ? g.userId : null,
  });
  return NextResponse.json({ id: String(run._id), status: "queued" }, { status: 201 });
}
