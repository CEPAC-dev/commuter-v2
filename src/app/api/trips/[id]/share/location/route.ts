import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  updateShareLocation,
  validateLocationInput,
  type LocationInput,
} from "@/lib/liveShare/logic";
import { validateMutationRequest } from "@/lib/security/request";
import { logLiveShareFailure } from "@/lib/liveShare/errors";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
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

export async function POST(request: NextRequest, { params }: RouteContext) {
  const invalidRequest = validateMutationRequest(request);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session) return jsonError("Unauthorized", 401);
  if (session.role !== "passenger") return jsonError("Forbidden", 403);

  const { id } = await params;
  if (!isValidEntityId(id)) return jsonError("Trip not found", 404);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid location body.", 400);
  }

  const now = new Date();
  const validation = validateLocationInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      {
        error: validation.reason,
        ...(validation.errorCode ? { errorCode: validation.errorCode } : {}),
      },
      { status: 400 },
    );
  }

  try {
    await prisma.tripShare
      .deleteMany({ where: { deleteAt: { lt: now } } })
      .catch(() => {});

    const trip = await prisma.trip.findFirst({
      where: { id, userId: session.userId },
      select: { id: true },
    });
    if (!trip) return jsonError("Trip not found", 404);
    const share = await prisma.tripShare.findFirst({
      where: {
        tripId: trip.id,
        userId: session.userId,
        active: true,
        deleteAt: { gt: now },
      },
      select: { id: true },
    });
    if (!share) return jsonError("Live share not found.", 404);

    const result = await updateShareLocation(
      {
        shareId: share.id,
        ownerId: session.userId,
        location: validation.value,
        now,
      },
      {
        async load(shareId) {
          const shareRow = await prisma.tripShare.findFirst({
            where: {
              id: shareId,
              tripId: trip.id,
              userId: session.userId,
              deleteAt: { gt: now },
            },
            select: {
              id: true,
              active: true,
              revokedAt: true,
              endedAt: true,
              expiresAt: true,
              lastLocation: true,
            },
          });
          if (!shareRow) return null;
          const currentTrip = await prisma.trip.findUnique({
            where: { id: trip.id },
            select: {
              userId: true,
              driverId: true,
              status: true,
              rideId: true,
              updatedAt: true,
            },
          });
          if (!currentTrip) return null;
          const ride = currentTrip.rideId
            ? await prisma.ride.findUnique({
                where: { id: currentTrip.rideId },
                select: { status: true, driverId: true, updatedAt: true },
              })
            : null;
          return {
            share: {
              id: shareRow.id,
              active: shareRow.active,
              revokedAt: shareRow.revokedAt,
              endedAt: shareRow.endedAt,
              expiresAt: shareRow.expiresAt,
              lastLocation: parseLastLocation(shareRow.lastLocation),
            },
            trip: currentTrip,
            ride,
          };
        },
        async markEnded(shareId, endedAt) {
          await prisma.tripShare.updateMany({
            where: {
              id: shareId,
              tripId: trip.id,
              userId: session.userId,
              endedAt: null,
            },
            data: { endedAt, lastLocation: Prisma.DbNull },
          });
        },
        async updateLocationIfDue(input) {
          const nextLocationJson = JSON.stringify({
            lat: input.location.lat,
            lng: input.location.lng,
            accuracy: input.location.accuracy,
            heading: input.location.heading,
            speed: input.location.speed,
            recordedAt: input.location.recordedAt.toISOString(),
            receivedAt: input.now.toISOString(),
          });
          const updatedCount = await prisma.$executeRaw`
            UPDATE public.trip_shares
               SET last_location = ${nextLocationJson}::jsonb,
                   updated_at = ${input.now}
             WHERE id = ${input.shareId}
               AND trip_id = ${trip.id}
               AND user_id = ${session.userId}
               AND active = true
               AND revoked_at IS NULL
               AND ended_at IS NULL
               AND expires_at > ${input.now}
               AND delete_at > ${input.now}
               AND (
                 last_location IS NULL
                 OR (last_location->>'receivedAt') IS NULL
                 OR (last_location->>'receivedAt')::timestamptz <= ${input.earliestReceivedAt}
               )
          `;
          return updatedCount === 1;
        },
      },
    );

    if (result.kind === "updated") {
      return NextResponse.json({ ok: true, nextAfterMs: result.nextAfterMs });
    }
    if (result.kind === "too_soon") {
      return NextResponse.json(
        { ok: false, nextAfterMs: result.nextAfterMs },
        { status: 429 },
      );
    }
    if (result.kind === "ended") {
      return jsonError("Trip has ended.", 409);
    }
    if (result.kind === "ineligible") {
      return jsonError("Trip is not eligible for live sharing.", 409);
    }
    return jsonError("Live share not found.", 404);
  } catch (error) {
    logLiveShareFailure("[POST /api/trips/[id]/share/location]", error);
    return jsonError("Unable to update live location.", 500);
  }
}
