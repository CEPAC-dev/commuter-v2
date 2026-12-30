/**
 * Safely switches active DATABASE_URL / DIRECT_URL in `.env.local` between:
 *   - local         : Docker PostGIS container (127.0.0.1:5433/commuter_pg)
 *   - supabase-test : Supabase testing project (stored in TEST_SUPABASE_DIRECT_URL)
 *   - supabase-prod : Supabase production project (stored in PROD_SUPABASE_DIRECT_URL)
 *
 * Usage:
 *   node scripts/pg-migration/use-db.mjs which
 *   node scripts/pg-migration/use-db.mjs local
 *   node scripts/pg-migration/use-db.mjs test
 *   node scripts/pg-migration/use-db.mjs prod
 *
 * Never prints passwords or full connection strings.
 */

import fs from "node:fs";
import path from "node:path";

const ENV_FILE = path.join(process.cwd(), ".env.local");

function parseEnvLines(content) {
  return content.split(/\r?\n/);
}

function getEnvValue(lines, key) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.startsWith(`${key}=`)) {
      return line
        .slice(key.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

function setEnvValue(lines, key, value) {
  const next = lines.filter((l) => !l.startsWith(`${key}=`));
  while (next.length > 0 && next[next.length - 1] === "") next.pop();
  next.push(`${key}=${value}`);
  return next;
}

function redactUrl(raw) {
  if (!raw) return "MISSING";
  try {
    const u = new URL(raw);
    return `${u.hostname}:${u.port || "default"}${u.pathname}`;
  } catch {
    return "INVALID_URL";
  }
}

function normalizeSupabasePooler(rawDirect, mode) {
  const u = new URL(rawDirect);
  if (u.hostname.includes("pooler.supabase.com")) {
    if (mode === "tx") {
      u.port = "6543";
      u.searchParams.set("pgbouncer", "true");
    } else {
      u.port = "5432";
      u.searchParams.delete("pgbouncer");
    }
  }
  return u.toString();
}

const target = (process.argv[2] || "which").toLowerCase();
if (!fs.existsSync(ENV_FILE)) {
  console.error(".env.local not found");
  process.exit(1);
}

let lines = parseEnvLines(fs.readFileSync(ENV_FILE, "utf8"));

if (target === "which") {
  console.log("DB_TARGET:", getEnvValue(lines, "DB_TARGET") || "(unset)");
  console.log("DATABASE_URL:", redactUrl(getEnvValue(lines, "DATABASE_URL")));
  console.log("DIRECT_URL:", redactUrl(getEnvValue(lines, "DIRECT_URL")));
  console.log(
    "TEST_SUPABASE_DIRECT_URL:",
    redactUrl(getEnvValue(lines, "TEST_SUPABASE_DIRECT_URL")),
  );
  console.log(
    "PROD_SUPABASE_DIRECT_URL:",
    redactUrl(getEnvValue(lines, "PROD_SUPABASE_DIRECT_URL")),
  );
  process.exit(0);
}

// Auto-preserve current Supabase DIRECT_URL into TEST_SUPABASE_DIRECT_URL on first switch
const currentDirect = getEnvValue(lines, "DIRECT_URL");
if (
  !getEnvValue(lines, "TEST_SUPABASE_DIRECT_URL") &&
  currentDirect.includes("supabase.com")
) {
  lines = setEnvValue(lines, "TEST_SUPABASE_DIRECT_URL", currentDirect);
}

let nextDb = "";
let nextDirect = "";
let label = "";

if (target === "local") {
  nextDb = getEnvValue(lines, "LOCAL_DATABASE_URL");
  nextDirect = getEnvValue(lines, "LOCAL_DIRECT_URL");
  label = "local";
} else if (target === "test" || target === "supabase-test") {
  const testDirect = getEnvValue(lines, "TEST_SUPABASE_DIRECT_URL");
  if (!testDirect) {
    console.error("TEST_SUPABASE_DIRECT_URL is not set in .env.local");
    process.exit(1);
  }
  nextDb =
    getEnvValue(lines, "TEST_SUPABASE_DATABASE_URL") ||
    normalizeSupabasePooler(testDirect, "tx");
  nextDirect = normalizeSupabasePooler(testDirect, "session");
  label = "supabase-test";
} else if (target === "prod" || target === "supabase-prod") {
  const prodDirect = getEnvValue(lines, "PROD_SUPABASE_DIRECT_URL");
  if (!prodDirect) {
    console.error("PROD_SUPABASE_DIRECT_URL is not set in .env.local");
    process.exit(1);
  }
  nextDb =
    getEnvValue(lines, "PROD_SUPABASE_DATABASE_URL") ||
    normalizeSupabasePooler(prodDirect, "tx");
  nextDirect = normalizeSupabasePooler(prodDirect, "session");
  label = "supabase-prod";
} else {
  console.error(`Unknown target "${target}". Use: which | local | test | prod`);
  process.exit(1);
}

lines = setEnvValue(lines, "DB_TARGET", label);
lines = setEnvValue(lines, "DATABASE_URL", nextDb);
lines = setEnvValue(lines, "DIRECT_URL", nextDirect);

fs.writeFileSync(ENV_FILE, lines.join("\n") + "\n", "utf8");
console.log(`Switched to DB_TARGET=${label}`);
console.log("DATABASE_URL:", redactUrl(nextDb));
console.log("DIRECT_URL:", redactUrl(nextDirect));
