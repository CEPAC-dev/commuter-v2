import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapStationDatasetToDto } from "@/lib/repositories/catalog.repo";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid dataset id." }, { status: 400 });

  const dataset = await prisma.stationDataset.findFirst({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });
  if (!dataset)
    return NextResponse.json({ error: "Dataset not found." }, { status: 404 });

  return NextResponse.json({ dataset: mapStationDatasetToDto(dataset) });
}
