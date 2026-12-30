import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { findRideDto, findTripDto } from "@/lib/repositories/booking.repo";
import { getTripChatAccess } from "@/lib/tripChatAccess";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_req: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { errorCode: "UNAUTHENTICATED", error: "Unauthorized" },
      { status: 401 },
    );
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { errorCode: "TRIP_NOT_FOUND", error: "Trip not found." },
      { status: 404 },
    );
  }

  const trip = await findTripDto(id);
  if (!trip) {
    return NextResponse.json(
      { errorCode: "TRIP_NOT_FOUND", error: "Trip not found." },
      { status: 404 },
    );
  }
  const ride = trip.rideId ? await findRideDto(trip.rideId) : null;
  const access = getTripChatAccess({ session, trip, ride });
  if (access.role === "admin" || !access.allowed) {
    const closed = access.reason === "chat_closed";
    return NextResponse.json(
      {
        errorCode: closed ? "CHAT_CLOSED" : "CHAT_FORBIDDEN",
        error: closed
          ? "This trip chat is closed."
          : "You are not a participant in this trip chat.",
      },
      { status: closed ? 409 : 403 },
    );
  }

  const limited = await enforceRateLimitByIdentity(
    "trip-chat-read-state",
    session.userId,
    { limit: 120, windowMs: 5 * 60_000 },
    "CHAT_READ_RATE_LIMITED",
  );
  if (limited) return limited;

  const now = new Date();
  const state = await prisma.chatReadState.upsert({
    where: { tripId_userId: { tripId: id, userId: session.userId } },
    create: {
      id: newEntityId(),
      tripId: id,
      userId: session.userId,
      lastReadAt: now,
    },
    update: { lastReadAt: now },
    select: { lastReadAt: true },
  });

  return NextResponse.json(
    { lastReadAt: state.lastReadAt.toISOString() },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
