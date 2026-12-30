/**
 * Exact integer minor-unit conversions (100 minor units = 1.00 EGP / SAR / AED).
 * Eliminates floating-point drift in Postgres while keeping existing API JSON payloads unchanged.
 */

const MINOR_FACTOR = 100;
const MAX_MAJOR_AMOUNT = 1_000_000_000;

export function toMinor(majorAmount: number): bigint {
  if (!Number.isFinite(majorAmount) || Math.abs(majorAmount) > MAX_MAJOR_AMOUNT) {
    throw new RangeError(`Invalid monetary amount: ${majorAmount}`);
  }
  return BigInt(Math.round(majorAmount * MINOR_FACTOR));
}

export function toOptionalMinor(majorAmount: number | null | undefined): bigint | null {
  if (majorAmount === null || majorAmount === undefined) return null;
  return toMinor(majorAmount);
}

export function fromMinor(minorAmount: bigint | number): number {
  const n = typeof minorAmount === "bigint" ? Number(minorAmount) : minorAmount;
  return n / MINOR_FACTOR;
}

export function fromOptionalMinor(
  minorAmount: bigint | number | null | undefined,
): number | null {
  if (minorAmount === null || minorAmount === undefined) return null;
  return fromMinor(minorAmount);
}
