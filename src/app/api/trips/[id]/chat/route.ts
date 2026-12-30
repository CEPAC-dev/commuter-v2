import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { findRideDto, findTripDto } from "@/lib/repositories/booking.repo";
import { getTripChatAccess } from "@/lib/tripChatAccess";
import {
  isChatFreeTextEnabled,
  isChatPreset,
  type ChatPresetKey,
} from "@/lib/chatPresets";
import {
  enforceRateLimitByIdentity,
  getRateLimitCounterByIdentity,
  incrementRateLimitCounterByIdentity,
} from "@/lib/security/rateLimit";
import { checkChatText } from "@/lib/chatTextFilter";
import { buildChatNotificationPlan } from "@/lib/chatNotification";
import { createNotification } from "@/lib/notifications/createNotification";
import {
  CHAT_FREE_TEXT_STRIKE_WINDOW_MS,
  isChatFreeTextAllowed,
  isChatFreeTextSuspended,
} from "@/lib/chatFreeTextStrikes";

const CHAT_STRIKE_SCOPE = "trip-chat-contact-block";

function chatStrikeIdentity(userId: string, tripId: string) {
  return `${userId}:${tripId}`;
}

async function logChatStrike(input: {
  tripId: string;
  rideId?: string | null;
  userId: string;
  status: string;
  role: "passenger" | "driver";
  count: number;
  suspended: boolean;
}) {
  const base = {
    tripId: input.tripId,
    rideId: input.rideId ?? null,
    userId: input.userId,
    status: input.status,
    metadata: { count: input.count },
    actorType: input.role === "driver" ? "driver" : "user",
    actorId: input.userId,
  };
  await prisma.auditLog.createMany({
    data: [
      {
        id: newEntityId(),
        ...base,
        action: "chat_contact_blocked",
        description: "Contact information was blocked in trip chat.",
      },
      ...(input.suspended
        ? [
            {
              id: newEntityId(),
              ...base,
              action: "chat_free_text_suspended",
              description:
                "Free-text chat suspended after repeated contact-information blocks.",
            },
          ]
        : []),
    ],
  });
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

function shape(
  message: {
    id: string;
    senderId: string;
    senderRole: string;
    kind: string;
    presetKey?: string | null;
    text?: string | null;
    createdAt: Date;
  },
  currentUserId: string,
) {
  return {
    id: message.id,
    kind: message.kind ?? "text",
    presetKey: message.presetKey ?? undefined,
    text: message.text ?? "",
    senderRole: message.senderRole,
    isMine: message.senderId === currentUserId,
    createdAt: message.createdAt.toISOString(),
  };
}

async function loadAccess(
  tripId: string,
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>,
) {
  if (!isValidEntityId(tripId)) return null;
  const trip = await findTripDto(tripId);
  if (!trip) return null;
  const ride = trip.rideId ? await findRideDto(trip.rideId) : null;
  return {
    trip,
    ride,
    access: getTripChatAccess({ session, trip, ride }),
  };
}

function accessError(reason: string) {
  if (reason === "chat_closed") {
    return NextResponse.json(
      { errorCode: "CHAT_CLOSED", error: "This trip chat is closed." },
      { status: 409 },
    );
  }
  return NextResponse.json(
    {
      errorCode: "CHAT_FORBIDDEN",
      error: "You are not a participant in this trip chat.",
    },
    { status: 403 },
  );
}

function afterFilter(value: string | null) {
  if (!value) return {};
  if (isValidEntityId(value)) {
    return { id: { gt: value } };
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return { createdAt: { gt: date } };
}

export async function GET(req: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { errorCode: "UNAUTHENTICATED", error: "Unauthorized" },
      { status: 401 },
    );
  }

  const { id } = await params;
  const loaded = await loadAccess(id, session);
  if (!loaded) {
    return NextResponse.json(
      { errorCode: "TRIP_NOT_FOUND", error: "Trip not found." },
      { status: 404 },
    );
  }
  if (!loaded.access.allowed) return accessError(loaded.access.reason);

  const limited = await enforceRateLimitByIdentity(
    "trip-chat-read",
    session.userId,
    { limit: 600, windowMs: 5 * 60_000 },
    "CHAT_RATE_LIMITED",
  );
  if (limited) return limited;

  const after = afterFilter(new URL(req.url).searchParams.get("after"));
  if (after === null) {
    return NextResponse.json(
      { errorCode: "INVALID_AFTER", error: "The after cursor is invalid." },
      { status: 400 },
    );
  }
  const messages = await prisma.tripMessage.findMany({
    where: { tripId: id, ...after },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const blockedCount = await getRateLimitCounterByIdentity(
    CHAT_STRIKE_SCOPE,
    chatStrikeIdentity(session.userId, id),
    CHAT_FREE_TEXT_STRIKE_WINDOW_MS,
  );

  return NextResponse.json({
    open: loaded.access.reason === "allowed",
    canWrite: loaded.access.canWrite,
    freeTextAllowed: isChatFreeTextAllowed({
      enabled: isChatFreeTextEnabled(),
      canWrite: loaded.access.canWrite,
      blockedCount,
    }),
    messages: messages.map((message) => shape(message, session.userId)),
  });
}

export async function POST(req: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { errorCode: "UNAUTHENTICATED", error: "Unauthorized" },
      { status: 401 },
    );
  }

  const { id } = await params;
  const loaded = await loadAccess(id, session);
  if (!loaded) {
    return NextResponse.json(
      { errorCode: "TRIP_NOT_FOUND", error: "Trip not found." },
      { status: 404 },
    );
  }
  if (!loaded.access.allowed) return accessError(loaded.access.reason);
  if (!loaded.access.canWrite) {
    return NextResponse.json(
      { errorCode: "CHAT_READ_ONLY", error: "This chat is read-only." },
      { status: 403 },
    );
  }
  const limited = await enforceRateLimitByIdentity(
    "trip-chat-write",
    `${session.userId}:${id}`,
    { limit: 30, windowMs: 5 * 60_000 },
    "CHAT_RATE_LIMITED",
  );
  if (limited) return limited;

  let body: { kind?: unknown; presetKey?: unknown; text?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { errorCode: "INVALID_BODY", error: "Invalid request body." },
      { status: 400 },
    );
  }
  const kind = body.kind ?? "text";
  const senderRole = loaded.access.role === "driver" ? "driver" : "passenger";
  let text: string | undefined;
  let presetKey: ChatPresetKey | undefined;
  if (kind === "preset") {
    if (!isChatPreset(senderRole, body.presetKey)) {
      return NextResponse.json(
        {
          errorCode: "INVALID_PRESET",
          error: "This preset is not available to you.",
        },
        { status: 400 },
      );
    }
    presetKey = body.presetKey;
  } else if (kind === "text") {
    if (!isChatFreeTextEnabled()) {
      return NextResponse.json(
        {
          errorCode: "FREE_TEXT_DISABLED",
          error: "Free-text chat is disabled.",
        },
        { status: 403 },
      );
    }
    const identity = chatStrikeIdentity(session.userId, id);
    const currentBlockedCount = await getRateLimitCounterByIdentity(
      CHAT_STRIKE_SCOPE,
      identity,
      CHAT_FREE_TEXT_STRIKE_WINDOW_MS,
    );
    if (isChatFreeTextSuspended(currentBlockedCount)) {
      return NextResponse.json(
        {
          errorCode: "FREE_TEXT_SUSPENDED",
          error: "Free-text chat is suspended for this trip.",
        },
        { status: 403 },
      );
    }
    text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return NextResponse.json(
        { errorCode: "MESSAGE_EMPTY", error: "Message is empty." },
        { status: 400 },
      );
    }
    if (text.length > 500) {
      return NextResponse.json(
        { errorCode: "MESSAGE_TOO_LONG", error: "Message is too long." },
        { status: 400 },
      );
    }
    if (!checkChatText(text).ok) {
      const blockedCount = await incrementRateLimitCounterByIdentity(
        CHAT_STRIKE_SCOPE,
        identity,
        CHAT_FREE_TEXT_STRIKE_WINDOW_MS,
      );
      const suspended = isChatFreeTextSuspended(blockedCount);
      await logChatStrike({
        tripId: id,
        rideId: loaded.trip.rideId,
        userId: session.userId,
        status: loaded.trip.status,
        role: senderRole,
        count: blockedCount,
        suspended,
      });
      return NextResponse.json(
        {
          errorCode: suspended
            ? "FREE_TEXT_SUSPENDED"
            : "CONTACT_INFO_BLOCKED",
          error: suspended
            ? "Free-text chat is suspended for this trip."
            : "This message may contain contact information. Please keep chat in the app.",
        },
        { status: suspended ? 403 : 422 },
      );
    }
  } else {
    return NextResponse.json(
      { errorCode: "INVALID_MESSAGE_KIND", error: "Unsupported message kind." },
      { status: 400 },
    );
  }

  const created = await prisma.tripMessage.create({
    data: {
      id: newEntityId(),
      tripId: id,
      senderId: session.userId,
      senderRole: senderRole === "driver" ? "driver" : "user",
      kind,
      presetKey: presetKey ?? null,
      text: text ?? null,
    },
  });

  const ride = loaded.ride;
  const passengerManifest = ride?.passengers ?? [];
  const passengerIndex = passengerManifest.findIndex(
    (passenger) => passenger.tripId === id,
  );
  const passengerNumber =
    passengerIndex >= 0
      ? (passengerManifest[passengerIndex]?.passengerNumber ??
        passengerIndex + 1)
      : 1;
  const recipientId =
    senderRole === "driver"
      ? loaded.trip.userId
      : ride?.driverId
        ? ride.driverId
        : null;
  if (ride && recipientId) {
    const notification = buildChatNotificationPlan({
      senderRole: senderRole === "driver" ? "driver" : "user",
      recipientId,
      tripId: id,
      rideId: ride.id,
      kind,
      presetKey,
      passengerNumber,
    });
    if (notification) {
      try {
        const throttled = await enforceRateLimitByIdentity(
          "trip-chat-notification",
          `${notification.recipientId}:${id}:${notification.throttleKey}`,
          { limit: 1, windowMs: notification.windowMs },
          "CHAT_NOTIFICATION_THROTTLED",
        );
        if (!throttled) await createNotification(notification.payload);
      } catch {
        console.error("Trip chat notification delivery failed.");
      }
    }
  }

  return NextResponse.json(
    { message: shape(created, session.userId) },
    { status: 201 },
  );
}
