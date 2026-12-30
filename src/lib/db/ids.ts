import { randomBytes } from "node:crypto";
import { prisma, type TxClient } from "./prisma";

const LEGACY_OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const UUID_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

/**
 * Generates a time-ordered 24-char hex ID (4-byte epoch seconds + 8 random bytes).
 * B-tree friendly AND 100% compatible with legacy 24-hex ObjectId validators across UI/tests.
 */
export function newEntityId(): string {
  const ts = Math.floor(Date.now() / 1000)
    .toString(16)
    .padStart(8, "0");
  return ts + randomBytes(8).toString("hex");
}

/**
 * Accepts both preserved 24-hex legacy MongoDB ObjectIds and newly generated PostgreSQL UUIDs.
 * Drop-in replacement for `Types.ObjectId.isValid(id)`.
 */
export function isValidEntityId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return LEGACY_OBJECT_ID_RE.test(value) || UUID_RE.test(value);
}

export function assertEntityId(value: unknown, field = "id"): string {
  if (!isValidEntityId(value)) {
    throw new TypeError(`Invalid ${field}`);
  }
  return value;
}

export type PublicSequenceName =
  | "user"
  | "trip"
  | "ride"
  | "station_suggestion";

const SEQUENCE_SQL_MAP: Record<PublicSequenceName, string> = {
  user: "public.user_number_seq",
  trip: "public.trip_number_seq",
  ride: "public.ride_number_seq",
  station_suggestion: "public.station_suggestion_number_seq",
};

/**
 * Atomically allocates the next monotonic public number using native PostgreSQL sequences.
 * Drop-in replacement for `Counter` `nextSequence()`.
 */
export async function nextPublicNumber(
  kind: PublicSequenceName,
  client: TxClient | typeof prisma = prisma,
): Promise<number> {
  const seqName = SEQUENCE_SQL_MAP[kind];
  const rows = await client.$queryRaw<Array<{ val: bigint }>>`
    SELECT nextval(${seqName}::regclass) AS val
  `;
  const val = rows[0]?.val;
  if (val === undefined) {
    throw new Error(`Failed to allocate sequence ${seqName}`);
  }
  return Number(val);
}
