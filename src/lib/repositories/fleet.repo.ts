import "server-only";
import type {
  FleetVehicleStatus,
  ProviderContractStatus,
  ProviderDriverStatus,
  ProviderShiftStatus,
} from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { appendTenantAuditLog, listTenantAuditLogs } from "@/lib/b2b/audit";
import {
  requireFleetProviderPermission,
  type B2bActorContext,
  type FleetProviderRole,
} from "@/lib/b2b/rbac";
import {
  getProviderWalletSummary,
  listProviderPayoutRequests,
  listProviderWalletTransactions,
} from "@/lib/repositories/fleet-finance.repo";
import type {
  FleetDriver as UiFleetDriver,
  FleetVehicle as UiFleetVehicle,
  Trip as UiTrip,
} from "@/components/b2b/mockData";
import type { B2bProviderLivePortalPayload } from "@/types/b2b";

const VALID_PROVIDER_ROLES = new Set<FleetProviderRole>([
  "provider_admin",
  "hr",
  "accountant",
  "auditor",
  "operations",
  "manager",
  "driver",
]);

export function isValidFleetProviderRole(
  role: unknown,
): role is FleetProviderRole {
  return (
    typeof role === "string" &&
    VALID_PROVIDER_ROLES.has(role as FleetProviderRole)
  );
}

const UI_VEHICLE_STATUS: Record<FleetVehicleStatus, UiFleetVehicle["status"]> =
  {
    available: "Available",
    on_trip: "On trip",
    maintenance: "Maintenance",
    inactive: "Inactive",
  };

const DB_VEHICLE_STATUS: Record<string, FleetVehicleStatus> = {
  available: "available",
  "on trip": "on_trip",
  on_trip: "on_trip",
  maintenance: "maintenance",
  inactive: "inactive",
};

const UI_DRIVER_STATUS: Record<ProviderDriverStatus, UiFleetDriver["status"]> =
  {
    online: "Online",
    on_trip: "On trip",
    offline: "Offline",
    suspended: "Offline",
  };

const DB_DRIVER_STATUS: Record<string, ProviderDriverStatus> = {
  online: "online",
  "on trip": "on_trip",
  on_trip: "on_trip",
  offline: "offline",
  suspended: "suspended",
};

export function parseVehicleStatus(raw?: string): FleetVehicleStatus {
  if (!raw) return "available";
  return DB_VEHICLE_STATUS[raw.trim().toLowerCase()] ?? "available";
}

export function parseDriverStatus(raw?: string): ProviderDriverStatus {
  if (!raw) return "offline";
  return DB_DRIVER_STATUS[raw.trim().toLowerCase()] ?? "offline";
}

