import { timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";

/** Strip anything that looks like a connection string, credential or key block. */
export function redact(text: string | null | undefined, max = 4000): string {
  if (!text) return "";
  return text
    .replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, "mongodb://[REDACTED]")
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[REDACTED KEY]")
    .replace(/(passphrase|password|token|secret)\s*[=:]\s*\S+/gi, "$1=[REDACTED]")
    .slice(-max);
}

/** Bearer-token check for the local backup runner. Returns a response on failure. */
export function requireRunner(req: NextRequest): NextResponse | null {
  const expected = process.env.BACKUP_RUNNER_TOKEN;
  if (!expected || expected.length < 32) {
    return NextResponse.json({ error: "Runner not configured" }, { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
