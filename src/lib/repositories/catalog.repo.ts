import "server-only";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor, fromOptionalMinor, toMinor, toOptionalMinor } from "@/lib/db/money";
import { mapVehicleToDto } from "@/lib/mappers/dto";
import { DEFAULT_ADMIN_SETTINGS, type CancellationTier } from "@/lib/cancellationPolicy";
import { DEFAULT_PASSENGER_CANCELLATION_TIERS } from "@/lib/config/cancellationDefaults";
import { CAPITAL_CITY_CODES, REGIONS } from "@/lib/config/regions";
import type {
  AdminSettings,
  CurrencyCode,
  Prisma,
  RegionCode,
  RideType,
  StationDataset,
  StationSuggestion,
} from "@prisma/client";

// ---------------------------------------------------------------------------
// AdminSettings Singleton Helpers & DTO Mapper
// ---------------------------------------------------------------------------

export function mapAdminSettingsToDto(row: AdminSettings) {
  const tiers = Array.isArray(row.cancellationTiers) && row.cancellationTiers.length > 0
    ? (row.cancellationTiers as unknown as CancellationTier[])
    : DEFAULT_ADMIN_SETTINGS.cancellationTiers;
  const passengerTiers =
    Array.isArray(row.passengerCancellationTiers) &&
    row.passengerCancellationTiers.length > 0
      ? row.passengerCancellationTiers
      : DEFAULT_PASSENGER_CANCELLATION_TIERS;
  const orig =
    row.broadcastOriginFilter && typeof row.broadcastOriginFilter === "object"
      ? (row.broadcastOriginFilter as { enabled?: boolean; radiusKm?: number })
      : DEFAULT_ADMIN_SETTINGS.broadcastOriginFilter;
  const dest =
    row.broadcastDestinationFilter &&
    typeof row.broadcastDestinationFilter === "object"
      ? (row.broadcastDestinationFilter as { enabled?: boolean; radiusKm?: number })
      : DEFAULT_ADMIN_SETTINGS.broadcastDestinationFilter;

  return {
    _id: row.id,
    id: row.id,
    walletReserveAmount: fromMinor(row.walletReserveMinor),
    defaultWithdrawalLimit: fromOptionalMinor(row.defaultWithdrawalLimitMinor),
    availabilityLockTime: row.availabilityLockTime,
    nomatchCutoffTime: row.nomatchCutoffTime,
    sharedRideWaitingListEnabled: row.sharedRideWaitingListEnabled,
    sharedRideWaitingListEnabledUpdatedBy:
      row.sharedRideWaitingListEnabledUpdatedBy,
    sharedRideWaitingListEnabledUpdatedAt:
      row.sharedRideWaitingListEnabledUpdatedAt,
    verificationMethod: row.verificationMethod,
    cancellationTiers: tiers,
    passengerCancellationTiers: passengerTiers,
    broadcastOriginFilter: {
      enabled: orig.enabled ?? true,
      radiusKm: orig.radiusKm ?? 7,
    },
    broadcastDestinationFilter: {
      enabled: dest.enabled ?? true,
      radiusKm: dest.radiusKm ?? 7,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function upsertSingletonAdminSettings(
  patch: {
    walletReserveAmount?: number;
    defaultWithdrawalLimit?: number | null;
    availabilityLockTime?: string;
    nomatchCutoffTime?: string;
    sharedRideWaitingListEnabled?: boolean;
    sharedRideWaitingListEnabledUpdatedBy?: string | null;
    sharedRideWaitingListEnabledUpdatedAt?: Date | null;
    verificationMethod?: string;
    cancellationTiers?: unknown[];
    passengerCancellationTiers?: unknown[];
    broadcastOriginFilter?: { enabled: boolean; radiusKm: number };
    broadcastDestinationFilter?: { enabled: boolean; radiusKm: number };
  },
) {
  const existing = await prisma.adminSettings.findFirst({
    orderBy: { createdAt: "asc" },
  });

  const data: Prisma.AdminSettingsUpdateInput = {};
  if (patch.walletReserveAmount !== undefined)
    data.walletReserveMinor = toMinor(patch.walletReserveAmount);
  if (patch.defaultWithdrawalLimit !== undefined)
    data.defaultWithdrawalLimitMinor = toOptionalMinor(
      patch.defaultWithdrawalLimit,
    );
  if (patch.availabilityLockTime !== undefined)
    data.availabilityLockTime = patch.availabilityLockTime;
  if (patch.nomatchCutoffTime !== undefined)
    data.nomatchCutoffTime = patch.nomatchCutoffTime;
  if (patch.sharedRideWaitingListEnabled !== undefined)
    data.sharedRideWaitingListEnabled = patch.sharedRideWaitingListEnabled;
  if (patch.sharedRideWaitingListEnabledUpdatedBy !== undefined)
    data.sharedRideWaitingListEnabledUpdatedBy =
      patch.sharedRideWaitingListEnabledUpdatedBy;
  if (patch.sharedRideWaitingListEnabledUpdatedAt !== undefined)
    data.sharedRideWaitingListEnabledUpdatedAt =
      patch.sharedRideWaitingListEnabledUpdatedAt;
  if (patch.verificationMethod !== undefined)
    data.verificationMethod = patch.verificationMethod;
  if (patch.cancellationTiers !== undefined)
    data.cancellationTiers = patch.cancellationTiers as Prisma.InputJsonValue;
  if (patch.passengerCancellationTiers !== undefined)
    data.passengerCancellationTiers =
      patch.passengerCancellationTiers as Prisma.InputJsonValue;
  if (patch.broadcastOriginFilter !== undefined)
    data.broadcastOriginFilter =
      patch.broadcastOriginFilter as Prisma.InputJsonValue;
  if (patch.broadcastDestinationFilter !== undefined)
    data.broadcastDestinationFilter =
      patch.broadcastDestinationFilter as Prisma.InputJsonValue;

  if (existing) {
    return prisma.adminSettings.update({
      where: { id: existing.id },
      data,
    });
  }

  return prisma.adminSettings.create({
    data: {
      id: newEntityId(),
      walletReserveMinor:
        patch.walletReserveAmount !== undefined
          ? toMinor(patch.walletReserveAmount)
          : toMinor(DEFAULT_ADMIN_SETTINGS.walletReserveAmount),
      defaultWithdrawalLimitMinor: toOptionalMinor(
        patch.defaultWithdrawalLimit ?? null,
      ),
      availabilityLockTime:
        patch.availabilityLockTime ?? DEFAULT_ADMIN_SETTINGS.availabilityLockTime,
      nomatchCutoffTime:
        patch.nomatchCutoffTime ?? DEFAULT_ADMIN_SETTINGS.nomatchCutoffTime,
      sharedRideWaitingListEnabled:
        patch.sharedRideWaitingListEnabled ?? true,
      sharedRideWaitingListEnabledUpdatedBy:
        patch.sharedRideWaitingListEnabledUpdatedBy ?? null,
      sharedRideWaitingListEnabledUpdatedAt:
        patch.sharedRideWaitingListEnabledUpdatedAt ?? null,
      verificationMethod: patch.verificationMethod ?? "sms_otp",
      cancellationTiers: (patch.cancellationTiers ??
        DEFAULT_ADMIN_SETTINGS.cancellationTiers) as unknown as Prisma.InputJsonValue,
      passengerCancellationTiers: (patch.passengerCancellationTiers ??
        DEFAULT_PASSENGER_CANCELLATION_TIERS) as unknown as Prisma.InputJsonValue,
      broadcastOriginFilter: (patch.broadcastOriginFilter ??
        DEFAULT_ADMIN_SETTINGS.broadcastOriginFilter) as Prisma.InputJsonValue,
      broadcastDestinationFilter: (patch.broadcastDestinationFilter ??
        DEFAULT_ADMIN_SETTINGS.broadcastDestinationFilter) as Prisma.InputJsonValue,
    },
  });
}

// ---------------------------------------------------------------------------
// Vehicle + VehicleRegionConfig Helpers
// ---------------------------------------------------------------------------

type CleanedRegionConfigInput = {
  regionCode: RegionCode;
  cityCode?: string;
  currencyCode?: CurrencyCode;
  pricingConfigured?: boolean;
  active?: boolean;
  rate: number;
  additional_rate?: number;
  buffer: number;
  window: number;
  capacity: number;
  occupancy: number;
  min_occupancy: number;
  minimum_charge?: number;
  vehicle_type?: number;
  trip_type?: number;
  sortOrder?: number;
};

export async function listVehiclesWithConfigs() {
  const rows = await prisma.vehicle.findMany({
    orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    include: {
      regionConfigs: {
        orderBy: [{ regionCode: "asc" }, { cityCode: "asc" }],
      },
    },
  });
  return rows.map(mapVehicleToDto);
}

export async function createVehicleFromCleaned(
  cleaned: Record<string, unknown>,
) {
  const configs = Array.isArray(cleaned.regionConfigs)
    ? (cleaned.regionConfigs as CleanedRegionConfigInput[])
    : [];
  const uniqueRegions = Array.from(
    new Set(
      (Array.isArray(cleaned.regionCodes)
        ? (cleaned.regionCodes as RegionCode[])
        : configs.map((c) => c.regionCode)
      ).filter(Boolean),
    ),
  );

  const row = await withTx(async (tx) => {
    const vId = newEntityId();
    await tx.vehicle.create({
      data: {
        id: vId,
        key: String(cleaned.key),
        label: String(cleaned.label),
        rate: Number(cleaned.rate ?? 0),
        additionalRate: Number(cleaned.additional_rate ?? 0),
        ride: (cleaned.ride === "shared" ? "shared" : "private") as RideType,
        buffer: Math.round(Number(cleaned.buffer ?? 0)),
        window: Math.round(Number(cleaned.window ?? 0)),
        capacity: Math.round(Number(cleaned.capacity ?? 1)),
        occupancy: Math.round(Number(cleaned.occupancy ?? 0)),
        minOccupancy: Math.round(Number(cleaned.min_occupancy ?? 1)),
        minimumCharge: Number(cleaned.minimum_charge ?? 0),
        vehicleTypeNum: Math.round(Number(cleaned.vehicle_type ?? 0)),
        tripTypeNum: Math.round(Number(cleaned.trip_type ?? 0)),
        regionCodes: uniqueRegions,
        sortOrder: Math.round(Number(cleaned.sortOrder ?? 0)),
        active: cleaned.active !== false,
      },
    });

    if (configs.length > 0) {
      await tx.vehicleRegionConfig.createMany({
        data: configs.map((rc) => ({
          id: newEntityId(),
          vehicleId: vId,
          regionCode: rc.regionCode,
          cityCode: (rc.cityCode ?? CAPITAL_CITY_CODES[rc.regionCode])
            .trim()
            .toLowerCase(),
          currencyCode:
            rc.currencyCode ?? REGIONS[rc.regionCode].currency.code,
          pricingConfigured: rc.pricingConfigured === true,
          active: rc.active !== false,
          rate: Number(rc.rate),
          additionalRate: Number(rc.additional_rate ?? 0),
          buffer: Math.round(Number(rc.buffer)),
          window: Math.round(Number(rc.window)),
          capacity: Math.round(Number(rc.capacity)),
          occupancy: Math.round(Number(rc.occupancy)),
          minOccupancy: Math.round(Number(rc.min_occupancy)),
          minimumCharge: Number(rc.minimum_charge ?? 0),
          vehicleTypeNum: Math.round(Number(rc.vehicle_type ?? 0)),
          tripTypeNum: Math.round(Number(rc.trip_type ?? 0)),
          sortOrder: Math.round(Number(rc.sortOrder ?? 0)),
        })),
      });
    }

    return tx.vehicle.findUniqueOrThrow({
      where: { id: vId },
      include: { regionConfigs: true },
    });
  });

  return mapVehicleToDto(row);
}

export async function updateVehicleFromCleaned(
  key: string,
  cleaned: Record<string, unknown>,
) {
  const existing = await prisma.vehicle.findUnique({ where: { key } });
  if (!existing) return null;

  const row = await withTx(async (tx) => {
    const data: Prisma.VehicleUpdateInput = {};
    if (cleaned.label !== undefined) data.label = String(cleaned.label);
    if (cleaned.ride !== undefined)
      data.ride = (cleaned.ride === "shared" ? "shared" : "private") as RideType;
    if (cleaned.active !== undefined) data.active = Boolean(cleaned.active);
    if (cleaned.rate !== undefined) data.rate = Number(cleaned.rate);
    if (cleaned.additional_rate !== undefined)
      data.additionalRate = Number(cleaned.additional_rate);
    if (cleaned.buffer !== undefined)
      data.buffer = Math.round(Number(cleaned.buffer));
    if (cleaned.window !== undefined)
      data.window = Math.round(Number(cleaned.window));
    if (cleaned.capacity !== undefined)
      data.capacity = Math.round(Number(cleaned.capacity));
    if (cleaned.occupancy !== undefined)
      data.occupancy = Math.round(Number(cleaned.occupancy));
    if (cleaned.min_occupancy !== undefined)
      data.minOccupancy = Math.round(Number(cleaned.min_occupancy));
    if (cleaned.minimum_charge !== undefined)
      data.minimumCharge = Number(cleaned.minimum_charge);
    if (cleaned.vehicle_type !== undefined)
      data.vehicleTypeNum = Math.round(Number(cleaned.vehicle_type));
    if (cleaned.trip_type !== undefined)
      data.tripTypeNum = Math.round(Number(cleaned.trip_type));
    if (cleaned.sortOrder !== undefined)
      data.sortOrder = Math.round(Number(cleaned.sortOrder));

    if (Array.isArray(cleaned.regionConfigs)) {
      const configs = cleaned.regionConfigs as CleanedRegionConfigInput[];
      data.regionCodes = Array.from(
        new Set(configs.map((c) => c.regionCode).filter(Boolean)),
      );

      await tx.vehicleRegionConfig.deleteMany({
        where: { vehicleId: existing.id },
      });

      if (configs.length > 0) {
        await tx.vehicleRegionConfig.createMany({
          data: configs.map((rc) => ({
            id: newEntityId(),
            vehicleId: existing.id,
            regionCode: rc.regionCode,
            cityCode: (rc.cityCode ?? CAPITAL_CITY_CODES[rc.regionCode])
              .trim()
              .toLowerCase(),
            currencyCode:
              rc.currencyCode ?? REGIONS[rc.regionCode].currency.code,
            pricingConfigured: rc.pricingConfigured === true,
            active: rc.active !== false,
            rate: Number(rc.rate),
            additionalRate: Number(rc.additional_rate ?? 0),
            buffer: Math.round(Number(rc.buffer)),
            window: Math.round(Number(rc.window)),
            capacity: Math.round(Number(rc.capacity)),
            occupancy: Math.round(Number(rc.occupancy)),
            minOccupancy: Math.round(Number(rc.min_occupancy)),
            minimumCharge: Number(rc.minimum_charge ?? 0),
            vehicleTypeNum: Math.round(Number(rc.vehicle_type ?? 0)),
            tripTypeNum: Math.round(Number(rc.trip_type ?? 0)),
            sortOrder: Math.round(Number(rc.sortOrder ?? 0)),
          })),
        });
      }
    }

    await tx.vehicle.update({
      where: { id: existing.id },
      data,
    });

    return tx.vehicle.findUniqueOrThrow({
      where: { id: existing.id },
      include: { regionConfigs: true },
    });
  });

  return mapVehicleToDto(row);
}

// ---------------------------------------------------------------------------
// StationDataset & StationSuggestion DTO Mappers & Version Allocator
// ---------------------------------------------------------------------------

export function mapStationDatasetToDto(
  ds: StationDataset,
  opts?: { includeNormalized?: boolean },
) {
  return {
    _id: ds.id,
    id: ds.id,
    regionCode: ds.regionCode,
    cityCode: ds.cityCode,
    version: ds.version,
    status: ds.status,
    file: {
      originalName: ds.fileOriginalName,
      contentType: ds.fileContentType,
      size: ds.fileSize,
      checksumSha256: ds.fileChecksumSha256,
      storageKey: ds.fileStorageKey,
    },
    uploadedBy: ds.uploadedById,
    uploadedAt: ds.uploadedAt,
    validatedAt: ds.validatedAt,
    publishedAt: ds.publishedAt,
    publishedBy: ds.publishedById,
    stationCount: ds.stationCount,
    validCount: ds.validCount,
    invalidCount: ds.invalidCount,
    newCount: ds.newCount,
    updatedCount: ds.updatedCount,
    removedCount: ds.removedCount,
    unchangedCount: ds.unchangedCount,
    errors: Array.isArray(ds.errors) ? ds.errors : [],
    warnings: Array.isArray(ds.warnings) ? ds.warnings : [],
    ...(opts?.includeNormalized
      ? {
          normalizedStations: Array.isArray(ds.normalizedStations)
            ? ds.normalizedStations
            : [],
        }
      : {}),
    createdAt: ds.createdAt,
    updatedAt: ds.updatedAt,
  };
}

export async function nextStationDatasetVersion(
  regionCode: RegionCode,
  cityCode: string,
  tx?: TxClient,
): Promise<number> {
  const client = tx ?? prisma;
  const agg = await client.stationDataset.aggregate({
    where: { regionCode, cityCode },
    _max: { version: true },
  });
  return (agg._max.version ?? 0) + 1;
}

export async function nextStationObjectIdForCity(
  regionCode: RegionCode,
  cityCode: string,
  tx?: TxClient,
): Promise<number> {
  const client = tx ?? prisma;
  const agg = await client.station.aggregate({
    where: { regionCode, cityCode },
    _max: { objectId: true },
  });
  return (agg._max.objectId ?? 0) + 1;
}

export function mapStationSuggestionToDto(row: StationSuggestion) {
  const requester =
    row.requesterSnapshot && typeof row.requesterSnapshot === "object"
      ? (row.requesterSnapshot as {
          userNumber?: number;
          name?: string;
          email?: string;
          phone?: string;
        })
      : {};
  const targetLocation =
    row.targetLocation && typeof row.targetLocation === "object"
      ? (row.targetLocation as { address: string; lat: number; lng: number })
      : { address: "", lat: 0, lng: 0 };
  const suggestedPoint =
    row.suggestedPoint && typeof row.suggestedPoint === "object"
      ? (row.suggestedPoint as { lat: number; lng: number })
      : { lat: 0, lng: 0 };

  return {
    _id: row.id,
    id: row.id,
    requestNumber: row.requestNumber,
    requesterId: row.requesterId,
    requester: {
      userNumber: requester.userNumber ?? 0,
      name: requester.name ?? "",
      email: requester.email ?? "",
      phone: requester.phone ?? "",
    },
    regionCode: row.regionCode,
    cityCode: row.cityCode,
    locationType: row.locationType,
    targetLocation,
    suggestedPoint,
    zoneName: row.zoneName,
    description: row.description,
    status: row.status,
    reviewedBy: row.reviewedById,
    reviewedAt: row.reviewedAt,
    rejectionReason: row.rejectionReason,
    stationId: row.stationId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
