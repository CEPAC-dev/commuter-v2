import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { isValidEntityId } from "@/lib/db/ids";
import { PERMISSIONS } from "@/lib/auth/permissions";
import {
  publishStationDataset,
  StationPublishError,
} from "@/lib/stations/publishDataset";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_PUBLISH,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid dataset id." }, { status: 400 });
  try {
    return NextResponse.json({
      ok: true,
      ...(await publishStationDataset({
        datasetId: id,
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        actorId: auth.userId,
        rollback: true,
      })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Rollback failed." },
      { status: error instanceof StationPublishError ? error.status : 500 },
    );
  }
}
