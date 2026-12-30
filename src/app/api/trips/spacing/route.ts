import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { HOLDING_TRIP_STATUSES } from "@/lib/validation/tripSpacing";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const date = new URL(req.url).searchParams.get("date");
  const parsedDate = date ? new Date(`${date}T00:00:00.000Z`) : null;
  if (
    !date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !parsedDate ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== date
  ) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  const trips = await prisma.trip.findMany({
    where: {
      userId: session.userId,
      date,
      status: { in: [...HOLDING_TRIP_STATUSES] },
    },
    select: {
      date: true,
      arrivalTime: true,
      status: true,
      requestId: true,
    },
  });

  return NextResponse.json({
    data: trips.map((trip) => ({
      date: trip.date,
      arrivalTime: trip.arrivalTime,
      status: trip.status,
      requestId: trip.requestId ?? null,
    })),
  });
}
