import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  listFleetVehicles,
  upsertFleetVehicle,
} from "@/lib/repositories/fleet.repo";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "fleet:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listFleetVehicles(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "fleet:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const year = Number(body?.year);
  if (
    !body?.vehicleCode ||
    !body?.plate ||
    !body?.manufacturer ||
    !body?.model ||
    !Number.isFinite(year)
  ) {
    return NextResponse.json(
      {
        error:
          "vehicleCode, plate, manufacturer, model, and year are required",
      },
      { status: 400 },
    );
  }

  try {
    const saved = await upsertFleetVehicle(
      auth.provider.id,
      {
        vehicleCode: String(body.vehicleCode),
        plate: String(body.plate),
        category: typeof body.category === "string" ? body.category : undefined,
        vehicleTypeKey:
          typeof body.vehicleTypeKey === "string"
            ? body.vehicleTypeKey
            : undefined,
        manufacturer: String(body.manufacturer),
        model: String(body.model),
        color: typeof body.color === "string" ? body.color : undefined,
        year,
        capacity:
          body.capacity !== undefined ? Number(body.capacity) : undefined,
        fuel: typeof body.fuel === "string" ? body.fuel : undefined,
        transmission:
          typeof body.transmission === "string" ? body.transmission : undefined,
        status: typeof body.status === "string" ? body.status : undefined,
        assignedDriverCodeOrId:
          body.driverId !== undefined
            ? (body.driverId as string | null)
            : body.assignedDriverId !== undefined
              ? (body.assignedDriverId as string | null)
              : undefined,
        registrationExpiry:
          typeof body.registrationExpiry === "string"
            ? body.registrationExpiry
            : undefined,
        insuranceExpiry:
          typeof body.insuranceExpiry === "string"
            ? body.insuranceExpiry
            : undefined,
      },
      auth.actor,
    );
    return NextResponse.json({ data: saved }, { status: 201 });
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      return NextResponse.json(
        { error: "Vehicle code or plate already exists for this provider" },
        { status: 409 },
      );
    }
    throw err;
  }
}
