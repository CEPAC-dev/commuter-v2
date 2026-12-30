/**
 * Uploads files referenced by `public.media_files` from `.local-uploads/` into the
 * Supabase Storage `uploads` bucket for a target environment ("test" or "prod").
 *
 * Usage:
 *   node scripts/pg-migration/upload-local-media.mjs test
 *   node scripts/pg-migration/upload-local-media.mjs prod
 *
 * Never prints secrets or connection strings.
 */

import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const target = (process.argv[2] || "").toLowerCase();
if (target !== "test" && target !== "prod") {
  console.error("Usage: node scripts/pg-migration/upload-local-media.mjs <test|prod>");
  process.exit(1);
}

const envLines = fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/);
const getEnv = (key) => {
  for (let i = envLines.length - 1; i >= 0; i--) {
    const line = envLines[i];
    if (line.startsWith(`${key}=`)) {
      return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  return "";
};

const isProd = target === "prod";
const supaUrl = (
  isProd
    ? getEnv("PROD_SUPABASE_URL")
    : getEnv("TEST_SUPABASE_URL") || getEnv("NEXT_PUBLIC_SUPABASE_URL") || getEnv("SUPABASE_URL")
).replace(/\/$/, "");
const serviceKey = isProd
  ? getEnv("PROD_SUPABASE_SERVICE_ROLE_KEY")
  : getEnv("TEST_SUPABASE_SERVICE_ROLE_KEY") || getEnv("SUPABASE_SERVICE_ROLE_KEY");
const rawDbUrl = isProd
  ? getEnv("PROD_SUPABASE_DIRECT_URL")
  : getEnv("TEST_SUPABASE_DIRECT_URL");
const bucket = getEnv("SUPABASE_STORAGE_BUCKET") || "uploads";

if (!supaUrl || !serviceKey || !rawDbUrl) {
  console.error(`Missing env vars for ${target}: url=${Boolean(supaUrl)}, key=${Boolean(serviceKey)}, db=${Boolean(rawDbUrl)}`);
  process.exit(1);
}

const dbUrl = new URL(rawDbUrl);
if (dbUrl.hostname.includes("pooler.supabase.com")) {
  dbUrl.port = "5432";
  dbUrl.searchParams.delete("pgbouncer");
}

const prisma = new PrismaClient({
  datasources: { db: { url: dbUrl.toString() } },
});

const localDir = path.join(process.cwd(), ".local-uploads");

async function main() {
  const rows = await prisma.mediaFile.findMany({
    select: { filename: true, storagePath: true, contentType: true },
  });
  console.log(`[${target}] Found ${rows.length} media_files rows in DB (bucket=${bucket})`);

  let uploaded = 0;
  let missing = 0;
  let failed = 0;

  // Upload in small concurrent batches of 6
  const BATCH = 6;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (row) => {
        const key = row.storagePath || row.filename;
        const localPath = path.join(localDir, path.basename(key));
        if (!fs.existsSync(localPath)) {
          missing++;
          console.warn(`[${target}] MISSING local file: ${path.basename(key)}`);
          return;
        }
        const buf = fs.readFileSync(localPath);
        const url = `${supaUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey,
            "Content-Type": row.contentType || "application/octet-stream",
            "x-upsert": "true",
          },
          body: new Uint8Array(buf),
        });
        if (!res.ok) {
          failed++;
          const detail = await res.text().catch(() => "");
          console.error(`[${target}] FAILED ${key}: HTTP ${res.status} ${detail.slice(0, 160)}`);
          return;
        }
        uploaded++;
      }),
    );
  }

  console.log(`[${target}] Done: uploaded=${uploaded}, missing=${missing}, failed=${failed}`);
  if (failed > 0 || missing > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
