import type { Prisma } from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mergeJsonRecord } from "@/lib/repositories/ledger.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import { releasePromoCodeUsageForTrip } from "@/lib/promoCode";
import { privateRideOfferExpiresAt } from "@/lib/privateRideOffer";

type ExpiringOfferTrip = {
  id: string;
  userId: string;
  requestId: string | null;
  date: string;
  privateRideOffer: Prisma.JsonValue | null;
};

const PRIVATE_RIDE_OFFER_EXPIRED_REASON =
  "The private-ride offer expired because the passenger did not respond by the deadline.";

function resolveTxClient(candidate: unknown): TxClient | null {
  if (
    candidate &&
    typeof candidate === "object" &&
    "$queryRaw" in candidate &&
    "trip" in candidate
  ) {
    return candidate as TxClient;
  }
  return null;
}

function parseOfferDeadline(
  offerJson: Prisma.JsonValue | null,
): { hasOffer: boolean; expiresAt: Date | null } {
  if (!offerJson || typeof offerJson !== "object" || Array.isArray(offerJson)) {
    return { hasOffer: false, expiresAt: null };
  }
  const offer = offerJson as Record<string, unknown>;
  if (typeof offer.expiresAt === "string") {
    return { hasOffer: true, expiresAt: new Date(offer.expiresAt) };
  }
  if (typeof offer.offeredAt === "string") {
    return {
      hasOffer: true,
      expiresAt: privateRideOfferExpiresAt(offer.offeredAt),
    };
  }
  return { hasOffer: true, expiresAt: new Date(Number.NaN) };
}

export async function expirePrivateRideOffer(
  tripId: string | { toString(): string },
  now = new Date(),
  userId?: string | { toString(): string },
  options: { tx?: TxClient; session?: unknown } = {},
): Promise<boolean> {
  const tid = String(tripId);
  const uid = userId === undefined ? undefined : String(userId);
  if (!isValidEntityId(tid) || (uid !== undefined && !isValidEntityId(uid))) {
    return false;
  }

  const externalTx = options.tx ?? resolveTxClient(options.session);

  const runInTx = async (tx: TxClient): Promise<ExpiringOfferTrip | null> => {
    const expiredTrip = await tx.trip.findFirst({
      where: {
        id: tid,
        status: "private_ride_offered",
        ...(uid ? { userId: uid } : {}),
      },
      select: {
        id: true,
        userId: true,
        requestId: true,
        date: true,
        privateRideOffer: true,
      },
    });
    if (!expiredTrip) return null;

    const { hasOffer, expiresAt } = parseOfferDeadline(
      expiredTrip.privateRideOffer,
    );
    if (!hasOffer || !expiresAt) return null;
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new Error(
        `Invalid private-ride offer deadline for trip ${tid}.`,
      );
    }
    if (expiresAt > now) {
      return null;
    }

    const updatedTrip = await tx.trip.updateMany({
      where: {
        id: tid,
        status: "private_ride_offered",
        ...(uid ? { userId: uid } : {}),
      },
      data: {
        status: "cancelled",
        cancelledBy: "system",
        cancelReason: PRIVATE_RIDE_OFFER_EXPIRED_REASON,
        cancellation: {
          cancelledAt: now.toISOString(),
          tierLabel: "passenger_cancellation",
          refundPercent: 0,
          penaltyPercent: 0,
          refundAmount: 0,
          retainedAmount: 0,
          refundStatus: "none",
          reason: PRIVATE_RIDE_OFFER_EXPIRED_REASON,
        },
        privateRideOffer: mergeJsonRecord(expiredTrip.privateRideOffer, {
          expiresAt: expiresAt.toISOString(),
          decision: "expired",
          respondedAt: now.toISOString(),
        }),
      },
    });
    if (updatedTrip.count !== 1) {
      return null;
    }

    if (expiredTrip.requestId) {
      const siblings = await tx.trip.findMany({
        where: {
          requestId: expiredTrip.requestId,
          userId: expiredTrip.userId,
          id: { not: tid },
          status: { not: "cancelled" },
        },
        select: { id: true, date: true, priceMinor: true },
      });
      const nextAmountMinor = siblings.reduce(
        (sum, sibling) => sum + sibling.priceMinor,
        BigInt(0),
      );
      const updatedRequest = await tx.request.updateMany({
        where: {
          id: expiredTrip.requestId,
          userId: expiredTrip.userId,
          status: "waiting_list",
        },
        data: {
          amountMinor: nextAmountMinor,
          dates: siblings.length
            ? Array.from(new Set(siblings.map((sibling) => sibling.date)))
            : [expiredTrip.date],
          ...(siblings.length === 0 ? { status: "cancelled" } : {}),
        },
      });
      if (updatedRequest.count !== 1) {
        throw new Error(
          `Could not update request ${expiredTrip.requestId} after private-offer expiry.`,
        );
      }
    }

    await releasePromoCodeUsageForTrip(tid, tx);
    return expiredTrip;
  };

  let expiredTrip: ExpiringOfferTrip | null = null;
  try {
    expiredTrip = externalTx
      ? await runInTx(externalTx)
      : await withTx(runInTx);
  } catch (error) {
    console.error(
      `[Private ride offer expiry] Failed to expire trip ${tid}:`,
      error,
    );
    throw error;
  }

  if (!expiredTrip) return false;

  try {
    await createNotification({
      userId: expiredTrip.userId,
      type: "request_cancelled",
      title: "Private-ride offer expired",
      body: "Your trip was automatically cancelled because you did not respond by 7:00 PM Cairo time.",
      titleAr: "انتهى عرض الرحلة الخاصة",
      bodyAr: "تم إلغاء رحلتك تلقائيًا لعدم الرد قبل الساعة 7:00 مساءً بتوقيت القاهرة.",
      data: {
        bookingId: expiredTrip.requestId ?? expiredTrip.id,
        tripId: expiredTrip.id,
        linkUrl: `/my-trips/${expiredTrip.id}`,
        linkLabel: "View cancelled trip",
      },
    });
  } catch (error) {
    console.error(
      `[Private ride offer expiry] Cancellation notification failed for trip ${expiredTrip.id}:`,
      error,
    );
  }

  return true;
}

export async function expireDuePrivateRideOffers(
  now = new Date(),
): Promise<number> {
  const candidates = await prisma.trip.findMany({
    where: { status: "private_ride_offered" },
    select: { id: true, privateRideOffer: true },
  });

  let expiredCount = 0;
  for (const candidate of candidates) {
    const offer =
      candidate.privateRideOffer &&
      typeof candidate.privateRideOffer === "object" &&
      !Array.isArray(candidate.privateRideOffer)
        ? (candidate.privateRideOffer as Record<string, unknown>)
        : null;
    if (!offer) continue;

    const expiresAtStr =
      typeof offer.expiresAt === "string" ? offer.expiresAt : null;
    const offeredAtStr =
      typeof offer.offeredAt === "string" ? offer.offeredAt : null;
    const isCandidateDue = expiresAtStr
      ? new Date(expiresAtStr) <= now
      : offeredAtStr
        ? new Date(offeredAtStr) <= now
        : false;

    if (isCandidateDue && (await expirePrivateRideOffer(candidate.id, now))) {
      expiredCount += 1;
    }
  }
  return expiredCount;
}
