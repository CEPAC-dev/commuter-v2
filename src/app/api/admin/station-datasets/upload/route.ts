import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { nextStationDatasetVersion } from "@/lib/repositories/catalog.repo";
import {
  deleteStationDatasetSource,
  putStationDatasetSource,
} from "@/lib/storage/stationDatasetStorage";
import { validateMutationRequest } from "@/lib/security/request";

export const runtime = "nodejs";
const MAX_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/json",
  "application/geo+json",
  "application/octet-stream",
]);

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req, {
    requireJson: false,
    maxBytes: MAX_SIZE + 64 * 1024,
  });
  if (invalidRequest) return invalidRequest;

  const requestedRegion = req.nextUrl.searchParams.get("region");
  const requestedCity = req.nextUrl.searchParams.get("cityCode");
  const auth = await adminAuth(undefined, requestedRegion, requestedCity);
  if (!auth.authorized) return auth.response;

  let file: File | null = null;
  try {
    const formData = await req.formData();
    const value = formData.get("file");
    if (value instanceof File) file = value;
  } catch {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }
  if (!file)
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  if (file.size < 1 || file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: "File must be between 1 byte and 10MB." },
      { status: 400 },
    );
  }
  const extensionAllowed = /\.(json|geojson)$/i.test(file.name);
  if (!extensionAllowed || (file.type && !ALLOWED_TYPES.has(file.type))) {
    return NextResponse.json(
      { error: "Only JSON or GeoJSON files are supported." },
      { status: 415 },
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const checksumSha256 = createHash("sha256").update(bytes).digest("hex");
  const datasetId = newEntityId();
  const storageKey = `station-datasets/${auth.region.code}/${auth.region.cityCode}/${datasetId}/source.geojson`;

  const version = await nextStationDatasetVersion(
    auth.region.code,
    auth.region.cityCode,
  );
  try {
    await putStationDatasetSource({
      storageKey,
      body: bytes,
    });
    const dataset = await prisma.stationDataset.create({
      data: {
        id: datasetId,
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        version,
        status: "UPLOADED",
        fileOriginalName: file.name,
        fileContentType: file.type || "application/geo+json",
        fileSize: file.size,
        fileChecksumSha256: checksumSha256,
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
        metadata: { version, checksumSha256, size: file.size },
      },
    });
    return NextResponse.json(
      { datasetId: dataset.id, version, status: dataset.status },
      { status: 201 },
    );
  } catch (error) {
    await deleteStationDatasetSource(storageKey).catch(() => undefined);
    await prisma.stationAuditLog
      .create({
        data: {
          id: newEntityId(),
          action: "failed",
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          actorId: auth.userId,
          metadata: {
            operation: "upload",
            message:
              error instanceof Error ? error.message : "Upload failed.",
          },
        },
      })
      .catch(() => undefined);
    const message = error instanceof Error ? error.message : "Upload failed.";
    const readOnlyDeployment =
      process.env.VERCEL === "1" || /ENOENT|EROFS|EPERM/.test(message);
    return NextResponse.json(
      {
        error: readOnlyDeployment
          ? "This deployment cannot write uploads to public/geo. Commit the GeoJSON file to public/geo and use “Use file”, or deploy the app on a VPS with a writable persistent filesystem."
          : message,
      },
      { status: readOnlyDeployment ? 503 : 500 },
    );
  }
}
