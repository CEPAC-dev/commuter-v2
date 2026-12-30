import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { nextStationDatasetVersion } from "@/lib/repositories/catalog.repo";
import { getStationDatasetSource } from "@/lib/storage/stationDatasetStorage";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const storageKey = typeof body.path === "string" ? body.path.trim() : "";
    if (!storageKey || !/\.geojson$/i.test(storageKey)) {
      return NextResponse.json(
        { error: "Choose a valid GeoJSON file." },
        { status: 400 },
      );
    }
    const source = await getStationDatasetSource(storageKey);
    if (source.bytes.length === 0) {
      return NextResponse.json(
        { error: "The selected GeoJSON file is empty." },
        { status: 400 },
      );
    }

    const version = await nextStationDatasetVersion(
      auth.region.code,
      auth.region.cityCode,
    );
    const originalName = storageKey.split("/").at(-1) ?? "source.geojson";
    const dataset = await prisma.stationDataset.create({
      data: {
        id: newEntityId(),
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        version,
        status: "UPLOADED",
        fileOriginalName: originalName,
        fileContentType: source.contentType,
        fileSize: source.bytes.length,
        fileChecksumSha256: createHash("sha256")
          .update(source.bytes)
          .digest("hex"),
        fileStorageKey: storageKey,
        uploadedById: auth.userId,
      },
    });
    await prisma.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "upload",
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        datasetVersionId: dataset.id,
        actorId: auth.userId,
        metadata: { version, storageKey, reusedExistingFile: true },
      },
    });
    return NextResponse.json(
      { datasetId: dataset.id, version, status: dataset.status },
      { status: 201 },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Could not use the selected file.";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}
