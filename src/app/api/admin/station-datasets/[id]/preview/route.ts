import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { mapStationDatasetToDto } from "@/lib/repositories/catalog.repo";
import { diffStationDatasetDetailed } from "@/lib/stations/diffDataset";
import type { StationDatasetRecord } from "@/lib/stations/validateGeoJson";
import type { Prisma } from "@prisma/client";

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
  if (!["VALID", "PUBLISHED", "ARCHIVED"].includes(dataset.status)) {
    return NextResponse.json(
      { error: "Dataset must be valid before preview." },
      { status: 409 },
    );
  }

  const active = await prisma.station.findMany({
    where: {
      regionCode: region.code,
      cityCode: region.cityCode,
      active: true,
    },
    select: {
      objectId: true,
      name: true,
      direction: true,
      zones: true,
      description: true,
      landmark: true,
      stationType: true,
      lat: true,
      lng: true,
    },
  });

  const normalized = Array.isArray(dataset.normalizedStations)
    ? (dataset.normalizedStations as unknown as StationDatasetRecord[])
    : [];
  const diff = diffStationDatasetDetailed(normalized, active);

  await prisma.stationDataset.update({
    where: { id: dataset.id },
    data: {
      newCount: diff.newCount,
      updatedCount: diff.updatedCount,
      removedCount: diff.removedCount,
      unchangedCount: diff.unchangedCount,
    },
  });

  await prisma.stationAuditLog.create({
    data: {
      id: newEntityId(),
      action: "preview",
      regionCode: region.code,
      cityCode: region.cityCode,
      datasetVersionId: dataset.id,
      actorId: auth.userId,
      metadata: diff as unknown as Prisma.InputJsonValue,
    },
  });

  const dto = mapStationDatasetToDto(dataset);
  return NextResponse.json({
    datasetId: dataset.id,
    regionCode: dataset.regionCode,
    cityCode: dataset.cityCode,
    version: dataset.version,
    status: dataset.status,
    file: dto.file,
    stationCount: dataset.stationCount,
    validCount: dataset.validCount,
    invalidCount: dataset.invalidCount,
    errors: dto.errors,
    warnings: dto.warnings,
    ...diff,
  });
}
