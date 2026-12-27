"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileCheck2, RefreshCw } from "lucide-react";
import toast, { Toaster } from "react-hot-toast";
import {
  AdminButton,
  AdminCard,
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminStatusBadge,
} from "@/components/admin/layout";

type CollectionSummary = {
  name: string;
  count: number;
  indexCount: number;
  isGridFsChunks: boolean;
};

type Overview = {
  database: string;
  checkedAt: string;
  totalCollections: number;
  totalDocuments: number;
  migrationDocuments: number;
  collections: CollectionSummary[];
};

type VerifyResult = {
  fileName: string;
  ok: boolean;
  database?: string;
  scope?: string;
  totalCollections?: number;
  totalDocuments?: number;
  finishedAt?: string;
  message: string;
};

export default function BackupsClient() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [filter, setFilter] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/backups", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to load database summary");
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load database summary");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function triggerExport(url: string, label: string) {
    setDownloading(label);
    const a = document.createElement("a");
    a.href = url;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success(`Started download (${label}) — check your browser downloads.`);
    setTimeout(() => setDownloading(null), 2500);
  }

  async function verifyLocalArchive(file: File) {
    setVerifying(true);
    setVerifyResult(null);
    try {
      const stream = file.name.endsWith(".gz")
        ? file.stream().pipeThrough(new DecompressionStream("gzip"))
        : file.stream();

      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let docLines = 0;
      let colLines = 0;
      let footer: Record<string, unknown> | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          if (line.startsWith('{"type":"doc"')) {
            docLines += 1;
          } else {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            if (parsed.type === "collection") colLines += 1;
            if (parsed.type === "footer") footer = parsed;
          }
        }
      }
      if (buffer.trim()) {
        const parsed = JSON.parse(buffer) as Record<string, unknown>;
        if (parsed.type === "footer") footer = parsed;
      }

      const ok =
        !!footer &&
        footer.complete === true &&
        footer.totalDocuments === docLines &&
        footer.totalCollections === colLines;

      setVerifyResult({
        fileName: file.name,
        ok,
        database: typeof footer?.database === "string" ? footer.database : undefined,
        scope: typeof footer?.scope === "string" ? footer.scope : undefined,
        totalCollections: colLines,
        totalDocuments: docLines,
        finishedAt: typeof footer?.finishedAt === "string" ? footer.finishedAt : undefined,
        message: ok
          ? `Verified intact: ${colLines} collections, ${docLines.toLocaleString()} documents.`
          : "Incomplete or corrupted archive (missing or mismatched footer).",
      });
    } catch (e) {
      setVerifyResult({
        fileName: file.name,
        ok: false,
        message: e instanceof Error ? e.message : "Could not read archive",
      });
    } finally {
      setVerifying(false);
    }
  }

  if (error && !data) return <AdminErrorState title={error} />;
  if (!data) return <AdminLoadingState />;

  const visibleCollections = data.collections
    .filter((c) => !filter.trim() || c.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Toaster position="top-right" />

      <AdminCard
        title={`Database: ${data.database}`}
        description="Exports use canonical MongoDB Extended JSON (.ejson.ndjson.gz) so ObjectIds, Dates, Decimals, Binaries, and indexes are preserved 100% for safekeeping and Prisma/PostgreSQL migration."
        actions={
          <AdminButton size="sm" disabled={loading} onClick={load}>
            <RefreshCw size={14} style={{ marginRight: 6 }} />
            Refresh counts
          </AdminButton>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <AdminStatusBadge
            status="collections"
            label={`${data.totalCollections} collections`}
            tone="info"
          />
          <AdminStatusBadge
            status="documents"
            label={`${data.totalDocuments.toLocaleString()} total documents`}
            tone="success"
          />
          <AdminStatusBadge
            status="migration"
            label={`${data.migrationDocuments.toLocaleString()} relational/app docs (excl. GridFS chunks)`}
            tone="muted"
          />
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
          <AdminButton
            variant="primary"
            disabled={!!downloading}
            onClick={() =>
              triggerExport("/api/admin/backups/export?scope=migration", "migration")
            }
          >
            <Download size={15} style={{ marginRight: 6 }} />
            {downloading === "migration"
              ? "Downloading migration snapshot..."
              : "Download Migration Snapshot (App Data, fast)"}
          </AdminButton>

          <AdminButton
            variant="secondary"
            disabled={!!downloading}
            onClick={() => triggerExport("/api/admin/backups/export?scope=all", "all")}
          >
            <Download size={15} style={{ marginRight: 6 }} />
            {downloading === "all"
              ? "Streaming full backup..."
              : "Download Full Backup (incl. GridFS uploads.chunks)"}
          </AdminButton>

          <input
            ref={fileInputRef}
            type="file"
            accept=".gz,.ndjson"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) verifyLocalArchive(f);
              e.currentTarget.value = "";
            }}
          />
          <AdminButton
            variant="secondary"
            disabled={verifying}
            onClick={() => fileInputRef.current?.click()}
          >
            <FileCheck2 size={15} style={{ marginRight: 6 }} />
            {verifying ? "Verifying locally..." : "Verify downloaded file"}
          </AdminButton>
        </div>

        {verifyResult ? (
          <div
            style={{
              marginTop: 14,
              padding: "10px 14px",
              borderRadius: 10,
              fontSize: 13,
              background: verifyResult.ok ? "rgba(0, 194, 168, 0.1)" : "rgba(220, 38, 38, 0.08)",
              border: `1px solid ${verifyResult.ok ? "rgba(0, 194, 168, 0.35)" : "rgba(220, 38, 38, 0.3)"}`,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            {verifyResult.ok ? <CheckCircle2 size={16} color="#00C2A8" /> : null}
            <div>
              <strong>{verifyResult.fileName}:</strong> {verifyResult.message}
            </div>
          </div>
        ) : null}
      </AdminCard>

      <AdminCard
        title="Collections"
        description="Sorted by document count. Export individual collections anytime."
        actions={
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter collections..."
            style={{
              padding: "6px 10px",
              fontSize: 13,
              borderRadius: 8,
              border: "1px solid rgba(11, 30, 61, 0.18)",
              minWidth: 200,
            }}
          />
        }
      >
        {visibleCollections.length === 0 ? (
          <AdminEmptyState title="No matching collections" />
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
              <thead>
                <tr
                  style={{
                    textAlign: "left",
                    borderBottom: "1px solid rgba(11, 30, 61, 0.1)",
                  }}
                >
                  <th style={{ padding: "8px 6px" }}>Collection</th>
                  <th style={{ padding: "8px 6px" }}>Documents</th>
                  <th style={{ padding: "8px 6px" }}>Indexes</th>
                  <th style={{ padding: "8px 6px", textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleCollections.map((c) => (
                  <tr
                    key={c.name}
                    style={{ borderBottom: "1px solid rgba(11, 30, 61, 0.06)" }}
                  >
                    <td style={{ padding: "8px 6px", fontWeight: 600 }}>
                      {c.name}{" "}
                      {c.isGridFsChunks ? (
                        <AdminStatusBadge status="binary" label="GridFS binary" tone="warning" />
                      ) : null}
                    </td>
                    <td style={{ padding: "8px 6px" }}>{c.count.toLocaleString()}</td>
                    <td style={{ padding: "8px 6px" }}>{c.indexCount}</td>
                    <td style={{ padding: "8px 6px", textAlign: "right" }}>
                      <AdminButton
                        size="sm"
                        disabled={!!downloading}
                        onClick={() =>
                          triggerExport(
                            `/api/admin/backups/export?scope=collection&collection=${encodeURIComponent(c.name)}`,
                            c.name,
                          )
                        }
                      >
                        <Download size={13} style={{ marginRight: 5 }} />
                        {downloading === c.name ? "Exporting..." : "Export"}
                      </AdminButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>
    </div>
  );
}
