import { NextRequest, NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { connectDB } from "@/lib/db/mongoose";
import "@/models/Request";
import "@/models/Ride";
import { Trip } from "@/models/Trip";
import { User } from "@/models/User";
import { TRIP_STATUSES } from "@/types/booking";
import { escapeRegexLiteral } from "@/lib/admin/transactionDescriptionFilters";

function isValidDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function requireAdminPassword(rawPassword: string | null | undefined) {
  const expectedPassword = process.env.ADMIN_PASSWORD?.trim();
  const providedPassword = rawPassword?.trim();

  if (!expectedPassword) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ADMIN_PASSWORD is not configured on the server." },
        { status: 500 },
      ),
    };
  }

  if (!providedPassword || providedPassword !== expectedPassword) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid admin password." },
        { status: 401 },
      ),
    };
  }

  return { ok: true };
}

const POPULATE_TRIP_REFERENCES = [
  { path: "requestId" },
  { path: "userId", select: "name email phone role userNumber" },
  { path: "driverId", select: "name email phone role" },
  { path: "rideId" },
];

const TRIP_SORT_COLUMNS = ["tripNumber", "date", "user", "createdAt"] as const;

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  await connectDB();

  const { searchParams } = new URL(req.url);
  const page = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const limit = Number.parseInt(searchParams.get("limit") ?? "20", 10);
  const safePage = Number.isFinite(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const skip = (safePage - 1) * safeLimit;
  const query: Record<string, unknown> = {};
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
  const sortOrder = sortDirection === "asc" ? 1 : -1;

  for (const field of [
    "userId",
    "driverId",
    "requestId",
    "rideId",
    "date",
    "vehicleType",
    "rideType",
    "paymentStatus",
  ]) {
    const value = searchParams.get(field);
    if (value) query[field] = value;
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
    query.tripNumber = parsedTripNumber;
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

    const empty = NextResponse.json({
      trips: [],
      totalCount: 0,
      page: safePage,
      limit: safeLimit,
    });
    const searchBy = searchParams.get("searchBy") ?? "tripNumber";
    if (!["tripNumber", "userNumber", "username"].includes(searchBy)) {
      return NextResponse.json(
        { error: "searchBy must be tripNumber, userNumber, or username." },
        { status: 400 },
      );
    }

    if (searchBy === "username") {
      const users = await User.find({
        name: {
          $regex: escapeRegexLiteral(search),
          $options: "i",
        },
      })
        .select("_id")
        .lean<{ _id: unknown }[]>();
      if (users.length === 0) return empty;
      query.userId = { $in: users.map((user) => user._id) };
    } else {
      const asNumber = /^\d+$/.test(search) ? Number.parseInt(search, 10) : null;
      if (asNumber === null) return empty;

      if (searchBy === "userNumber") {
        const user = await User.findOne({ userNumber: asNumber })
          .select("_id")
          .lean<{ _id: unknown }>();
        if (!user) return empty;
        query.userId = user._id;
      } else {
        query.tripNumber = asNumber;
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
    query.status = requestedStatus;
  }

  const dateFrom = searchParams.get("dateFrom")?.trim();
  const dateTo = searchParams.get("dateTo")?.trim();
  const hasFrom = Boolean(dateFrom && isValidDate(dateFrom));
  const hasTo = Boolean(dateTo && isValidDate(dateTo));
  if (hasFrom || hasTo) {
    const rangeStart = hasFrom ? dateFrom : dateTo;
    const rangeEnd = hasTo ? dateTo : dateFrom;
    query.date = {
      $gte: rangeStart,
      $lte: rangeEnd,
    };
  }

  const createdAtFrom = searchParams.get("createdAtFrom");
  const createdAtTo = searchParams.get("createdAtTo");
  if (createdAtFrom || createdAtTo) {
    query.createdAt = {
      ...(createdAtFrom ? { $gte: new Date(createdAtFrom) } : {}),
      ...(createdAtTo ? { $lte: new Date(createdAtTo) } : {}),
    };
  }

  const tripsPromise =
    sortBy === "user"
      ? Trip.aggregate([
          { $match: query },
          {
            $lookup: {
              from: User.collection.name,
              localField: "userId",
              foreignField: "_id",
              as: "_sortUser",
            },
          },
          {
            $unwind: {
              path: "$_sortUser",
              preserveNullAndEmptyArrays: true,
            },
          },
          { $sort: { "_sortUser.name": sortOrder, _id: 1 } },
          { $skip: skip },
          { $limit: safeLimit },
          { $project: { _sortUser: 0 } },
        ])
          .exec()
          .then((rows) => Trip.populate(rows, POPULATE_TRIP_REFERENCES))
      : Trip.find(query)
          .sort({
            [sortBy]: sortOrder,
            ...(sortBy === "date" ? { pickupTime: sortOrder } : {}),
            _id: 1,
          })
          .skip(skip)
          .limit(safeLimit)
          .populate(POPULATE_TRIP_REFERENCES)
          .lean();

  const [trips, totalCount] = await Promise.all([
    tripsPromise,
    Trip.countDocuments(query),
  ]);

  return NextResponse.json({
    trips,
    totalCount,
    page: safePage,
    limit: safeLimit,
  }, { headers: { "Cache-Control": "private, no-store" } });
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

  await connectDB();

  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");
  let filter: Record<string, unknown>;

  if (action === "by-ids") {
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter(
          (id): id is string => typeof id === "string" && isValidObjectId(id),
        )
      : [];
    if (ids.length === 0) {
      return NextResponse.json(
        { error: "ids must be a non-empty array of trip ids" },
        { status: 400 },
      );
    }
    filter = { _id: { $in: ids } };
  } else if (action === "by-user") {
    const userId = searchParams.get("userId");
    if (!userId)
      return NextResponse.json(
        { error: "userId is required" },
        { status: 400 },
      );
    filter = { userId };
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
    filter = { tripNumber };
  } else if (action === "by-date") {
    const date = searchParams.get("date")?.trim();
    if (!date || !isValidDate(date)) {
      return NextResponse.json(
        { error: "date must be a valid YYYY-MM-DD string." },
        { status: 400 },
      );
    }
    filter = { date };
  } else if (action === "all") {
    filter = {};
  } else if (action === "today" || action === "not-today") {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    const todayFilter = { $gte: todayStart, $lt: tomorrowStart };
    filter =
      action === "today"
        ? { createdAt: todayFilter }
        : {
            $or: [
              { createdAt: { $lt: todayStart } },
              { createdAt: { $gte: tomorrowStart } },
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

  const result = await Trip.deleteMany(filter);
  return NextResponse.json({
    ok: true,
    deletedCount: result.deletedCount ?? 0,
    scope: action ?? "all",
  });
}
