import "server-only";
import type {
  DiscountType,
  PromoCode,
  PromoCodeUsage,
  ReferralUsage,
} from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";

type DbClient = TxClient | typeof prisma;

export interface ClaimedPromoSlot {
  id: string;
  code: string;
  discount_type: DiscountType;
  discount_value: number;
  expires_at: Date | null;
}

/**
 * Single-statement atomic promo slot claim in PostgreSQL.
 * Increments `used_count` only when active, non-expired, and under `max_uses`.
 */
export async function claimPromoCodeSlot(
  db: DbClient,
  normalizedCode: string,
): Promise<ClaimedPromoSlot | null> {
  const rows = await db.$queryRaw<ClaimedPromoSlot[]>`
    UPDATE public.promo_codes
    SET used_count = used_count + 1,
        updated_at = NOW()
    WHERE code = ${normalizedCode}
      AND is_active = true
      AND (expires_at IS NULL OR expires_at > NOW())
      AND (max_uses IS NULL OR used_count < max_uses)
    RETURNING id, code, discount_type, discount_value, expires_at
  `;
  return rows[0] ?? null;
}

export async function decrementPromoCodeSlot(
  db: DbClient,
  promoCodeId: string,
): Promise<void> {
  await db.$executeRaw`
    UPDATE public.promo_codes
    SET used_count = used_count - 1,
        updated_at = NOW()
    WHERE id = ${promoCodeId}
      AND used_count > 0
  `;
}

export function mapPromoCodeToDto(row: PromoCode) {
  return {
    _id: row.id,
    id: row.id,
    code: row.code,
    discountType: row.discountType,
    discountValue: row.discountValue,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    expiresAt: row.expiresAt,
    isActive: row.isActive,
    createdBy: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapPromoCodeUsageToDto(
  row: PromoCodeUsage,
  populated?: {
    user?: { id: string; name: string; phone: string } | null;
    trip?: {
      id: string;
      tripNumber: number | null;
      date: string;
      pickupAddress: string;
      pickupLat: number;
      pickupLng: number;
      dropoffAddress: string;
      dropoffLat: number;
      dropoffLng: number;
    } | null;
  },
) {
  return {
    _id: row.id,
    id: row.id,
    promoCode: row.promoCodeId,
    user: populated?.user
      ? {
          _id: populated.user.id,
          id: populated.user.id,
          name: populated.user.name,
          phone: populated.user.phone,
        }
      : row.userId,
    trip: populated?.trip
      ? {
          _id: populated.trip.id,
          id: populated.trip.id,
          tripNumber: populated.trip.tripNumber,
          date: populated.trip.date,
          pickup: {
            address: populated.trip.pickupAddress,
            lat: populated.trip.pickupLat,
            lng: populated.trip.pickupLng,
          },
          dropoff: {
            address: populated.trip.dropoffAddress,
            lat: populated.trip.dropoffLat,
            lng: populated.trip.dropoffLng,
          },
        }
      : row.tripId,
    discountType: row.discountType,
    discountValue: row.discountValue,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapReferralUsageToDto(
  row: ReferralUsage,
  populated?: {
    referrer?: {
      id: string;
      name: string;
      phone: string;
      email: string | null;
      role: string;
    } | null;
    referredUser?: {
      id: string;
      name: string;
      phone: string;
      email: string | null;
      role: string;
    } | null;
  },
) {
  return {
    _id: row.id,
    id: row.id,
    status: row.status,
    referrerBonusAmount: fromMinor(row.referrerBonusMinor),
    refereeBonusAmount: fromMinor(row.refereeBonusMinor),
    referrer: populated?.referrer
      ? {
          _id: populated.referrer.id,
          id: populated.referrer.id,
          name: populated.referrer.name,
          phone: populated.referrer.phone,
          email: populated.referrer.email,
          role: populated.referrer.role,
        }
      : row.referrerId,
    referredUser: populated?.referredUser
      ? {
          _id: populated.referredUser.id,
          id: populated.referredUser.id,
          name: populated.referredUser.name,
          phone: populated.referredUser.phone,
          email: populated.referredUser.email,
          role: populated.referredUser.role,
        }
      : row.referredUserId,
    creditedAt: row.creditedAt,
    firstTripId: row.firstTripId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