export function isDriverDocumentCompliant(input: {
  licenseExpiry?: Date | null;
  nationalIdExpiry?: Date | null;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  if (input.licenseExpiry && input.licenseExpiry.getTime() < now.getTime()) {
    return false;
  }
  if (
    input.nationalIdExpiry &&
    input.nationalIdExpiry.getTime() < now.getTime()
  ) {
    return false;
  }
  return true;
}

export async function resolveFleetProvider(slugOrId?: string | null) {
  if (slugOrId) {
    return prisma.fleetProvider.findFirst({
      where: { active: true, OR: [{ id: slugOrId }, { slug: slugOrId }] },
    });
  }
  return prisma.fleetProvider.findFirst({
    where: { active: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function listProviderShifts(providerId: string) {
  const rows = await prisma.providerShift.findMany({
    where: { providerId },
    include: { _count: { select: { drivers: true } } },
    orderBy: { startTime: "asc" },
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    nameAr: s.nameAr || s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    coverageZone: s.coverageZone,
    targetDrivers: s.targetDrivers,
    assignedDriversCount: s._count.drivers,
    status: s.status,
  }));
}

export async function upsertProviderShift(
  providerId: string,
  input: {
    name: string;
    nameAr?: string;
    startTime: string;
    endTime: string;
    coverageZone?: string;
    targetDrivers?: number;
    status?: ProviderShiftStatus;
  },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
) {
  const name = input.name.trim();
  return prisma.$transaction(async (tx) => {
    const saved = await tx.providerShift.upsert({
      where: { providerId_name: { providerId, name } },
      create: {
        id: newEntityId(),
        providerId,
        name,
        nameAr: input.nameAr?.trim() ?? "",
        startTime: input.startTime,
        endTime: input.endTime,
        coverageZone: input.coverageZone?.trim() ?? "",
        targetDrivers: Math.max(1, Math.trunc(input.targetDrivers ?? 1)),
        status: input.status ?? "planned",
      },
      update: {
        ...(input.nameAr !== undefined ? { nameAr: input.nameAr.trim() } : {}),
        startTime: input.startTime,
        endTime: input.endTime,
        ...(input.coverageZone !== undefined
          ? { coverageZone: input.coverageZone.trim() }
          : {}),
        ...(input.targetDrivers !== undefined
          ? { targetDrivers: Math.max(1, Math.trunc(input.targetDrivers)) }
          : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: providerId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "provider_shift.upserted",
      entityType: "provider_shift",
      entityId: saved.id,
      after: {
        name: saved.name,
        window: `${saved.startTime}-${saved.endTime}`,
        status: saved.status,
      },
    });
    return saved;
  });
}

export async function listProviderDrivers(
  providerId: string,
): Promise<Array<UiFleetDriver & { dbId: string; compliant: boolean }>> {
  const rows = await prisma.providerDriver.findMany({
    where: { providerId },
    include: { shift: true },
    orderBy: { driverCode: "asc" },
  });
  return rows.map((d) => ({
    dbId: d.id,
    id: d.driverCode,
    name: d.name,
    phone: d.phone,
    email: d.email ?? "",
    licenseNumber: d.licenseNumber,
    licenseExpiry: d.licenseExpiry
      ? d.licenseExpiry.toISOString().slice(0, 10)
      : "",
    status: UI_DRIVER_STATUS[d.status],
    shift: (d.shift?.name ?? "Morning core") as UiFleetDriver["shift"],
    rating: Number(d.rating.toFixed(2)),
    completedTrips: d.completedTrips,
    compliant: d.compliant,
  }));
}

export async function upsertProviderDriver(
  providerId: string,
  input: {
    driverCode: string;
    name: string;
    nameAr?: string;
    phone: string;
    email?: string | null;
    licenseNumber: string;
    licenseExpiry?: string | null;
    nationalIdExpiry?: string | null;
    status?: string;
    shiftName?: string;
    rating?: number;
  },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
) {
  const driverCode = input.driverCode.trim();
  const licenseExpiry = input.licenseExpiry
    ? new Date(input.licenseExpiry)
    : null;
  const nationalIdExpiry = input.nationalIdExpiry
    ? new Date(input.nationalIdExpiry)
    : null;
  const compliant = isDriverDocumentCompliant({
    licenseExpiry,
    nationalIdExpiry,
  });

  return prisma.$transaction(async (tx) => {
    const shift = input.shiftName
      ? await tx.providerShift.findUnique({
          where: {
            providerId_name: { providerId, name: input.shiftName.trim() },
          },
          select: { id: true },
        })
      : null;

    const status = input.status ? parseDriverStatus(input.status) : undefined;
    const saved = await tx.providerDriver.upsert({
      where: { providerId_driverCode: { providerId, driverCode } },
      create: {
        id: newEntityId(),
        providerId,
        driverCode,
        name: input.name.trim(),
        nameAr: input.nameAr?.trim() ?? "",
        phone: input.phone.trim(),
        email: input.email?.trim() || null,
        licenseNumber: input.licenseNumber.trim(),
        licenseExpiry,
        nationalIdExpiry,
        status: status ?? "offline",
        shiftId: shift?.id ?? null,
        rating: input.rating ?? 5.0,
        compliant,
      },
      update: {
        name: input.name.trim(),
        ...(input.nameAr !== undefined ? { nameAr: input.nameAr.trim() } : {}),
        phone: input.phone.trim(),
        ...(input.email !== undefined
          ? { email: input.email?.trim() || null }
          : {}),
        licenseNumber: input.licenseNumber.trim(),
        ...(input.licenseExpiry !== undefined ? { licenseExpiry } : {}),
        ...(input.nationalIdExpiry !== undefined ? { nationalIdExpiry } : {}),
        ...(status ? { status } : {}),
        ...(shift ? { shiftId: shift.id } : {}),
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        compliant,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: providerId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "provider_driver.upserted",
      entityType: "provider_driver",
      entityId: saved.id,
      after: {
        driverCode: saved.driverCode,
        name: saved.name,
        status: saved.status,
        compliant: saved.compliant,
      },
    });
    return saved;
  });
}

export async function listFleetVehicles(
  providerId: string,
): Promise<Array<UiFleetVehicle & { dbId: string; vehicleTypeKey: string }>> {
  const rows = await prisma.fleetVehicle.findMany({
    where: { providerId },
    include: { assignedDriver: { select: { driverCode: true } } },
    orderBy: { vehicleCode: "asc" },
  });
  return rows.map((v) => ({
    dbId: v.id,
    id: v.vehicleCode,
    plate: v.plate,
    category: (["Sedan", "SUV", "Van", "Shared"].includes(v.category)
      ? v.category
      : "Sedan") as UiFleetVehicle["category"],
    vehicleTypeKey: v.vehicleTypeKey,
    manufacturer: v.manufacturer,
    model: v.model,
    color: v.color,
    year: v.year,
    capacity: v.capacity,
    fuel: (["Petrol", "Hybrid", "Electric", "Diesel"].includes(v.fuel)
      ? v.fuel
      : "Petrol") as UiFleetVehicle["fuel"],
    transmission: (v.transmission === "Manual"
      ? "Manual"
      : "Automatic") as UiFleetVehicle["transmission"],
    status: UI_VEHICLE_STATUS[v.status],
    driverId: v.assignedDriver?.driverCode ?? "",
    registrationExpiry: v.registrationExpiry
      ? v.registrationExpiry.toISOString().slice(0, 10)
      : "",
    insuranceExpiry: v.insuranceExpiry
      ? v.insuranceExpiry.toISOString().slice(0, 10)
      : "",
  }));
}

export async function upsertFleetVehicle(
  providerId: string,
  input: {
    vehicleCode: string;
    plate: string;
    category?: string;
    vehicleTypeKey?: string;
    manufacturer: string;
    model: string;
    color?: string;
    year: number;
    capacity?: number;
    fuel?: string;
    transmission?: string;
    status?: string;
    assignedDriverCodeOrId?: string | null;
    registrationExpiry?: string | null;
    insuranceExpiry?: string | null;
  },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
) {
  const vehicleCode = input.vehicleCode.trim();
  const plate = input.plate.trim();

  return prisma.$transaction(async (tx) => {
    let assignedDriverId: string | null | undefined = undefined;
    if (input.assignedDriverCodeOrId !== undefined) {
      if (!input.assignedDriverCodeOrId) {
        assignedDriverId = null;
      } else {
        const drv = await tx.providerDriver.findFirst({
          where: {
            providerId,
            OR: [
              { id: input.assignedDriverCodeOrId },
              { driverCode: input.assignedDriverCodeOrId },
            ],
          },
          select: { id: true },
        });
        assignedDriverId = drv?.id ?? null;
      }
    }

    const status = input.status ? parseVehicleStatus(input.status) : undefined;
    const registrationExpiry = input.registrationExpiry
      ? new Date(input.registrationExpiry)
      : null;
    const insuranceExpiry = input.insuranceExpiry
      ? new Date(input.insuranceExpiry)
      : null;

    const saved = await tx.fleetVehicle.upsert({
      where: { providerId_vehicleCode: { providerId, vehicleCode } },
      create: {
        id: newEntityId(),
        providerId,
        vehicleCode,
        plate,
        category: input.category?.trim() || "Sedan",
        vehicleTypeKey: input.vehicleTypeKey?.trim() || "private_car",
        manufacturer: input.manufacturer.trim(),
        model: input.model.trim(),
        color: input.color?.trim() ?? "",
        year: Math.trunc(input.year),
        capacity: Math.max(1, Math.trunc(input.capacity ?? 4)),
        fuel: input.fuel?.trim() || "Petrol",
        transmission: input.transmission?.trim() || "Automatic",
        status: status ?? "available",
        assignedDriverId: assignedDriverId ?? null,
        registrationExpiry,
        insuranceExpiry,
      },
      update: {
        plate,
        ...(input.category ? { category: input.category.trim() } : {}),
        ...(input.vehicleTypeKey
          ? { vehicleTypeKey: input.vehicleTypeKey.trim() }
          : {}),
        manufacturer: input.manufacturer.trim(),
        model: input.model.trim(),
        ...(input.color !== undefined ? { color: input.color.trim() } : {}),
        year: Math.trunc(input.year),
        ...(input.capacity !== undefined
          ? { capacity: Math.max(1, Math.trunc(input.capacity)) }
          : {}),
        ...(input.fuel ? { fuel: input.fuel.trim() } : {}),
        ...(input.transmission
          ? { transmission: input.transmission.trim() }
          : {}),
        ...(status ? { status } : {}),
        ...(assignedDriverId !== undefined ? { assignedDriverId } : {}),
        ...(input.registrationExpiry !== undefined
          ? { registrationExpiry }
          : {}),
        ...(input.insuranceExpiry !== undefined ? { insuranceExpiry } : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: providerId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "fleet_vehicle.upserted",
      entityType: "fleet_vehicle",
      entityId: saved.id,
      after: {
        vehicleCode: saved.vehicleCode,
        plate: saved.plate,
        status: saved.status,
        capacity: saved.capacity,
      },
    });
    return saved;
  });
}

export async function listProviderContracts(providerId: string) {
  const rows = await prisma.providerContract.findMany({
    where: { providerId },
    orderBy: { startDate: "desc" },
  });
  return rows.map((c) => ({
    id: c.id,
    contractNumber: c.contractNumber,
    currencyCode: c.currencyCode,
    status: c.status,
    startDate: c.startDate.toISOString().slice(0, 10),
    endDate: c.endDate.toISOString().slice(0, 10),
    contractValue: fromMinor(c.contractValueMinor),
    commissionBps: c.commissionBps,
    commissionPct: Number((c.commissionBps / 100).toFixed(2)),
    perKmRate: fromMinor(c.perKmRateMinor),
    baseFare: fromMinor(c.baseFareMinor),
    slaOnTimeTargetPct: c.slaOnTimeTargetPct,
  }));
}

export async function upsertProviderContract(
  providerId: string,
  input: {
    contractNumber: string;
    status?: ProviderContractStatus;
    startDate: string;
    endDate: string;
    contractValue: number;
    commissionBps?: number;
    perKmRate?: number;
    baseFare?: number;
    slaOnTimeTargetPct?: number;
  },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
) {
  const contractNumber = input.contractNumber.trim();
  const commissionBps = Math.min(
    10000,
    Math.max(0, Math.trunc(input.commissionBps ?? 1500)),
  );

  return prisma.$transaction(async (tx) => {
    const provider = await tx.fleetProvider.findUniqueOrThrow({
      where: { id: providerId },
      select: { currencyCode: true },
    });

    const saved = await tx.providerContract.upsert({
      where: {
        providerId_contractNumber: { providerId, contractNumber },
      },
      create: {
        id: newEntityId(),
        providerId,
        contractNumber,
        currencyCode: provider.currencyCode,
        status: input.status ?? "active",
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
        contractValueMinor: toMinor(Math.max(0, input.contractValue)),
        commissionBps,
        perKmRateMinor: toMinor(Math.max(0, input.perKmRate ?? 0)),
        baseFareMinor: toMinor(Math.max(0, input.baseFare ?? 0)),
        slaOnTimeTargetPct: input.slaOnTimeTargetPct ?? 95.0,
      },
      update: {
        ...(input.status ? { status: input.status } : {}),
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
        contractValueMinor: toMinor(Math.max(0, input.contractValue)),
        commissionBps,
        ...(input.perKmRate !== undefined
          ? { perKmRateMinor: toMinor(Math.max(0, input.perKmRate)) }
          : {}),
        ...(input.baseFare !== undefined
          ? { baseFareMinor: toMinor(Math.max(0, input.baseFare)) }
          : {}),
        ...(input.slaOnTimeTargetPct !== undefined
          ? { slaOnTimeTargetPct: input.slaOnTimeTargetPct }
          : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: providerId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "provider_contract.upserted",
      entityType: "provider_contract",
      entityId: saved.id,
      after: {
        contractNumber: saved.contractNumber,
        status: saved.status,
        commissionBps: saved.commissionBps,
        contractValue: fromMinor(saved.contractValueMinor),
      },
    });
    return saved;
  });
}

export async function listProviderMembers(providerId: string) {
  const rows = await prisma.tenantMembership.findMany({
    where: { tenantType: "fleet_provider", tenantId: providerId },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((m) => ({
    id: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    phone: m.user.phone,
    role: m.role,
    status: m.status,
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function upsertProviderMember(input: {
  providerId: string;
  userId: string;
  role: FleetProviderRole;
  status?: "active" | "invited" | "suspended";
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  return prisma.$transaction(async (tx) => {
    const saved = await tx.tenantMembership.upsert({
      where: {
        userId_tenantType_tenantId: {
          userId: input.userId,
          tenantType: "fleet_provider",
          tenantId: input.providerId,
        },
      },
      create: {
        id: newEntityId(),
        userId: input.userId,
        tenantType: "fleet_provider",
        tenantId: input.providerId,
        role: input.role,
        status: input.status ?? "active",
        invitedByUserId: input.actor.userId,
      },
      update: {
        role: input.role,
        ...(input.status ? { status: input.status } : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: input.providerId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "provider_member.upserted",
      entityType: "tenant_membership",
      entityId: saved.id,
      after: { userId: saved.userId, role: saved.role, status: saved.status },
    });
    return saved;
  });
}

function mapProviderTripStatus(status: string): UiTrip["status"] {
  if (status === "completed") return "completed";
  if (status === "cancelled" || status === "no_show") return "cancelled";
  if (status === "in_progress" || status === "driver_arrived") return "ongoing";
  return "scheduled";
}

export async function listProviderTrips(
  providerId: string,
  take = 100,
): Promise<UiTrip[]> {
  const rows = await prisma.trip.findMany({
    where: { fleetProviderId: providerId },
    include: {
      employeeProfile: { select: { name: true, nameAr: true } },
      fleetVehicle: {
        select: { manufacturer: true, model: true, plate: true },
      },
    },
    orderBy: [{ date: "desc" }, { pickupTime: "desc" }],
    take: Math.min(Math.max(take, 1), 500),
  });

  return rows.map((t) => {
    const assigned = (t.assignedDriver ?? null) as {
      name?: string;
      vehicle?: string;
    } | null;
    const passenger = t.employeeProfile?.name ?? "Passenger";
    const passengerAr = t.employeeProfile?.nameAr || passenger;
    const vehicleLabel = t.fleetVehicle
      ? `${t.fleetVehicle.manufacturer} ${t.fleetVehicle.model} · ${t.fleetVehicle.plate}`
      : (assigned?.vehicle ?? t.vehicleType);
    return {
      id: `TRP-${t.tripNumber}`,
      employee: passenger,
      employeeAr: passengerAr,
      driver: assigned?.name ?? "Assigned",
      vehicle: vehicleLabel,
      pickup: t.pickupAddress,
      pickupAr: t.pickupAddress,
      dropoff: t.dropoffAddress,
      dropoffAr: t.dropoffAddress,
      status: mapProviderTripStatus(t.status),
      fare: fromMinor(t.priceMinor),
      time: t.pickupTime,
      distance: `${t.distanceKm.toFixed(1)} km`,
      pickupCoordinates: { lat: t.pickupLat, lng: t.pickupLng },
      dropoffCoordinates: { lat: t.dropoffLat, lng: t.dropoffLng },
    };
  });
}

/**
 * Loads live Fleet Provider inventory, drivers, shifts, contracts, provider wallet,
 * payout requests, members, and audit logs for authorized provider or platform actors.
 * Falls back cleanly to `{}` for unauthenticated demo visitors.
 */
export async function loadProviderPortalSnapshot(
  providerSlugOrId?: string | null,
): Promise<{
  liveProvider?: B2bProviderLivePortalPayload;
  liveProviderTrips?: UiTrip[];
}> {
  const auth = await requireFleetProviderPermission({
    permission: "provider:read",
    providerIdOrSlug: providerSlugOrId,
  });
  if (!auth.authorized) return {};

  const providerId = auth.provider.id;
  const perms = auth.actor.permissions;

  const [
    vehicles,
    drivers,
    shifts,
    contracts,
    wallet,
    walletTransactions,
    payoutRequests,
    members,
    auditLogs,
    providerTrips,
  ] = await Promise.all([
    perms.has("fleet:read")
      ? listFleetVehicles(providerId)
      : Promise.resolve([]),
    perms.has("drivers:read")
      ? listProviderDrivers(providerId)
      : Promise.resolve([]),
    perms.has("shifts:read")
      ? listProviderShifts(providerId)
      : Promise.resolve([]),
    perms.has("contracts:read")
      ? listProviderContracts(providerId)
      : Promise.resolve([]),
    perms.has("wallet:read")
      ? getProviderWalletSummary(providerId)
      : Promise.resolve(null),
    perms.has("wallet:read")
      ? listProviderWalletTransactions(providerId, 40)
      : Promise.resolve([]),
    perms.has("wallet:read")
      ? listProviderPayoutRequests(providerId)
      : Promise.resolve([]),
    perms.has("members:read")
      ? listProviderMembers(providerId)
      : Promise.resolve([]),
    perms.has("audit:read")
      ? listTenantAuditLogs({
          tenantType: "fleet_provider",
          tenantId: providerId,
          take: 40,
        })
      : Promise.resolve([]),
    perms.has("trips:read")
      ? listProviderTrips(providerId, 100)
      : Promise.resolve([]),
  ]);

  const liveProvider: B2bProviderLivePortalPayload = {
    provider: {
      id: auth.provider.id,
      slug: auth.provider.slug,
      name: auth.provider.name,
      nameAr: auth.provider.nameAr,
      regionCode: auth.provider.regionCode,
      cityCode: auth.provider.cityCode,
      currencyCode: auth.provider.currencyCode,
    },
    capabilities: {
      role: auth.actor.tenantRole,
      isPlatformOverride: auth.actor.isPlatformOverride,
      canManageFleet: perms.has("fleet:write"),
      canManageDrivers: perms.has("drivers:write"),
      canManageShifts: perms.has("shifts:write"),
      canManageContracts: perms.has("contracts:write"),
      canRequestPayout: perms.has("wallet:write"),
      canReviewPayout: perms.has("contracts:write"),
      canManageMembers: perms.has("members:write"),
      canExportReports: perms.has("reports:export"),
      canReadAudit: perms.has("audit:read"),
    },
    vehicles,
    drivers,
    shifts,
    contracts,
    wallet,
    walletTransactions,
    payoutRequests,
    members,
    auditLogs: auditLogs.map((a) => ({
      id: a.id,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      actorUserId: a.actorUserId,
      actorRole: a.actorRole,
      reason: a.reason,
      createdAt: a.createdAt.toISOString(),
    })),
  };

  return {
    liveProvider,
    liveProviderTrips: providerTrips.length ? providerTrips : undefined,
  };
}
