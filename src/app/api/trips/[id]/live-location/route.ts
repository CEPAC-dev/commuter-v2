import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { canShare } from "@/lib/liveShare/eligibility";
import { logLiveShareFailure } from "@/lib/liveShare/errors";
import { readDriverLocation } from "@/lib/liveLocation/store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.role !== "passenger" && session.role !== "driver") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  try {
    const ownerFilter =
      session.role === "driver"
        ? { driverId: session.userId }
        : { userId: session.userId };
    const trip = await prisma.trip.findFirst({
      where: { id, ...ownerFilter },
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
      return NextResponse.json({ error: "Trip not found." }, { status: 404 });
    }

    const ride = trip.rideId
      ? await prisma.ride.findUnique({
          where: { id: trip.rideId },
          select: { status: true, driverId: true, updatedAt: true },
        })
      : null;
    const active = trip.status === "active" || ride?.status === "active";
    const authorized =
      session.role === "driver" ||
      canShare(trip, session.userId, ride);
    if (!authorized || !active) {
      return NextResponse.json(
        { active: false, driverLocation: null },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const location = await readDriverLocation(
      trip.rideId ? "ride" : "trip",
      trip.rideId ?? trip.id,
    );
    return NextResponse.json(
      { active: true, driverLocation: location },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    logLiveShareFailure("[GET /api/trips/[id]/live-location]", error);
    return NextResponse.json(
      { error: "Unable to load driver location." },
      { status: 500 },
    );
  }
}
