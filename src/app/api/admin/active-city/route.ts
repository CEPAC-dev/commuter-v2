import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isRegionCode } from "@/lib/config/regions";
import { validateMutationRequest } from "@/lib/security/request";

export async function PATCH(request: NextRequest) {
  const invalid = validateMutationRequest(request);
  if (invalid) return invalid;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const { regionCode, cityCode } = body as {
    regionCode?: unknown;
    cityCode?: unknown;
  };
  if (!isRegionCode(regionCode)) {
    return NextResponse.json(
      { error: "Choose a valid Region." },
      { status: 400 },
    );
  }
  const auth = await adminAuth(undefined, regionCode);
  if (!auth.authorized) return auth.response;

  const normalizedCity =
    typeof cityCode === "string" ? cityCode.trim().toLowerCase() : "";
  const cityExists = normalizedCity
    ? await prisma.operatingCity.findUnique({
        where: {
          regionCode_cityCode: {
            regionCode,
            cityCode: normalizedCity,
          },
        },
        select: { id: true },
      })
    : null;

  if (!cityExists) {
    return NextResponse.json(
      { error: "Choose an active City/State within the selected Region." },
      { status: 400 },
    );
  }

  await prisma.user.update({
    where: { id: auth.userId },
    data: {
      defaultRegionCode: regionCode,
      defaultCityCode: normalizedCity,
    },
  });
  return NextResponse.json({ ok: true });
}
