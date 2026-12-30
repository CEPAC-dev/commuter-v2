import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapAvailabilityToDto } from "@/lib/repositories/ride.repo";

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const rows = await prisma.availability.findMany({
    where: {
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
    orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
  });

  const payload = JSON.stringify(rows.map(mapAvailabilityToDto), null, 2);

  return new NextResponse(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition":
        'attachment; filename="availabilities-backup.json"',
    },
  });
}
