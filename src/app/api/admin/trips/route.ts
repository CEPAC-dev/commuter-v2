import { NextRequest, NextResponse } from "next/server";
import type { Prisma, RideType } from "@prisma/client";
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
import { TRIP_STATUSES } from "@/types/booking";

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

const adminTripInclude = {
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

type AdminTripRow = Prisma.TripGetPayload<{
  include: typeof adminTripInclude;
}>;

function mapPopulatedAdminTrip(row: AdminTripRow) {
  const base = mapTripToDto(row);
  return {
    ...base,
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
}

const TRIP_SORT_COLUMNS = ["tripNumber", "date", "user", "createdAt"] as const;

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

  const requestedSortBy = searchParams.get("sortBy");
  const sortBy =
    requestedSortBy === null
      ? "date"
      : TRIP_SORT_COLUMNS.find((column) => column === requestedSortBy);
  if (!sortBy) {
    return NextResponse.json({ error: "Invalid sort column." }, { status: 400 });
  }
  const sortDirection = searchParams.get("sortDirection") ?? "desc";
  if (sortDirection !== "asc" && sortDirection !== "desc") {
    return NextResponse.json(
      { error: "Sort direction must be asc or desc." },
      { status: 400 },
    );
  }

  const emptyResponse = () =>
    NextResponse.json({
      trips: [],
      totalCount: 0,
      page: safePage,
      limit: safeLimit,
    });

  const where: Prisma.TripWhereInput = {};

  for (const field of [
    "userId",
    "driverId",
    "requestId",
    "rideId",
    "date",
    "vehicleType",
    "paymentStatus",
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

  const tripNumber = searchParams.get("tripNumber");
  if (tripNumber) {
    const parsedTripNumber = Number.parseInt(tripNumber, 10);
    if (!Number.isFinite(parsedTripNumber)) {
      return NextResponse.json(
        { error: "tripNumber must be a number" },
        { status: 400 },
      );
    }
    where.tripNumber = parsedTripNumber;
  }

  // Search by trip number, user number, or username.
  const search = searchParams.get("q")?.trim();
  if (search) {
    if (search.length > 100) {
      return NextResponse.json(
        { error: "Search value must be 100 characters or fewer." },
        { status: 400 },
      );
    }

    const searchBy = searchParams.get("searchBy") ?? "tripNumber";
    if (!["tripNumber", "userNumber", "username"].includes(searchBy)) {
      return NextResponse.json(
        { error: "searchBy must be tripNumber, userNumber, or username." },
        { status: 400 },
      );
    }

    if (searchBy === "username") {
      const users = await prisma.user.findMany({
        where: {
          name: {
            contains: search,
            mode: "insensitive",
          },
        },
        select: { id: true },
      });
      if (users.length === 0) return emptyResponse();
      where.userId = { in: users.map((user) => user.id) };
    } else {
      const asNumber = /^\d+$/.test(search) ? Number.parseInt(search, 10) : null;
      if (asNumber === null) return emptyResponse();

      if (searchBy === "userNumber") {
        const user = await prisma.user.findUnique({
          where: { userNumber: asNumber },
          select: { id: true },
        });
        if (!user) return emptyResponse();
        where.userId = user.id;
      } else {
        where.tripNumber = asNumber;
      }
    }
  }

  const requestedStatus = searchParams.get("status");
  if (requestedStatus) {
    if (!TRIP_STATUSES.some((status) => status === requestedStatus)) {
      return NextResponse.json(
        { error: "Invalid trip status." },
        { status: 400 },
      );
    }
    where.status = requestedStatus;
  }

  const dateFrom = searchParams.get("dateFrom")?.trim();
  const dateTo = searchParams.get("dateTo")?.trim();
  const hasFrom = Boolean(dateFrom && isValidDate(dateFrom));
  const hasTo = Boolean(dateTo && isValidDate(dateTo));
  if (hasFrom || hasTo) {
    const rangeStart = (hasFrom ? dateFrom : dateTo)!;
    const rangeEnd = (hasTo ? dateTo : dateFrom)!;
    where.date = {
      gte: rangeStart,
      lte: rangeEnd,
    };
  }

  const createdAtFrom = searchParams.get("createdAtFrom");
  const createdAtTo = searchParams.get("createdAtTo");
  if (createdAtFrom || createdAtTo) {
    where.createdAt = {
      ...(createdAtFrom ? { gte: new Date(createdAtFrom) } : {}),
      ...(createdAtTo ? { lte: new Date(createdAtTo) } : {}),
    };
  }

  const orderBy: Prisma.TripOrderByWithRelationInput[] =
    sortBy === "user"
      ? [{ user: { name: sortDirection } }, { id: "asc" }]
      : sortBy === "date"
        ? [{ date: sortDirection }, { pickupTime: sortDirection }, { id: "asc" }]
        : [{ [sortBy]: sortDirection }, { id: "asc" }];

  const [rows, totalCount] = await Promise.all([
    prisma.trip.findMany({
      where,
      orderBy,
      skip,
      take: safeLimit,
      include: adminTripInclude,
    }),
    prisma.trip.count({ where }),
  ]);

  return NextResponse.json(
    {
      trips: rows.map(mapPopulatedAdminTrip),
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

  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");
  let where: Prisma.TripWhereInput;

  if (action === "by-ids") {
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter(
          (id): id is string => typeof id === "string" && isValidEntityId(id),
        )
      : [];
    if (ids.length === 0) {
      return NextResponse.json(
        { error: "ids must be a non-empty array of trip ids" },
        { status: 400 },
      );
    }
    where = { id: { in: ids } };
  } else if (action === "by-user") {
    const userId = searchParams.get("userId");
    if (!userId)
      return NextResponse.json(
        { error: "userId is required" },
        { status: 400 },
      );
    where = { userId };
  } else if (action === "by-trip-number") {
    const tripNumber = Number.parseInt(
      searchParams.get("tripNumber") ?? "",
      10,
    );
    if (!Number.isFinite(tripNumber)) {
      return NextResponse.json(
        { error: "tripNumber must be a number" },
        { status: 400 },
      );
    }
    where = { tripNumber };
  } else if (action === "by-date") {
    const date = searchParams.get("date")?.trim();
    if (!date || !isValidDate(date)) {
      return NextResponse.json(
        { error: "date must be a valid YYYY-MM-DD string." },
        { status: 400 },
      );
    }
    where = { date };
  } else if (action === "all") {
    where = {};
  } else if (action === "today" || action === "not-today") {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    where =
      action === "today"
        ? { createdAt: { gte: todayStart, lt: tomorrowStart } }
        : {
            OR: [
              { createdAt: { lt: todayStart } },
              { createdAt: { gte: tomorrowStart } },
            ],
          };
  } else {
    return NextResponse.json(
      {
        error:
          "action must be by-ids, by-user, by-trip-number, by-date, all, today, or not-today",
      },
      { status: 400 },
    );
  }

  const deletedCount = await withTx(async (tx) => {
    await tx.ridePassenger.deleteMany({ where: { trip: where } });
    const result = await tx.trip.deleteMany({ where });
    return result.count;
  });

  return NextResponse.json({
    ok: true,
    deletedCount,
    scope: action ?? "all",
  });
}
