import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { findRideDto, findTripDto } from "@/lib/repositories/booking.repo";
import {
  buildChatReportSnapshot,
  isAlreadyReported,
  validateChatReportInput,
} from "@/lib/chatReports";
import { getTripChatAccess } from "@/lib/tripChatAccess";
import { enforceRateLimitByIdentity } from "@/lib/security/rateLimit";
import { notifyAdmins } from "@/lib/notifications/adminActivity";

interface RouteContext {
  params: Promise<{ id: string }>;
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
  if (access.role !== "passenger" && access.role !== "driver") {
    return NextResponse.json(
      { errorCode: "CHAT_FORBIDDEN", error: "You cannot report this chat." },
      { status: 403 },
    );
  }

  const limited = await enforceRateLimitByIdentity(
    "trip-chat-report",
    session.userId,
    { limit: 5, windowMs: 60 * 60_000 },
    "CHAT_REPORT_RATE_LIMITED",
  );
  if (limited) return limited;

  let body: { reason?: unknown; note?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { errorCode: "INVALID_BODY", error: "Invalid request body." },
      { status: 400 },
    );
  }
  const validated = validateChatReportInput(body);
  if (!validated.ok) {
    const messages: Record<string, string> = {
      INVALID_REPORT_REASON: "Choose a valid report reason.",
      INVALID_REPORT_NOTE: "The report note is invalid.",
      REPORT_NOTE_TOO_LONG: "The note must be 300 characters or fewer.",
    };
    return NextResponse.json(
      {
        errorCode: validated.errorCode,
        error: messages[validated.errorCode],
      },
      { status: 400 },
    );
  }

  const existing = await prisma.chatReport.findFirst({
    where: {
      reporterId: session.userId,
      tripId: id,
      status: "open",
    },
    select: { id: true },
  });
  if (isAlreadyReported(Boolean(existing))) {
    return NextResponse.json(
      {
        errorCode: "ALREADY_REPORTED",
        error: "You already have an open report for this trip.",
      },
      { status: 409 },
    );
  }

  const recentMessages = await prisma.tripMessage.findMany({
    where: { tripId: id },
    select: {
      senderRole: true,
      kind: true,
      presetKey: true,
      text: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
  });
  const snapshot = buildChatReportSnapshot(
    recentMessages.map((m) => ({
      senderRole: m.senderRole as "driver" | "user",
      kind: m.kind as "text" | "preset",
      presetKey: m.presetKey ?? undefined,
      text: m.text ?? undefined,
      createdAt: m.createdAt,
    })),
  );

  let report;
  try {
    report = await prisma.chatReport.create({
      data: {
        id: newEntityId(),
        tripId: id,
        rideId: ride?.id ?? "",
        reporterId: session.userId,
        reporterRole: access.role,
        reason: validated.reason,
        note: validated.note ?? null,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return NextResponse.json(
        {
          errorCode: "ALREADY_REPORTED",
          error: "You already have an open report for this trip.",
        },
        { status: 409 },
      );
    }
    throw error;
  }

  await notifyAdmins({
    eventType: "trip_chat_reported",
    dedupeKey: `chat-report:${report.id}`,
    title: "New trip chat report",
    body: "A participant submitted a trip chat report for review.",
    data: {
      href: "/admin/chat-reports",
      reportId: report.id,
      tripId: id,
      rideId: ride?.id ?? null,
    },
  });

  return NextResponse.json(
    { reportId: report.id, status: report.status },
    { status: 201 },
  );
}
