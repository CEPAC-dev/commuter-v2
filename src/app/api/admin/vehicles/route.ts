import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { ensureVehicleSeed } from "@/lib/db/seedVehicles";
import {
  createVehicleFromCleaned,
  listVehiclesWithConfigs,
} from "@/lib/repositories/catalog.repo";
import { validateMutationRequest } from "@/lib/security/request";
import { invalidateVehiclesCache } from "@/lib/db/getVehicles";
import { cleanVehicle } from "@/lib/admin/vehicleInput";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  await ensureVehicleSeed();
  const vehicles = await listVehiclesWithConfigs();
  return NextResponse.json({ vehicles });
}

export async function POST(req: NextRequest) {
  const invalid = validateMutationRequest(req);
  if (invalid) return invalid;
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body))
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });

  const parsed = cleanVehicle(body as Record<string, unknown>);
  if ("error" in parsed)
    return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const vehicle = await createVehicleFromCleaned(parsed.update);
    invalidateVehiclesCache();
    return NextResponse.json({ vehicle }, { status: 201 });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "Vehicle key already exists." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Could not create vehicle." },
      { status: 400 },
    );
  }
}
