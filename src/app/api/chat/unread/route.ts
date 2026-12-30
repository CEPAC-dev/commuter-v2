import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { findRideDtos, findTripDtos } from "@/lib/repositories/booking.repo";
import { getUnreadParticipants, parseChatTripIds } from "@/lib/chatUnread";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { errorCode: "UNAUTHENTICATED", error: "Unauthorized" },
      { status: 401 },
    );
  }
  const limited = await enforceRateLimitByIdentity(
    "trip-chat-unread",
    session.userId,
    { limit: 120, windowMs: 5 * 60_000 },
    "CHAT_UNREAD_RATE_LIMITED",
  );
  if (limited) return limited;

  const parsed = parseChatTripIds(
    new URL(req.url).searchParams.get("tripIds"),
  );
  if (parsed.tooMany) {
    return NextResponse.json(
      {
        errorCode: "TOO_MANY_TRIPS",
        error: "At most 10 Trip IDs may be requested.",
      },
      { status: 400 },
    );
  }
  const ids = parsed.ids;
  if (ids.length === 0) {
    return NextResponse.json(
      {},
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const trips = await findTripDtos({ id: { in: ids } });
  const rideIds = Array.from(
    new Set(trips.map((t) => t.rideId).filter((id): id is string => Boolean(id))),
  );
  const rides = rideIds.length ? await findRideDtos({ id: { in: rideIds } }) : [];
  const ridesById = new Map(rides.map((r) => [r.id, r]));

  const readStates = trips.length
    ? await prisma.chatReadState.findMany({
        where: {
          tripId: { in: trips.map((t) => t.id) },
          userId: session.userId,
        },
        select: { tripId: true, lastReadAt: true },
      })
    : [];
  const readAtByTrip = new Map(readStates.map((s) => [s.tripId, s.lastReadAt]));

  const candidates = trips.map((trip) => ({
    trip,
    ride: trip.rideId ? (ridesById.get(trip.rideId) ?? null) : null,
    lastReadAt: readAtByTrip.get(trip.id) ?? null,
  }));
  const participants = getUnreadParticipants({
    session,
    candidates,
  });
  const counts: Record<string, number> = Object.fromEntries(
    participants.map(({ tripId }) => [tripId, 0]),
  );

  if (participants.length > 0) {
    const unreadResults = await Promise.all(
      participants.map(async (p) => {
        const count = await prisma.tripMessage.count({
          where: {
            tripId: p.tripId,
            senderRole: p.role === "driver" ? "user" : "driver",
            ...(p.lastReadAt ? { createdAt: { gt: p.lastReadAt } } : {}),
          },
        });
        return [p.tripId, count] as const;
      }),
    );
    for (const [tripId, count] of unreadResults) {
      counts[tripId] = count;
    }
  }

  return NextResponse.json(counts, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
