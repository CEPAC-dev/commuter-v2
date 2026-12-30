import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function assertOwnedCompletedTrip(tripId: string, userId: string) {
  if (!isValidEntityId(tripId)) return null;
  return prisma.trip.findFirst({
    where: { id: tripId, userId, status: "completed" },
    select: { id: true },
  });
}

export async function GET(_req: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const rating = await prisma.rating.findFirst({
    where: {
      tripId: id,
      userId: session.userId,
    },
    select: {
      driverRating: true,
      carRating: true,
      feedback: true,
    },
  });

  return NextResponse.json({ data: rating ?? null });
}

export async function POST(req: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  let body: { driverRating?: unknown; carRating?: unknown; feedback?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const driverRating = Number(body.driverRating);
  const carRating = Number(body.carRating);
  const feedback =
    typeof body.feedback === "string"
      ? body.feedback.trim().slice(0, 1000)
      : "";

  const validRating = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;
  if (!validRating(driverRating) || !validRating(carRating)) {
    return NextResponse.json(
      { error: "driverRating and carRating must be integers 1-5" },
      { status: 400 },
    );
  }

  const trip = await assertOwnedCompletedTrip(id, session.userId);
  if (!trip) {
    return NextResponse.json(
      { error: "Trip not found or not completed" },
      { status: 404 },
    );
  }

  const rating = await prisma.rating.upsert({
    where: { tripId: id },
    create: {
      id: newEntityId(),
      tripId: id,
      userId: session.userId,
      driverRating,
      carRating,
      feedback,
    },
    update: {
      driverRating,
      carRating,
      feedback,
    },
    select: {
      driverRating: true,
      carRating: true,
      feedback: true,
    },
  });

  return NextResponse.json({ data: rating }, { status: 201 });
}
