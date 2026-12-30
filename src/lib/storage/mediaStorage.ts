import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";

const DEFAULT_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "uploads";

function supabaseStorageConfig() {
  const url = (
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  )?.replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

function localFallbackDir() {
  return path.join(process.cwd(), ".local-uploads");
}

/**
 * Stores an uploaded or migrated binary object in Supabase Storage (or `.local-uploads`
 * during offline local testing before Supabase Storage keys are configured) and records
 * metadata + SHA-256 in `public.media_files`. Preserves `/api/upload/<filename>` URLs.
 */
export async function putMediaObject(params: {
  id?: string;
  filename: string;
  buffer: Buffer;
  contentType: string;
  originalName?: string | null;
  uploadedById?: string | null;
  createdAt?: Date;
}) {
  const checksumSha256 = createHash("sha256").update(params.buffer).digest("hex");
  const storagePath = params.filename;
  const supa = supabaseStorageConfig();

  if (supa) {
    const res = await fetch(
      `${supa.url}/storage/v1/object/${encodeURIComponent(DEFAULT_BUCKET)}/${encodeURIComponent(storagePath)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${supa.serviceKey}`,
          apikey: supa.serviceKey,
          "Content-Type": params.contentType,
          "x-upsert": "true",
        },
        body: new Uint8Array(params.buffer),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Supabase Storage upload failed (${res.status}): ${detail.slice(0, 200)}`);
    }
  } else {
    const dir = localFallbackDir();
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, path.basename(storagePath)), params.buffer);
  }

  return prisma.mediaFile.upsert({
    where: { filename: params.filename },
    create: {
      ...(params.id ? { id: params.id } : {}),
      filename: params.filename,
      originalName: params.originalName ?? null,
      contentType: params.contentType,
      sizeBytes: params.buffer.byteLength,
      checksumSha256,
      bucket: DEFAULT_BUCKET,
      storagePath,
      uploadedById: params.uploadedById ?? null,
      ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    },
    update: {
      contentType: params.contentType,
      sizeBytes: params.buffer.byteLength,
      checksumSha256,
      storagePath,
    },
  });
}

/**
 * Reads an uploaded media file from Supabase Storage (or `.local-uploads` fallback)
 * to serve `/api/upload/[filename]` with zero breaking changes to existing image URLs.
 */
export async function getMediaObject(filename: string): Promise<{
  buffer: Buffer;
  contentType: string;
} | null> {
  const safeName = path.basename(filename);
  const meta = await prisma.mediaFile.findUnique({ where: { filename: safeName } });
  if (!meta) return null;

  const supa = supabaseStorageConfig();
  if (supa) {
    const res = await fetch(
      `${supa.url}/storage/v1/object/${encodeURIComponent(meta.bucket)}/${encodeURIComponent(meta.storagePath)}`,
      {
        headers: {
          Authorization: `Bearer ${supa.serviceKey}`,
          apikey: supa.serviceKey,
        },
      },
    );
    if (!res.ok) return null;
    return {
      buffer: Buffer.from(await res.arrayBuffer()),
      contentType: meta.contentType,
    };
  }

  try {
    const buf = await fs.readFile(path.join(localFallbackDir(), safeName));
    return { buffer: buf, contentType: meta.contentType };
  } catch {
    return null;
  }
}
