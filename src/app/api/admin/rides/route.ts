import { NextRequest, NextResponse } from "next/server";
import type { Prisma, RideType } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  mapAvailabilityToDto,
  mapRideToDto,
  rideInclude,
} from "@/lib/repositories/ride.repo";
import { deleteRideAndRestoreTrips } from "@/lib/services/rideService";

function isValidDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function requireAdminPassword(rawPassword: string | null | undefined) {
  const expectedPassword = process.env.ADMIN_PASSWORD?.trim();
  const providedPassword = rawPassword?.trim();

  if (!expectedPassword) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "ADMIN_PASSWORD is not configured on the server." },
        { status: 500 },
      ),
    };
  }

  if (!providedPassword || providedPassword !== expectedPassword) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Invalid admin password." },
        { status: 401 },
      ),
    };
  }

  return { ok: true as const };
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { searchParams } = new URL(req.url);
  const page = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const limit = Number.parseInt(searchParams.get("limit") ?? "20", 10);
  const safePage = Number.isFinite(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const skip = (safePage - 1) * safeLimit;

  const emptyResponse = () =>
    NextResponse.json({
      rides: [],
      totalCount: 0,
      page: safePage,
      limit: safeLimit,
    });

  const where: Prisma.RideWhereInput = {};

  for (const field of [
    "driverId",
    "availabilityId",
    "date",
    "vehicleType",
    "status",
  ] as const) {
    const value = searchParams.get(field);
    if (value) where[field] = value;
  }

  const rideTypeParam = searchParams.get("rideType");
  if (rideTypeParam) {
    if (rideTypeParam !== "private" && rideTypeParam !== "shared") {
      return emptyResponse();
    }
    where.rideType = rideTypeParam as RideType;
  }

  if (searchParams.get("needsManualAssignment") === "true") {
    where.needsManualAssignment = true;
  }

  const search = searchParams.get("q")?.trim();
  if (search) {
    const searchBy = searchParams.get("searchBy") ?? "rideNumber";
    const asNumber = /^\d+$/.test(search) ? Number.parseInt(search, 10) : null;
    if (asNumber === null) return emptyResponse();

    if (searchBy === "driverNumber") {
      const driver = await prisma.user.findFirst({
        where: {
          userNumber: asNumber,
          role: "driver",
        },
        select: { id: true },
      });
      if (!driver) return emptyResponse();
      where.driverId = driver.id;
    } else {
      where.rideNumber = asNumber;
    }
  }

  const dateFrom = searchParams.get("dateFrom")?.trim();
  const dateTo = searchParams.get("dateTo")?.trim();
  const hasFrom = Boolean(dateFrom && isValidDate(dateFrom));
  const hasTo = Boolean(dateTo && isValidDate(dateTo));
  if (hasFrom || hasTo) {
    const rangeStart = (hasFrom ? dateFrom : dateTo)!;
    const rangeEnd = (hasTo ? dateTo : dateFrom)!;
    where.date = { gte: rangeStart, lte: rangeEnd };
  }

  const [rows, totalCount] = await Promise.all([
    prisma.ride.findMany({
      where,
      orderBy: [{ date: "desc" }, { startTime: "desc" }],
      skip,
      take: safeLimit,
      include: {
        ...rideInclude,
        driver: {
          select: { id: true, name: true, phone: true, email: true },
        },
        availability: true,
      },
    }),
    prisma.ride.count({ where }),
  ]);

  const rides = rows.map((row) => {
    const dto = mapRideToDto(row);
    const availabilityDto = row.availability
      ? mapAvailabilityToDto(row.availability)
      : null;
    return {
      ...dto,
      driverId: row.driver
        ? {
            _id: row.driver.id,
            id: row.driver.id,
            name: row.driver.name,
            phone: row.driver.phone,
            email: row.driver.email,
          }
        : null,
      availabilityId: availabilityDto,
      availability: availabilityDto,
    };
  });

  return NextResponse.json(
    {
      rides,
      totalCount,
      page: safePage,
      limit: safeLimit,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function DELETE(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const body = (await req.json().catch(() => null)) as {
    password?: unknown;
    ids?: unknown;
  } | null;
  const passwordCheck = requireAdminPassword(
    req.headers.get("x-admin-password") ??
      (typeof body?.password === "string" ? body.password : null),
  );
  if (!passwordCheck.ok) return passwordCheck.response;

  const ids = Array.isArray(body?.ids)
    ? [
        ...new Set(
          body.ids.filter(
            (id): id is string => typeof id === "string" && isValidEntityId(id),
          ),
        ),
      ]
    : [];
  if (ids.length === 0) {
    return NextResponse.json(
      { error: "ids must be a non-empty array of ride ids" },
      { status: 400 },
    );
  }

  const rides = await prisma.ride.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true },
  });
  if (rides.length !== ids.length) {
    return NextResponse.json(
      { error: "One or more rides were not found" },
      { status: 404 },
    );
  }
  if (rides.some((ride) => ride.status === "completed")) {
    return NextResponse.json(
      { error: "Completed rides cannot be deleted" },
      { status: 409 },
    );
  }

  for (const id of ids) {
    await deleteRideAndRestoreTrips(id);
  }

  return NextResponse.json({ ok: true, deletedCount: ids.length });
}
