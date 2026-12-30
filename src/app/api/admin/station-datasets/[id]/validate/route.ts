import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { getStationDatasetSource } from "@/lib/storage/stationDatasetStorage";
import { validateStationGeoJson } from "@/lib/stations/validateGeoJson";
import { diffStationDataset } from "@/lib/stations/diffDataset";
import type { Prisma } from "@prisma/client";

export const runtime = "nodejs";

export async function POST(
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

  const claimed = await prisma.stationDataset.updateMany({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
      status: { in: ["UPLOADED", "VALID", "INVALID"] },
    },
    data: { status: "VALIDATING" },
  });
  if (claimed.count !== 1)
    return NextResponse.json(
      { error: "Dataset cannot be validated." },
      { status: 409 },
    );

  const dataset = await prisma.stationDataset.findUniqueOrThrow({
    where: { id },
  });

  try {
    const source = await getStationDatasetSource(dataset.fileStorageKey);
    const checksum = createHash("sha256").update(source.bytes).digest("hex");
    if (checksum !== dataset.fileChecksumSha256)
      throw new Error("Dataset checksum mismatch.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(source.bytes).toString("utf8"));
    } catch {
      parsed = null;
    }
    const validation = validateStationGeoJson(parsed, auth.region.code);
    const active = await prisma.station.findMany({
      where: {
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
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
    const diff = diffStationDataset(validation.records, active);
    const status = validation.errors.length === 0 ? "VALID" : "INVALID";

    await prisma.stationDataset.updateMany({
      where: {
        id: dataset.id,
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        status: "VALIDATING",
      },
      data: {
        status,
        validatedAt: new Date(),
        stationCount: validation.totalCount,
        validCount: validation.validCount,
        invalidCount: validation.invalidCount,
        errors: validation.errors as unknown as Prisma.InputJsonValue,
        warnings: validation.warnings as unknown as Prisma.InputJsonValue,
        normalizedStations:
          validation.records as unknown as Prisma.InputJsonValue,
        ...diff,
      },
    });

    await prisma.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "validate",
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        datasetVersionId: dataset.id,
        actorId: auth.userId,
        metadata: { status, ...diff },
      },
    });

    return NextResponse.json({
      status,
      ...validation,
      ...diff,
      records: undefined,
    });
  } catch (error) {
    await prisma.stationDataset.update({
      where: { id: dataset.id },
      data: {
        status: "INVALID",
        errors: [
          {
            field: "file",
            code: "VALIDATION_FAILED",
            message:
              error instanceof Error ? error.message : "Validation failed.",
          },
        ],
      },
    });
    await prisma.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "failed",
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        datasetVersionId: dataset.id,
        actorId: auth.userId,
        metadata: {
          operation: "validate",
          message:
            error instanceof Error ? error.message : "Validation failed.",
        },
      },
    });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Validation failed." },
      { status: 422 },
    );
  }
}
