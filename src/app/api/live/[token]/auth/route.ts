import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { createTripLocationTokenRequest } from "@/lib/liveLocation/ably";
import { canShare, isEnded } from "@/lib/liveShare/eligibility";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { assertLiveShareSecret, verifyShareToken } from "@/lib/liveShare/token";

const PRIVATE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const shareId = verifyShareToken(token, assertLiveShareSecret());
    if (!shareId || !isValidEntityId(shareId)) {
      return NextResponse.json(
        { error: "Not found" },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }

    const now = new Date();
    await prisma.tripShare
      .deleteMany({ where: { deleteAt: { lt: now } } })
      .catch(() => {});

    const share = await prisma.tripShare.findFirst({
      where: {
        id: shareId,
        active: true,
        revokedAt: null,
        endedAt: null,
        expiresAt: { gt: now },
        deleteAt: { gt: now },
      },
      select: { tripId: true },
    });
    if (!share) {
      return NextResponse.json(
        { error: "Not found" },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }

    const trip = await prisma.trip.findUnique({
      where: { id: share.tripId },
      select: {
        id: true,
        userId: true,
        driverId: true,
        status: true,
        rideId: true,
        updatedAt: true,
      },
    });
    if (!trip) {
      return NextResponse.json(
        { error: "Not found" },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }
    const ride = trip.rideId
      ? await prisma.ride.findUnique({
          where: { id: trip.rideId },
          select: { status: true, driverId: true, updatedAt: true },
        })
      : null;
    if (
      isEnded(trip, ride) ||
      !canShare(trip, trip.userId, ride)
    ) {
      return NextResponse.json(
        { error: "Not found" },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }

    const tokenRequest = await createTripLocationTokenRequest(
      trip.id,
      `share:${shareId}`,
    );
    return NextResponse.json(tokenRequest, { headers: PRIVATE_HEADERS });
  } catch (error) {
    logLiveShareFailure("[GET /api/live/[token]/auth]", error);
    return NextResponse.json(
      { error: "Realtime location is unavailable." },
      { status: 503, headers: PRIVATE_HEADERS },
    );
  }
}
