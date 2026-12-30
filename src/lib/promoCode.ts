import "server-only";
import { randomBytes } from "crypto";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import {
  claimPromoCodeSlot,
  decrementPromoCodeSlot,
} from "@/lib/repositories/growth.repo";
import { isPromoCodeExpired } from "@/lib/promoCodeShared";
import { releasePromoUsageForTripWith } from "@/lib/promoUsageRelease";
import { releasePromoForRequestWith } from "@/lib/requestPromoRelease";

const PROMO_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CODE_ATTEMPTS = 10;

export type PromoDiscountType = "percentage" | "fixed";

// Fixed-amount discounts can never bring the trip price below this floor.
const MIN_PRICE_FLOOR_EGP = 0;

export interface PromoCodePreviewResult {
  valid: boolean;
  discountType?: PromoDiscountType;
  discountValue?: number;
  message: string;
  normalizedCode?: string;
}

export interface PromoCodeApplyResult {
  success: boolean;
  message: string;
  discountType?: PromoDiscountType;
  discountValue?: number;
  promoCodeId?: string;
  usageId?: string;
  normalizedCode?: string;
}

function resolveTxClient(candidate: unknown): TxClient | null {
  if (
    candidate &&
    typeof candidate === "object" &&
    "$queryRaw" in candidate &&
    "promoCode" in candidate
  ) {
    return candidate as TxClient;
  }
  return null;
}

export function normalizePromoCode(code: string): string {
  return code.trim().toUpperCase();
}

export function computePromoDiscountedPrice(
  basePriceEgp: number,
  discountType: PromoDiscountType,
  discountValue: number,
): number {
  if (discountType === "fixed") {
    return Math.max(basePriceEgp - discountValue, MIN_PRICE_FLOOR_EGP);
  }
  return Math.max(
    basePriceEgp * (1 - discountValue / 100),
    MIN_PRICE_FLOOR_EGP,
  );
}

export async function generatePromoCode(): Promise<string> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const bytes = randomBytes(6);
    const suffix = Array.from(
      bytes,
      (byte) => PROMO_ALPHABET[byte % PROMO_ALPHABET.length],
    ).join("");
    const code = `PROMO-${suffix}`;
    const exists = await prisma.promoCode.findUnique({
      where: { code },
      select: { id: true },
    });
    if (!exists) return code;
  }

  throw new Error("Unable to generate a unique promo code");
}

export async function validateAndPreviewPromoCode(
  code: string,
): Promise<PromoCodePreviewResult> {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { valid: false, message: "Promo code is required." };
  }

  const promo = await prisma.promoCode.findUnique({
    where: { code: normalizedCode },
    select: {
      discountType: true,
      discountValue: true,
      maxUses: true,
      usedCount: true,
      isActive: true,
      expiresAt: true,
    },
  });
  if (!promo) {
    return { valid: false, message: "Promo code not found." };
  }
  if (!promo.isActive) {
    return { valid: false, message: "Promo code is inactive." };
  }
  if (isPromoCodeExpired(promo.expiresAt)) {
    return { valid: false, message: "This code has expired." };
  }
  if (typeof promo.maxUses === "number" && promo.usedCount >= promo.maxUses) {
    return { valid: false, message: "Promo code is exhausted." };
  }

  return {
    valid: true,
    discountType: promo.discountType,
    discountValue: promo.discountValue,
    message: "Promo code is valid.",
    normalizedCode,
  };
}

export async function applyPromoCodeToTrip(
  code: string,
  userId: string,
  tripId: string,
  txOrSession?: unknown,
): Promise<PromoCodeApplyResult> {
  if (!isValidEntityId(userId) || !isValidEntityId(tripId)) {
    return { success: false, message: "Invalid user or trip." };
  }

  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { success: false, message: "Promo code is required." };
  }

  const externalTx = resolveTxClient(txOrSession);

  const run = async (db: TxClient): Promise<PromoCodeApplyResult> => {
    const promo = await claimPromoCodeSlot(db, normalizedCode);
    if (!promo) {
      return {
        success: false,
        message: "Promo code is invalid, inactive, expired, or exhausted.",
        normalizedCode,
      };
    }

    if (isPromoCodeExpired(promo.expires_at)) {
      await decrementPromoCodeSlot(db, promo.id);
      return {
        success: false,
        message: "This code has expired.",
        normalizedCode,
      };
    }

    const usage = await db.promoCodeUsage.create({
      data: {
        id: newEntityId(),
        promoCodeId: promo.id,
        userId,
        tripId,
        discountType: promo.discount_type,
        discountValue: promo.discount_value,
      },
    });

    return {
      success: true,
      message: "Promo code applied.",
      discountType: promo.discount_type,
      discountValue: promo.discount_value,
      promoCodeId: promo.id,
      usageId: usage.id,
      normalizedCode: promo.code,
    };
  };

  return externalTx ? run(externalTx) : withTx(run);
}

export async function rollbackPromoCodeUsage(
  usageId: string,
  promoCodeId: string,
): Promise<void> {
  if (!isValidEntityId(usageId) || !isValidEntityId(promoCodeId)) {
    return;
  }

  await withTx(async (tx) => {
    const deleted = await tx.promoCodeUsage.deleteMany({
      where: { id: usageId },
    });
    if (deleted.count > 0) {
      await decrementPromoCodeSlot(tx, promoCodeId);
    }
  });
}

async function releasePromoCodeUsageInTx(
  tripId: string,
  tx: TxClient,
): Promise<number> {
  return releasePromoUsageForTripWith(
    {
      async findUsageForTrip(id) {
        const usages = await tx.promoCodeUsage.findMany({
          where: { tripId: id },
          select: { id: true, promoCodeId: true },
        });
        return usages.map((u) => ({
          id: u.id,
          promoCodeId: u.promoCodeId,
        }));
      },
      async deleteUsage(id) {
        const res = await tx.promoCodeUsage.deleteMany({
          where: { id, tripId },
        });
        return res.count === 1;
      },
      async decrementUsedCount(promoCodeId) {
        await decrementPromoCodeSlot(tx, promoCodeId);
      },
    },
    tripId,
  );
}

export async function releasePromoCodeUsageForTrip(
  tripId: string | { toString(): string },
  txOrSession?: unknown,
): Promise<number> {
  const id = String(tripId);
  if (!isValidEntityId(id)) return 0;

  const externalTx = resolveTxClient(txOrSession);
  if (externalTx) {
    return releasePromoCodeUsageInTx(id, externalTx);
  }
  return withTx((tx) => releasePromoCodeUsageInTx(id, tx));
}

export async function releasePromoForRequest(
  requestId: string | { toString(): string },
  options: { tx?: TxClient; session?: unknown } = {},
): Promise<number> {
  const id = String(requestId);
  if (!isValidEntityId(id)) return 0;

  const externalTx = options.tx ?? resolveTxClient(options.session);
  const release = (tx: TxClient) =>
    releasePromoForRequestWith(
      {
        async getRequest(reqId) {
          return tx.request.findUnique({
            where: { id: reqId },
            select: { status: true, paymentStatus: true },
          });
        },
        async findTripsForRequest(reqId) {
          return tx.trip.findMany({
            where: { requestId: reqId },
            select: { id: true, status: true, paymentStatus: true },
          });
        },
        releaseTrip: (tid) => releasePromoCodeUsageInTx(tid, tx),
      },
      id,
    );

  return externalTx ? release(externalTx) : withTx(release);
}
