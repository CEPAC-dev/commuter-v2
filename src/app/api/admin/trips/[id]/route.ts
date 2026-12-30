import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  mapRequestToDto,
  mapRideToDto,
  mapTripToDto,
  rideInclude,
  tripInclude,
} from "@/lib/repositories/booking.repo";

const adminSingleTripInclude = {
  ...tripInclude,
  request: {
    include: {
      trips: {
        select: { id: true },
        orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
      },
    },
  },
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      userNumber: true,
    },
  },
  driver: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
    },
  },
  ride: {
    include: rideInclude,
  },
} satisfies Prisma.TripInclude;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const row = await prisma.trip.findUnique({
    where: { id },
    include: adminSingleTripInclude,
  });

  if (!row) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const trip = {
    ...mapTripToDto(row),
    requestId: row.request ? mapRequestToDto(row.request) : null,
    userId: row.user
      ? {
          _id: row.user.id,
          id: row.user.id,
          name: row.user.name,
          email: row.user.email,
          phone: row.user.phone,
          role: row.user.role,
          userNumber: row.user.userNumber,
        }
      : null,
    driverId: row.driver
      ? {
          _id: row.driver.id,
          id: row.driver.id,
          name: row.driver.name,
          email: row.driver.email,
          phone: row.driver.phone,
          role: row.driver.role,
        }
      : null,
    rideId: row.ride ? mapRideToDto(row.ride) : null,
  };

  return NextResponse.json(
    { trip },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const expectedPassword = process.env.ADMIN_PASSWORD?.trim();
  if (!expectedPassword) {
    return NextResponse.json(
      { error: "ADMIN_PASSWORD is not configured on the server." },
      { status: 500 },
    );
  }

  const providedPassword = req.headers.get("x-admin-password")?.trim();
  if (!providedPassword || providedPassword !== expectedPassword) {
    return NextResponse.json(
      { error: "Invalid admin password." },
      { status: 401 },
    );
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const deletedCount = await withTx(async (tx) => {
    await tx.ridePassenger.deleteMany({ where: { tripId: id } });
    const res = await tx.trip.deleteMany({ where: { id } });
    return res.count;
  });

  if (deletedCount === 0) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
