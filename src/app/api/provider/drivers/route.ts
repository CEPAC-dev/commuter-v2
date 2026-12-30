import { NextRequest, NextResponse } from "next/server";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  listProviderDrivers,
  upsertProviderDriver,
} from "@/lib/repositories/fleet.repo";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "drivers:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listProviderDrivers(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "drivers:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (
    !body?.driverCode ||
    !body?.name ||
    !body?.phone ||
    !body?.licenseNumber
  ) {
    return NextResponse.json(
      { error: "driverCode, name, phone, and licenseNumber are required" },
      { status: 400 },
    );
  }

  try {
    const saved = await upsertProviderDriver(
      auth.provider.id,
      {
        driverCode: String(body.driverCode),
        name: String(body.name),
        nameAr: typeof body.nameAr === "string" ? body.nameAr : undefined,
        phone: String(body.phone),
        email: typeof body.email === "string" ? body.email : null,
        licenseNumber: String(body.licenseNumber),
        licenseExpiry:
          typeof body.licenseExpiry === "string" ? body.licenseExpiry : null,
        nationalIdExpiry:
          typeof body.nationalIdExpiry === "string"
            ? body.nationalIdExpiry
            : null,
        status: typeof body.status === "string" ? body.status : undefined,
        shiftName:
          typeof body.shift === "string"
            ? body.shift
            : typeof body.shiftName === "string"
              ? body.shiftName
              : undefined,
        rating:
          body.rating !== undefined && Number.isFinite(Number(body.rating))
            ? Number(body.rating)
            : undefined,
      },
      auth.actor,
    );
    return NextResponse.json({ data: saved }, { status: 201 });
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      return NextResponse.json(
        { error: "Driver code or phone already exists for this provider" },
        { status: 409 },
      );
    }
    throw err;
  }
}
