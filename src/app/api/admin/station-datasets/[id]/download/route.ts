import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { getStationDatasetSource } from "@/lib/storage/stationDatasetStorage";

export const runtime = "nodejs";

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
  if (!auth.region)
    return NextResponse.json(
      { error: "Region context is required." },
      { status: 500 },
    );
  const region = auth.region;
  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid dataset id." }, { status: 400 });

  const dataset = await prisma.stationDataset.findFirst({
    where: {
      id,
      regionCode: region.code,
      cityCode: region.cityCode,
    },
  });
  if (!dataset)
    return NextResponse.json({ error: "Dataset not found." }, { status: 404 });

  try {
    const source = await getStationDatasetSource(dataset.fileStorageKey);
    const safeName = dataset.fileOriginalName.replace(/[^A-Za-z0-9._-]/g, "_");
    await prisma.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "download",
        regionCode: region.code,
        cityCode: region.cityCode,
        datasetVersionId: dataset.id,
        actorId: auth.userId,
      },
    });
    return new NextResponse(Buffer.from(source.bytes), {
      headers: {
        "Content-Type": source.contentType,
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Download failed." },
      { status: 500 },
    );
  }
}
