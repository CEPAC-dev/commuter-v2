"use client";

import { useCallback, useEffect, useState } from "react";
import toast, { Toaster } from "react-hot-toast";
import {
  AdminButton,
  AdminCard,
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminStatusBadge,
} from "@/components/admin/layout";

type Run = {
  id: string;
  kind: "backup" | "restore-check";
  status: "queued" | "running" | "ok" | "failed";
  archiveName: string | null;
  sizeBytes: number | null;
  sameVolume: boolean | null;
  collectionCount: number | null;
  documentCount: number | null;
  error: string | null;
  logTail: string | null;
  createdAt: string;
  finishedAt: string | null;
};
type Archive = { name: string; sizeBytes: number; modifiedAt: string; checksum: boolean };
type Data = {
  runner: { online: boolean; lastSeenAt: string | null; host: string | null };
  health: {
    lastBackupAt: string | null;
    lastBackupArchive: string | null;
    lastRestoreCheckAt: string | null;
    backupStale: boolean;
    restoreUnverified: boolean;
  };
  inventory: { primary?: Archive[]; secondary?: Archive[] } | null;
  runs: Run[];
};

const mb = (n: number | null) => (n == null ? "-" : `${(n / 1048576).toFixed(1)} MB`);
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "never");

export default function BackupsClient() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/backups", { cache: "no-store" });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed to load");
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function queue(kind: "backup" | "restore-check", archiveName?: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, archiveName }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Request failed");
      toast.success(
        kind === "backup"
          ? "Backup queued. The runner on your PC will start it shortly."
          : "Restore-check queued. A terminal window will open on your PC asking for the key passphrase.",
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <AdminErrorState title={error} />;
  if (!data) return <AdminLoadingState />;

  const { runner, health, inventory, runs } = data;
  const active = runs.some((r) => r.status === "queued" || r.status === "running");
  const primary = inventory?.primary ?? [];
  const secondary = inventory?.secondary ?? [];
  const secondaryNames = new Set(secondary.map((a) => a.name));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Toaster position="top-right" />

      <AdminCard title="Health">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <AdminStatusBadge
            status={runner.online ? "online" : "offline"}
            label={runner.online ? `Runner online (${runner.host ?? "PC"})` : "Runner offline"}
            tone={runner.online ? "success" : "danger"}
          />
          <AdminStatusBadge
            status="backup"
            label={`Last backup: ${when(health.lastBackupAt)}`}
            tone={health.backupStale ? "danger" : "success"}
          />
          <AdminStatusBadge
            status="restore"
            label={health.restoreUnverified ? "Latest backup not restore-checked" : "Latest backup restore-checked"}
            tone={health.restoreUnverified ? "warning" : "success"}
          />
        </div>
        <p style={{ marginTop: 12, fontSize: 13, opacity: 0.75 }}>
          Copies share one drive (D:). They protect against deletion and corruption, not drive
          failure. Atlas Cloud Backup/PITR remains the primary recovery path.
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <AdminButton
            variant="primary"
            disabled={busy || active || !runner.online}
            onClick={() => queue("backup")}
          >
            Run backup now
          </AdminButton>
          <AdminButton
            disabled={busy || active || !runner.online || !health.lastBackupArchive}
            onClick={() => health.lastBackupArchive && queue("restore-check", health.lastBackupArchive)}
          >
            Restore-check latest
          </AdminButton>
        </div>
      </AdminCard>

      <AdminCard title="Archives on disk" description="Names, sizes and dates only. Contents never leave your PC.">
        {primary.length === 0 ? (
          <AdminEmptyState title="No archives reported yet" description="Start the runner on your PC." />
        ) : (
          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th>Archive</th><th>Size</th><th>Created</th><th>Checksum</th><th>Second copy</th><th />
              </tr>
            </thead>
            <tbody>
              {primary.map((a) => (
                <tr key={a.name}>
                  <td>{a.name}</td>
                  <td>{mb(a.sizeBytes)}</td>
                  <td>{when(a.modifiedAt)}</td>
                  <td>{a.checksum ? "yes" : "missing"}</td>
                  <td>{secondaryNames.has(a.name) ? "yes" : "missing"}</td>
                  <td>
                    <AdminButton
                      size="sm"
                      disabled={busy || active || !runner.online}
                      onClick={() => queue("restore-check", a.name)}
                    >
                      Restore-check
                    </AdminButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </AdminCard>

      <AdminCard title="Recent runs">
        {runs.length === 0 ? (
          <AdminEmptyState title="No runs yet" description="Run a backup to get started." />
        ) : (
          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th>When</th><th>Type</th><th>Status</th><th>Archive</th><th>Collections</th><th>Documents</th><th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{when(r.createdAt)}</td>
                  <td>{r.kind}</td>
                  <td>
                    <AdminStatusBadge
                      status={r.status}
                      tone={
                        r.status === "ok" ? "success" : r.status === "failed" ? "danger" : "info"
                      }
                    />
                  </td>
                  <td>{r.archiveName ?? "-"}</td>
                  <td>{r.collectionCount ?? "-"}</td>
                  <td>{r.documentCount ?? "-"}</td>
                  <td title={r.logTail ?? ""}>{r.error ?? (r.kind === "backup" ? mb(r.sizeBytes) : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </AdminCard>
    </div>
  );
}
