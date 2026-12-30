import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { readDriverLocation } from "@/lib/liveLocation/store";
import { logLiveShareFailure } from "@/lib/liveShare/errors";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Ride not found." }, { status: 404 });
  }

  try {
    const ride = await prisma.ride.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!ride) {
      return NextResponse.json({ error: "Ride not found." }, { status: 404 });
    }
    if (ride.status !== "active") {
      return NextResponse.json(
        { active: false, location: null },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const location = await readDriverLocation("ride", ride.id);
    return NextResponse.json(
      { active: true, location },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    logLiveShareFailure("[GET /api/admin/rides/[id]/live-location]", error);
    return NextResponse.json(
      { error: "Unable to load driver location." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
