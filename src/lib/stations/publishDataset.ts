import "server-only";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import type { RegionCode } from "@/lib/config/regions";

type SourceStation = {
  objectId: number;
  name: string;
  direction: string;
  zones: string;
  description: string;
  landmark: string;
  stationType: string;
  lat: number;
  lng: number;
};

export class StationPublishError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}

async function acquireLock(
  regionCode: RegionCode,
  cityCode: string,
  datasetId: string,
) {
  await prisma.stationRegionState.upsert({
    where: { regionCode_cityCode: { regionCode, cityCode } },
    create: {
      id: newEntityId(),
      regionCode,
      cityCode,
      publishingDatasetVersionId: null,
      lockAcquiredAt: null,
    },
    update: {},
  });

  const claimed = await prisma.stationRegionState.updateMany({
    where: {
      regionCode,
      cityCode,
      publishingDatasetVersionId: null,
    },
    data: {
      publishingDatasetVersionId: datasetId,
      lockAcquiredAt: new Date(),
    },
  });

  if (claimed.count !== 1) {
    throw new StationPublishError(
      "A station publication is already in progress for this region.",
    );
  }
}

export async function publishStationDataset({
  datasetId,
  regionCode,
  cityCode,
  actorId,
  rollback = false,
}: {
  datasetId: string;
  regionCode: RegionCode;
  cityCode: string;
  actorId: string;
  rollback?: boolean;
}) {
  await acquireLock(regionCode, cityCode, datasetId);

  try {
    const result = await withTx(
      async (tx) => {
        const dataset = await tx.stationDataset.findFirst({
          where: { id: datasetId, regionCode, cityCode },
        });
        const allowed = rollback ? ["ARCHIVED", "PUBLISHED"] : ["VALID"];
        const normalized = Array.isArray(dataset?.normalizedStations)
          ? (dataset.normalizedStations as unknown as SourceStation[])
          : [];

        if (
          !dataset ||
          !allowed.includes(dataset.status) ||
          normalized.length !== dataset.validCount
        ) {
          throw new StationPublishError(
            "Dataset is not eligible for publication.",
          );
        }

        const objectIds = normalized.map((row) => row.objectId);
        const overrides = objectIds.length
          ? await tx.stationOverride.findMany({
              where: { regionCode, cityCode, objectId: { in: objectIds } },
            })
          : [];
        const overrideById = new Map(overrides.map((row) => [row.objectId, row]));

        for (const row of normalized) {
          const override = overrideById.get(row.objectId);
          const fields =
            override?.fields && typeof override.fields === "object"
              ? (override.fields as Record<string, unknown>)
              : {};

          const merged = {
            name: typeof fields.name === "string" ? fields.name : row.name,
            direction:
              typeof fields.direction === "string"
                ? fields.direction
                : row.direction,
            zones: typeof fields.zones === "string" ? fields.zones : row.zones,
            description:
              typeof fields.description === "string"
                ? fields.description
                : row.description,
            landmark:
              typeof fields.landmark === "string"
                ? fields.landmark
                : row.landmark,
            stationType:
              typeof fields.stationType === "string"
                ? fields.stationType
                : row.stationType,
            lat: typeof fields.lat === "number" ? fields.lat : row.lat,
            lng: typeof fields.lng === "number" ? fields.lng : row.lng,
            active:
              typeof fields.active === "boolean" ? fields.active : true,
            sourceObjectId: row.objectId,
            sourceKind: "dataset",
            datasetVersionId: dataset.id,
          };

          await tx.station.upsert({
            where: {
              regionCode_cityCode_objectId: {
                regionCode,
                cityCode,
                objectId: row.objectId,
              },
            },
            create: {
              id: newEntityId(),
              regionCode,
              cityCode,
              objectId: row.objectId,
              ...merged,
            },
            update: merged,
          });
        }

        const removed = await tx.station.findMany({
          where: {
            regionCode,
            cityCode,
            sourceKind: "dataset",
            ...(objectIds.length ? { objectId: { notIn: objectIds } } : {}),
            active: true,
          },
          select: { id: true, objectId: true },
        });

        if (removed.length > 0) {
          await tx.station.updateMany({
            where: { id: { in: removed.map((r) => r.id) } },
            data: { active: false },
          });
          await tx.stationOverride.updateMany({
            where: {
              regionCode,
              cityCode,
              objectId: { in: removed.map((r) => r.objectId) },
            },
            data: { sourceRemoved: true },
          });
        }

        const state = await tx.stationRegionState.findUnique({
          where: { regionCode_cityCode: { regionCode, cityCode } },
        });
        const previousId = state?.activeDatasetVersionId ?? null;
        if (previousId && previousId !== dataset.id) {
          await tx.stationDataset.updateMany({
            where: { id: previousId, regionCode, cityCode },
            data: { status: "ARCHIVED" },
          });
        }

        await tx.stationDataset.update({
          where: { id: dataset.id },
          data: {
            status: "PUBLISHED",
            publishedAt: new Date(),
            publishedById: actorId,
          },
        });

        await tx.stationRegionState.update({
          where: { regionCode_cityCode: { regionCode, cityCode } },
          data: { activeDatasetVersionId: dataset.id },
        });

        await tx.stationAuditLog.create({
          data: {
            id: newEntityId(),
            action: rollback ? "rollback" : "publish",
            regionCode,
            cityCode,
            datasetVersionId: dataset.id,
            actorId,
            metadata: {
              previousDatasetVersionId: previousId,
              upserted: normalized.length,
              deactivated: removed.length,
              overridden: overrides.length,
            },
          },
        });

        return {
          upserted: normalized.length,
          deactivated: removed.length,
          overridden: overrides.length,
        };
      },
      { timeout: 60_000 },
    );

    return result;
  } catch (error) {
    await prisma.stationAuditLog
      .create({
        data: {
          id: newEntityId(),
          action: "failed",
          regionCode,
          cityCode,
          datasetVersionId: isValidEntityId(datasetId) ? datasetId : null,
          actorId,
          metadata: {
            operation: rollback ? "rollback" : "publish",
            message:
              error instanceof Error ? error.message : "Publication failed",
          },
        },
      })
      .catch(() => undefined);

    if (error instanceof StationPublishError) throw error;
    throw new StationPublishError(
      error instanceof Error
        ? `Publication failed: ${error.message}`
        : "Publication failed.",
      500,
    );
  } finally {
    await prisma.stationRegionState
      .updateMany({
        where: { regionCode, cityCode, publishingDatasetVersionId: datasetId },
        data: { publishingDatasetVersionId: null, lockAcquiredAt: null },
      })
      .catch(() => undefined);
  }
}
