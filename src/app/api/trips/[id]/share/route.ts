import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { validateMutationRequest } from "@/lib/security/request";
import {
  canShare,
  detectedTripEndAt,
  isEnded,
} from "@/lib/liveShare/eligibility";
import {
  MAX_SHARE_CREATIONS_PER_TRIP_PER_WINDOW,
  SHARE_CREATION_WINDOW_MS,
  SHARE_END_GRACE_MS,
  SHARE_LINK_LIFETIME_MS,
  revokeShareLocation,
  type LocationInput,
} from "@/lib/liveShare/logic";
import {
  LIVE_SHARE_CONSENT_VERSION,
  validateLiveShareConsent,
} from "@/lib/liveShare/consent";
import { recoverDuplicateShare } from "@/lib/liveShare/duplicateShare";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { assertLiveShareSecret, createShareToken } from "@/lib/liveShare/token";
import { getLiveShareBaseUrl } from "@/lib/liveShare/url";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function shareUrl(shareId: unknown, baseUrl: string, secret: string) {
  const token = createShareToken(String(shareId), secret);
  return `${baseUrl}/live/${encodeURIComponent(token)}`;
}

function parseLastLocation(
  raw: Prisma.JsonValue | null | undefined,
): (LocationInput & { receivedAt: Date }) | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.lat !== "number" ||
    typeof obj.lng !== "number" ||
    (typeof obj.recordedAt !== "string" && !(obj.recordedAt instanceof Date)) ||
    (typeof obj.receivedAt !== "string" && !(obj.receivedAt instanceof Date))
  ) {
    return null;
  }
  const recordedAt = new Date(obj.recordedAt);
  const receivedAt = new Date(obj.receivedAt);
  if (
    !Number.isFinite(recordedAt.getTime()) ||
    !Number.isFinite(receivedAt.getTime())
  ) {
    return null;
  }
  return {
    lat: obj.lat,
    lng: obj.lng,
    accuracy: typeof obj.accuracy === "number" ? obj.accuracy : null,
    heading: typeof obj.heading === "number" ? obj.heading : null,
    speed: typeof obj.speed === "number" ? obj.speed : null,
    recordedAt,
    receivedAt,
  };
}

async function loadOwnedTrip(tripId: string, userId: string) {
  if (!isValidEntityId(tripId)) return null;
  return prisma.trip.findFirst({
    where: { id: tripId, userId },
    select: {
      id: true,
      userId: true,
      driverId: true,
      status: true,
      rideId: true,
      updatedAt: true,
    },
  });
}

