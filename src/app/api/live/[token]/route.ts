import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { enforceRateLimit } from "@/lib/security/rateLimit";
import {
  INVALID_PUBLIC_SHARE,
  readPublicShare,
} from "@/lib/liveShare/public";
import type { LocationInput, PublicTripSnapshot } from "@/lib/liveShare/logic";
import { assertLiveShareSecret, verifyShareToken } from "@/lib/liveShare/token";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { readDriverLocation } from "@/lib/liveLocation/store";

interface RouteContext {
  params: Promise<{ token: string }>;
}

const PUBLIC_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

function publicJson(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: { ...PUBLIC_HEADERS, ...headers },
  });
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

export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const secret = assertLiveShareSecret();
    const { token } = await params;
    if (!verifyShareToken(token, secret)) {
      return publicJson(INVALID_PUBLIC_SHARE, 404);
    }

    const now = new Date();
    await prisma.tripShare
      .deleteMany({ where: { deleteAt: { lt: now } } })
      .catch(() => {});

    const result = await readPublicShare(
      { token, secret, now },
      {
        async load(shareId) {
          if (!isValidEntityId(shareId)) return null;
          const share = await prisma.tripShare.findFirst({
            where: {
              id: shareId,
              deleteAt: { gt: now },
            },
            select: {
              id: true,
              tripId: true,
              active: true,
              revokedAt: true,
              endedAt: true,
              expiresAt: true,
              lastLocation: true,
              viewCount: true,
              lastViewedAt: true,
            },
          });
          if (!share) return null;

          const trip = await prisma.trip.findUnique({
            where: { id: share.tripId },
            select: {
              id: true,
              userId: true,
              driverId: true,
              status: true,
              pickupLat: true,
              pickupLng: true,
              dropoffLat: true,
              dropoffLng: true,
              rideId: true,
              assignedDriver: true,
              updatedAt: true,
            },
          });
          if (!trip) return null;
          const ride = trip.rideId
            ? await prisma.ride.findUnique({
                where: { id: trip.rideId },
                select: { status: true, driverId: true, updatedAt: true },
              })
            : null;
          const trackingActive =
            trip.status === "active" || ride?.status === "active";
          const driverLocation = trackingActive
            ? await readDriverLocation(
                trip.rideId ? "ride" : "trip",
                trip.rideId ?? trip.id,
              )
            : null;
          return {
            share: {
              id: share.id,
              active: share.active,
              revokedAt: share.revokedAt,
              endedAt: share.endedAt,
              expiresAt: share.expiresAt,
              lastLocation: parseLastLocation(share.lastLocation),
              viewCount: share.viewCount,
              lastViewedAt: share.lastViewedAt,
            },
            trip: {
              userId: trip.userId,
              driverId: trip.driverId,
              status: trip.status,
              updatedAt: trip.updatedAt,
              pickup: { lat: trip.pickupLat, lng: trip.pickupLng },
              dropoff: { lat: trip.dropoffLat, lng: trip.dropoffLng },
              assignedDriver:
                trip.assignedDriver &&
                typeof trip.assignedDriver === "object" &&
                !Array.isArray(trip.assignedDriver)
                  ? (trip.assignedDriver as PublicTripSnapshot["assignedDriver"])
                  : null,
              tripId: trip.id,
              trackingActive,
              driverLocation,
            },
            ride,
          };
        },
        async markEnded(shareId, endedAt) {
          await prisma.tripShare.updateMany({
            where: { id: shareId, endedAt: null },
            data: { endedAt, lastLocation: Prisma.DbNull },
          });
        },
        async touchViewer(shareId, touchNow, earliestLastViewedAt) {
          await prisma.tripShare.updateMany({
            where: {
              id: shareId,
              active: true,
              revokedAt: null,
              expiresAt: { gt: touchNow },
              deleteAt: { gt: touchNow },
              OR: [
                { lastViewedAt: null },
                { lastViewedAt: { lte: earliestLastViewedAt } },
              ],
            },
            data: {
              viewCount: { increment: 1 },
              lastViewedAt: touchNow,
            },
          });
        },
      },
      async () => {
        const limited = await enforceRateLimit(request, "live-share-failed-token", {
          limit: 30,
          windowMs: 60_000,
        });
        return limited?.headers.get("Retry-After") ?? null;
      },
    );
    return publicJson(result.body, result.status, result.headers);
  } catch (error) {
    logLiveShareFailure("[GET /api/live/[token]]", error);
    return publicJson({ error: "Unable to load live location." }, 500);
  }
}
