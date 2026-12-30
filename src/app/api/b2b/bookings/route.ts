import { NextRequest, NextResponse } from "next/server";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  B2bAllowanceError,
  bookB2bAllowanceTrip,
} from "@/lib/services/b2b/allowanceEngine";
import { listOrganizationTrips } from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "trips:read",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    organization: auth.organization,
    data: await listOrganizationTrips(auth.organization.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "trips:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (
    !body ||
    typeof body.employeeCode !== "string" ||
    typeof body.date !== "string" ||
    typeof body.arrivalTime !== "string" ||
    typeof body.vehicleType !== "string" ||
    typeof body.pickup?.address !== "string" ||
    typeof body.dropoff?.address !== "string"
  ) {
    return NextResponse.json(
      {
        errorCode: "INVALID_BOOKING_INPUT",
        error:
          "employeeCode, date, arrivalTime, vehicleType, pickup, dropoff, distanceKm, and durationMinutes are required",
      },
      { status: 400 },
    );
  }

  try {
    const data = await bookB2bAllowanceTrip({
      organizationId: auth.organization.id,
      employeeIdOrCode: body.employeeCode,
      date: body.date,
      arrivalTime: body.arrivalTime,
      vehicleType: body.vehicleType,
      pickup: {
        address: body.pickup.address,
        lat: Number(body.pickup.lat ?? 30.0444),
        lng: Number(body.pickup.lng ?? 31.2357),
      },
      dropoff: {
        address: body.dropoff.address,
        lat: Number(body.dropoff.lat ?? 30.0626),
        lng: Number(body.dropoff.lng ?? 31.2497),
      },
      distanceKm: Number(body.distanceKm),
      durationMinutes: Number(body.durationMinutes),
      numberOfPassengers:
        body.numberOfPassengers !== undefined
          ? Number(body.numberOfPassengers)
          : 1,
      note: typeof body.note === "string" ? body.note : undefined,
      isScheduled:
        typeof body.isScheduled === "boolean" ? body.isScheduled : undefined,
      isAirportTrip:
        typeof body.isAirportTrip === "boolean"
          ? body.isAirportTrip
          : undefined,
      actor: auth.actor,
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    if (err instanceof B2bAllowanceError) {
      return NextResponse.json(
        { errorCode: err.errorCode, error: err.message },
        { status: err.httpStatus },
      );
    }
    throw err;
  }
}