async function loadRideStatus(rideId: string | null | undefined) {
  if (!rideId || !isValidEntityId(rideId)) return null;
  return prisma.ride.findUnique({
    where: { id: rideId },
    select: { status: true, driverId: true, updatedAt: true },
  });
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const invalidRequest = validateMutationRequest(request);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "passenger") return jsonError("Forbidden", 403);

  const { id } = await params;
  try {
    const secret = assertLiveShareSecret();
    const baseUrl = getLiveShareBaseUrl();
    const trip = await loadOwnedTrip(id, session.userId);
    if (!trip) return jsonError("Trip not found", 404);

    const now = new Date();
    await prisma.tripShare
      .deleteMany({ where: { deleteAt: { lt: now } } })
      .catch(() => {});

    const ride = await loadRideStatus(trip.rideId);
    await prisma.tripShare.updateMany({
      where: {
        tripId: trip.id,
        userId: session.userId,
        active: true,
        expiresAt: { lte: now },
      },
      data: { active: false },
    });

    const findActiveShare = () =>
      prisma.tripShare.findFirst({
        where: {
          tripId: trip.id,
          userId: session.userId,
          active: true,
          revokedAt: null,
          expiresAt: { gt: now },
          deleteAt: { gt: now },
        },
        orderBy: { createdAt: "desc" },
      });

    let existing = await findActiveShare();
    if (existing) {
      if (isEnded(trip, ride) && !existing.endedAt) {
        const endedAt = detectedTripEndAt(trip, ride, now);
        await prisma.tripShare.updateMany({
          where: { id: existing.id, endedAt: null },
          data: { endedAt, lastLocation: Prisma.DbNull },
        });
        existing = { ...existing, endedAt, lastLocation: null };
      }
      if (
        existing.endedAt &&
        now.getTime() - new Date(existing.endedAt).getTime() > SHARE_END_GRACE_MS
      ) {
        await prisma.tripShare.update({
          where: { id: existing.id },
          data: { active: false },
        });
        return jsonError("Trip sharing has ended.", 409);
      }
      return NextResponse.json({
        url: shareUrl(existing.id, baseUrl, secret),
        expiresAt: new Date(existing.expiresAt).toISOString(),
        state: isEnded(trip, ride) || existing.endedAt ? "ended" : "active",
      });
    }

    if (!canShare(trip, session.userId, ride)) {
      return jsonError("This trip is not eligible for live sharing.", 409);
    }

    let consentBody: unknown;
    try {
      consentBody = await request.json();
    } catch {
      return NextResponse.json(
        {
          error: "Consent is required to create a live-share link.",
          errorCode: "LIVE_SHARE_CONSENT_REQUIRED",
        },
        { status: 400 },
      );
    }
    const consent = validateLiveShareConsent(consentBody, now);
    if (!consent.valid) {
      return NextResponse.json(
        {
          error:
            consent.errorCode === "LIVE_SHARE_CONSENT_REQUIRED"
              ? "Consent is required to create a live-share link."
              : "The live-share consent version is no longer current.",
          errorCode: consent.errorCode,
          currentConsentVersion: LIVE_SHARE_CONSENT_VERSION,
        },
        { status: 400 },
      );
    }

    const expiresAt = new Date(now.getTime() + SHARE_LINK_LIFETIME_MS);
    try {
      const outcome = await withTx(async (tx) => {
        const lockKey = `trip_share:${trip.id}:${session.userId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

        const concurrent = await tx.tripShare.findFirst({
          where: {
            tripId: trip.id,
            userId: session.userId,
            active: true,
            revokedAt: null,
            expiresAt: { gt: now },
            deleteAt: { gt: now },
          },
          orderBy: { createdAt: "desc" },
        });
        if (concurrent) {
          return { kind: "concurrent" as const, share: concurrent };
        }

        const windowStart = new Date(now.getTime() - SHARE_CREATION_WINDOW_MS);
        const recentCreations = await tx.tripShare.count({
          where: {
            tripId: trip.id,
            userId: session.userId,
            createdAt: { gte: windowStart },
          },
        });
        if (recentCreations >= MAX_SHARE_CREATIONS_PER_TRIP_PER_WINDOW) {
          return { kind: "rate_limited" as const };
        }

        const created = await tx.tripShare.create({
          data: {
            id: newEntityId(),
            tripId: trip.id,
            rideId: trip.rideId ?? null,
            userId: session.userId,
            active: true,
            consentAt: consent.consentAt,
            consentVersion: consent.consentVersion,
            expiresAt,
            deleteAt: new Date(expiresAt.getTime() + SHARE_LINK_LIFETIME_MS),
          },
        });
        return { kind: "created" as const, share: created };
      });

      if (outcome.kind === "rate_limited") {
        return jsonError("Too many live-share links created for this trip.", 429);
      }
      if (outcome.kind === "concurrent") {
        return NextResponse.json({
          url: shareUrl(outcome.share.id, baseUrl, secret),
          expiresAt: new Date(outcome.share.expiresAt).toISOString(),
          state: "active",
        });
      }
      return NextResponse.json(
        {
          url: shareUrl(outcome.share.id, baseUrl, secret),
          expiresAt: expiresAt.toISOString(),
          state: "active",
        },
        { status: 201 },
      );
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        const concurrent = await findActiveShare();
        if (!concurrent) {
          return jsonError("A live-share link could not be created.", 409);
        }
        return NextResponse.json({
          url: shareUrl(concurrent.id, baseUrl, secret),
          expiresAt: new Date(concurrent.expiresAt).toISOString(),
          state: "active",
        });
      }
      const recovery = await recoverDuplicateShare(error, findActiveShare);
      if (recovery.kind === "conflict") {
        return jsonError("A live-share link could not be created.", 409);
      }
      const concurrent = recovery.share;
      return NextResponse.json({
        url: shareUrl(concurrent.id, baseUrl, secret),
        expiresAt: new Date(concurrent.expiresAt).toISOString(),
        state: "active",
      });
    }
  } catch (error) {
    logLiveShareFailure("[POST /api/trips/[id]/share]", error);
    return jsonError("Unable to create live sharing.", 500);
  }
}

export async function GET(_request: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "passenger") return jsonError("Forbidden", 403);

  const { id } = await params;
  try {
    const secret = assertLiveShareSecret();
    const baseUrl = getLiveShareBaseUrl();
    const trip = await loadOwnedTrip(id, session.userId);
    if (!trip) return jsonError("Trip not found", 404);

    const now = new Date();
    await prisma.tripShare
      .deleteMany({ where: { deleteAt: { lt: now } } })
      .catch(() => {});

    const ride = await loadRideStatus(trip.rideId);
    const share = await prisma.tripShare.findFirst({
      where: {
        tripId: trip.id,
        userId: session.userId,
        deleteAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!share) {
      return NextResponse.json(
        {
          state: "none",
          active: false,
          consentVersion: LIVE_SHARE_CONSENT_VERSION,
          url: null,
          expiresAt: null,
          viewCount: 0,
          lastViewedAt: null,
          lastLocationAt: null,
        },
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    const expiresAt = new Date(share.expiresAt);
    const active = share.active && !share.revokedAt;
    const usable = active && expiresAt.getTime() > now.getTime();
    const ended = Boolean(share.endedAt) || isEnded(trip, ride);
    if (ended && !share.endedAt && usable) {
      await prisma.tripShare.updateMany({
        where: { id: share.id, endedAt: null },
        data: { endedAt: now, lastLocation: Prisma.DbNull },
      });
    }
    if (active && expiresAt.getTime() <= now.getTime()) {
      await prisma.tripShare.update({
        where: { id: share.id },
        data: { active: false },
      });
    }

    const parsedLocation = parseLastLocation(share.lastLocation);
    const state = !usable
      ? share.revokedAt
        ? "revoked"
        : "expired"
      : ended
        ? "ended"
        : "active";
    return NextResponse.json(
      {
        state,
        active: usable && !ended,
        consentVersion: LIVE_SHARE_CONSENT_VERSION,
        url: usable ? shareUrl(share.id, baseUrl, secret) : null,
        expiresAt: expiresAt.toISOString(),
        viewCount: share.viewCount ?? 0,
        lastViewedAt: share.lastViewedAt
          ? new Date(share.lastViewedAt).toISOString()
          : null,
        lastLocationAt:
          !ended && parsedLocation?.receivedAt
            ? parsedLocation.receivedAt.toISOString()
            : null,
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    logLiveShareFailure("[GET /api/trips/[id]/share]", error);
    return jsonError("Unable to read live sharing.", 500);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const invalidRequest = validateMutationRequest(request, { requireJson: false });
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "passenger") return jsonError("Forbidden", 403);

  const { id } = await params;
  if (!isValidEntityId(id)) return jsonError("Trip not found", 404);

  try {
    const trip = await prisma.trip.findFirst({
      where: { id, userId: session.userId },
      select: { id: true },
    });
    if (!trip) return jsonError("Trip not found", 404);

    const revokedAt = new Date();
    const share = await prisma.tripShare.findFirst({
      where: {
        tripId: trip.id,
        userId: session.userId,
        active: true,
      },
      select: { id: true },
    });
    if (!share) return NextResponse.json({ ok: true, revoked: false });
    const revoked = await revokeShareLocation(share.id, revokedAt, {
      async revokeAndClear(shareId, targetRevokedAt) {
        const result = await prisma.tripShare.updateMany({
          where: {
            id: shareId,
            tripId: trip.id,
            userId: session.userId,
            active: true,
          },
          data: {
            active: false,
            revokedAt: targetRevokedAt,
            lastLocation: Prisma.DbNull,
          },
        });
        return result.count === 1;
      },
    });
    return NextResponse.json({ ok: true, revoked });
  } catch (error) {
    logLiveShareFailure("[DELETE /api/trips/[id]/share]", error);
    return jsonError("Unable to stop live sharing.", 500);
  }
}
