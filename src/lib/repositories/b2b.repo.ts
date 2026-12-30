import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { appendTenantAuditLog, listTenantAuditLogs } from "@/lib/b2b/audit";
import {
  requireClientOrgPermission,
  type B2bActorContext,
  type ClientOrgRole,
} from "@/lib/b2b/rbac";
import {
  getOrgWalletSummary,
  listOrgWalletTransactions,
  listPurchaseOrders,
} from "@/lib/repositories/b2b-finance.repo";
import type { Employee, Trip } from "@/components/b2b/mockData";
import type {
  B2bComplaintDto,
  B2bDepartmentDto,
  B2bLivePortalPayload,
  B2bOrgPolicyConfig,
  B2bPackageDto,
} from "@/types/b2b";

/** UI-shaped B2B DTOs (match `src/components/b2b/mockData.ts` types). */

const profileInclude = {
  department: true,
  role: { include: { defaultPackage: true } },
  overridePackage: true,
  allowancePeriods: { orderBy: { periodStart: "desc" }, take: 1 },
} satisfies Prisma.EmployeeProfileInclude;

type ProfileRow = Prisma.EmployeeProfileGetPayload<{
  include: typeof profileInclude;
}>;

function monthRange(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

export function mapEmployeeToDto(row: ProfileRow): Employee {
  const pkg = row.overridePackage ?? row.role?.defaultPackage ?? null;
  const period = row.allowancePeriods[0] ?? null;
  const budget = period
    ? fromMinor(period.budgetLimitMinor)
    : pkg
      ? fromMinor(pkg.monthlyBudgetMinor)
      : 0;
  return {
    id: row.employeeCode,
    name: row.name,
    nameAr: row.nameAr || row.name,
    department: row.department?.name ?? "",
    departmentAr: row.department?.nameAr || row.department?.name || "",
    phone: row.phone,
    budget,
    spent: period ? fromMinor(period.budgetSpentMinor) : 0,
    reserved: period ? fromMinor(period.budgetReservedMinor) : 0,
    eligible: row.eligible,
    category: pkg?.name ?? "Standard",
    dailyTripLimit: pkg?.dailyTripLimit ?? undefined,
    eligibilityStartDate: row.eligibilityStartDate
      ? row.eligibilityStartDate.toISOString().slice(0, 10)
      : undefined,
    allowedCategories: pkg?.allowedVehicleKeys ?? [],
    allowScheduledBookings: pkg?.allowScheduled ?? true,
    allowAirportTrips: pkg?.allowAirport ?? false,
  };
}

export async function listOrganizations() {
  return prisma.organization.findMany({
    where: { active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, slug: true, name: true, nameAr: true, currencyCode: true },
  });
}

export async function listEmployees(organizationId: string): Promise<Employee[]> {
  const rows = await prisma.employeeProfile.findMany({
    where: { organizationId },
    include: profileInclude,
    orderBy: { employeeCode: "asc" },
  });
  return rows.map(mapEmployeeToDto);
}

export async function findEmployeeRow(organizationId: string, idOrCode: string) {
  return prisma.employeeProfile.findFirst({
    where: {
      organizationId,
      OR: [{ id: idOrCode }, { employeeCode: idOrCode }],
    },
    include: profileInclude,
  });
}

export interface EmployeeInput {
  employeeCode?: string;
  name?: string;
  nameAr?: string;
  phone?: string;
  department?: string;
  departmentAr?: string;
  eligible?: boolean;
  eligibilityStartDate?: string | null;
  budget?: number;
  packageName?: string;
}

async function resolveDepartmentId(
  tx: Prisma.TransactionClient,
  organizationId: string,
  name?: string,
  nameAr?: string,
) {
  if (!name) return undefined;
  const dep = await tx.organizationDepartment.upsert({
    where: { organizationId_name: { organizationId, name } },
    create: { id: newEntityId(), organizationId, name, nameAr: nameAr ?? "" },
    update: nameAr ? { nameAr } : {},
  });
  return dep.id;
}

async function setCurrentBudget(
  tx: Prisma.TransactionClient,
  profileId: string,
  budget: number,
  kmLimit = 0,
) {
  const { start, end } = monthRange();
  await tx.employeeAllowancePeriod.upsert({
    where: {
      employeeProfileId_periodStart: {
        employeeProfileId: profileId,
        periodStart: start,
      },
    },
    create: {
      id: newEntityId(),
      employeeProfileId: profileId,
      periodStart: start,
      periodEnd: end,
      budgetLimitMinor: toMinor(budget),
      kmLimit,
    },
    update: { budgetLimitMinor: toMinor(budget) },
  });
}

export async function createEmployee(
  organizationId: string,
  input: EmployeeInput & { employeeCode: string; name: string; phone: string },
  actor?: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
): Promise<Employee> {
  const profileId = await prisma.$transaction(async (tx) => {
    const departmentId = await resolveDepartmentId(
      tx,
      organizationId,
      input.department,
      input.departmentAr,
    );
    const pkg = input.packageName
      ? await tx.b2bPackage.findUnique({
          where: {
            organizationId_name: { organizationId, name: input.packageName },
          },
        })
      : null;
    const created = await tx.employeeProfile.create({
      data: {
        id: newEntityId(),
        organizationId,
        employeeCode: input.employeeCode,
        name: input.name,
        nameAr: input.nameAr ?? "",
        phone: input.phone,
        departmentId,
        overridePackageId: pkg?.id,
        eligible: input.eligible ?? true,
        eligibilityStartDate: input.eligibilityStartDate
          ? new Date(input.eligibilityStartDate)
          : null,
      },
    });
    if (typeof input.budget === "number") {
      await setCurrentBudget(tx, created.id, input.budget);
    }
    if (actor) {
      await appendTenantAuditLog(tx, {
        tenantType: "client_org",
        tenantId: organizationId,
        actorUserId: actor.userId,
        actorRole: actor.tenantRole,
        isPlatformOverride: actor.isPlatformOverride,
        action: "employee.created",
        entityType: "employee_profile",
        entityId: created.id,
        after: {
          employeeCode: created.employeeCode,
          name: created.name,
          phone: created.phone,
          eligible: created.eligible,
          budget: input.budget,
        },
      });
    }
    return created.id;
  });
  const row = await findEmployeeRow(organizationId, profileId);
  return mapEmployeeToDto(row!);
}

export async function updateEmployee(
  organizationId: string,
  idOrCode: string,
  input: EmployeeInput,
  actor?: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
): Promise<Employee | null> {
  const existing = await findEmployeeRow(organizationId, idOrCode);
  if (!existing) return null;
  const beforeDto = mapEmployeeToDto(existing);
  await prisma.$transaction(async (tx) => {
    const departmentId = await resolveDepartmentId(
      tx,
      organizationId,
      input.department,
      input.departmentAr,
    );
    const pkg = input.packageName
      ? await tx.b2bPackage.findUnique({
          where: {
            organizationId_name: { organizationId, name: input.packageName },
          },
        })
      : null;
    await tx.employeeProfile.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        nameAr: input.nameAr,
        phone: input.phone,
        eligible: input.eligible,
        ...(departmentId ? { departmentId } : {}),
        ...(pkg ? { overridePackageId: pkg.id } : {}),
        ...(input.eligibilityStartDate !== undefined
          ? {
              eligibilityStartDate: input.eligibilityStartDate
                ? new Date(input.eligibilityStartDate)
                : null,
            }
          : {}),
      },
    });
    if (typeof input.budget === "number") {
      await setCurrentBudget(tx, existing.id, input.budget);
    }
    if (actor) {
      await appendTenantAuditLog(tx, {
        tenantType: "client_org",
        tenantId: organizationId,
        actorUserId: actor.userId,
        actorRole: actor.tenantRole,
        isPlatformOverride: actor.isPlatformOverride,
        action: "employee.updated",
        entityType: "employee_profile",
        entityId: existing.id,
        before: beforeDto,
        after: input,
      });
    }
  });
  const row = await findEmployeeRow(organizationId, existing.id);
  return row ? mapEmployeeToDto(row) : null;
}

const UI_STATUS: Record<string, Trip["status"]> = {
  completed: "completed",
  active: "ongoing",
  ongoing: "ongoing",
  in_progress: "ongoing",
  submitted: "scheduled",
  confirmed: "scheduled",
  scheduled: "scheduled",
  cancelled: "cancelled",
  no_show: "cancelled",
  rejected: "cancelled",
  delayed: "delayed",
};

export async function listOrganizationTrips(
  organizationId: string,
  take = 200,
): Promise<Trip[]> {
  const rows = await prisma.trip.findMany({
    where: { organizationId },
    orderBy: [{ date: "desc" }, { pickupTime: "desc" }],
    take,
  });
  const profileIds = Array.from(
    new Set(rows.map((r) => r.employeeProfileId).filter(Boolean) as string[]),
  );
  const profiles = profileIds.length
    ? await prisma.employeeProfile.findMany({
        where: { id: { in: profileIds } },
        select: { id: true, name: true, nameAr: true },
      })
    : [];
  const byId = new Map(profiles.map((p) => [p.id, p]));

  return rows.map((r) => {
    const emp = r.employeeProfileId ? byId.get(r.employeeProfileId) : undefined;
    const driver = (r.assignedDriver ?? null) as {
      name?: string;
      vehicle?: string;
    } | null;
    return {
      id: `TRP-${r.tripNumber}`,
      employee: emp?.name ?? "—",
      employeeAr: emp?.nameAr || emp?.name || "—",
      driver: driver?.name ?? "—",
      vehicle: driver?.vehicle ?? "—",
      pickup: r.pickupAddress,
      pickupAr: r.pickupAddress,
      dropoff: r.dropoffAddress,
      dropoffAr: r.dropoffAddress,
      status: UI_STATUS[r.status] ?? "scheduled",
      fare: fromMinor(r.priceMinor),
      time: r.pickupTime,
      distance: `${r.distanceKm.toFixed(1)} km`,
      pickupCoordinates: { lat: r.pickupLat, lng: r.pickupLng },
      dropoffCoordinates: { lat: r.dropoffLat, lng: r.dropoffLng },
    };
  });
}

/** Resolves the org a request acts on: explicit slug/id, else the first active org. */
export async function resolveOrganization(slugOrId?: string | null) {
  if (slugOrId) {
    return prisma.organization.findFirst({
      where: { OR: [{ id: slugOrId }, { slug: slugOrId }], active: true },
    });
  }
  return prisma.organization.findFirst({
    where: { active: true },
    orderBy: { createdAt: "asc" },
  });
}

const VALID_CLIENT_ORG_ROLES = new Set<ClientOrgRole>([
  "org_admin",
  "hr",
  "accountant",
  "auditor",
  "operations",
  "manager",
  "employee",
]);

export function isValidClientOrgRole(role: unknown): role is ClientOrgRole {
  return (
    typeof role === "string" &&
    VALID_CLIENT_ORG_ROLES.has(role as ClientOrgRole)
  );
}

export async function listOrgMembers(organizationId: string) {
  const rows = await prisma.tenantMembership.findMany({
    where: { tenantType: "client_org", tenantId: organizationId },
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
    permissions: m.permissions,
    deniedPermissions: m.deniedPermissions,
    status: m.status,
    lastAccessedAt: m.lastAccessedAt,
    createdAt: m.createdAt,
  }));
}

export async function upsertOrgMember(input: {
  organizationId: string;
  userId: string;
  role: ClientOrgRole;
  permissions?: string[];
  deniedPermissions?: string[];
  status?: "active" | "invited" | "suspended";
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.tenantMembership.findUnique({
      where: {
        userId_tenantType_tenantId: {
          userId: input.userId,
          tenantType: "client_org",
          tenantId: input.organizationId,
        },
      },
    });

    const saved = await tx.tenantMembership.upsert({
      where: {
        userId_tenantType_tenantId: {
          userId: input.userId,
          tenantType: "client_org",
          tenantId: input.organizationId,
        },
      },
      create: {
        id: newEntityId(),
        userId: input.userId,
        tenantType: "client_org",
        tenantId: input.organizationId,
        role: input.role,
        permissions: input.permissions ?? [],
        deniedPermissions: input.deniedPermissions ?? [],
        status: input.status ?? "active",
        invitedByUserId: input.actor.userId,
      },
      update: {
        role: input.role,
        ...(input.permissions ? { permissions: input.permissions } : {}),
        ...(input.deniedPermissions
          ? { deniedPermissions: input.deniedPermissions }
          : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: input.organizationId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: existing ? "member.updated" : "member.added",
      entityType: "tenant_membership",
      entityId: saved.id,
      before: existing
        ? { role: existing.role, status: existing.status }
        : null,
      after: { userId: saved.userId, role: saved.role, status: saved.status },
    });

    return saved;
  });
}

export function normalizeOrgPolicyConfig(raw: unknown): B2bOrgPolicyConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    unusedAllowanceRollover: Boolean(obj.unusedAllowanceRollover ?? false),
    allowScheduleEditMinutesBeforePickup: Number.isFinite(
      Number(obj.allowScheduleEditMinutesBeforePickup),
    )
      ? Math.max(0, Number(obj.allowScheduleEditMinutesBeforePickup))
      : 60,
    requireManagerPoApproval: Boolean(obj.requireManagerPoApproval ?? true),
    allowAirportOverrideForLeadership: Boolean(
      obj.allowAirportOverrideForLeadership ?? true,
    ),
  };
}

export async function listDepartments(
  organizationId: string,
): Promise<B2bDepartmentDto[]> {
  const rows = await prisma.organizationDepartment.findMany({
    where: { organizationId },
    include: { _count: { select: { employees: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    nameAr: d.nameAr || d.name,
    employeeCount: d._count.employees,
  }));
}

export async function upsertDepartment(
  organizationId: string,
  input: { name: string; nameAr?: string },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
): Promise<B2bDepartmentDto> {
  const name = input.name.trim();
  const nameAr = (input.nameAr ?? "").trim();
  const saved = await prisma.$transaction(async (tx) => {
    const dep = await tx.organizationDepartment.upsert({
      where: { organizationId_name: { organizationId, name } },
      create: { id: newEntityId(), organizationId, name, nameAr },
      update: { ...(nameAr ? { nameAr } : {}) },
      include: { _count: { select: { employees: true } } },
    });
    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: organizationId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "department.upserted",
      entityType: "organization_department",
      entityId: dep.id,
      after: { name: dep.name, nameAr: dep.nameAr },
    });
    return dep;
  });
  return {
    id: saved.id,
    name: saved.name,
    nameAr: saved.nameAr || saved.name,
    employeeCount: saved._count.employees,
  };
}

export async function listPackages(
  organizationId: string,
): Promise<B2bPackageDto[]> {
  const rows = await prisma.b2bPackage.findMany({
    where: { organizationId },
    orderBy: { monthlyBudgetMinor: "desc" },
  });
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    nameAr: p.nameAr || p.name,
    monthlyBudget: fromMinor(p.monthlyBudgetMinor),
    monthlyKmLimit: p.monthlyKmLimit,
    dailyTripLimit: p.dailyTripLimit,
    allowedVehicleKeys: p.allowedVehicleKeys,
    allowScheduled: p.allowScheduled,
    allowAirport: p.allowAirport,
    active: p.active,
  }));
}

export async function upsertPackage(
  organizationId: string,
  input: {
    name: string;
    nameAr?: string;
    monthlyBudget: number;
    monthlyKmLimit?: number;
    dailyTripLimit?: number | null;
    allowedVehicleKeys?: string[];
    allowScheduled?: boolean;
    allowAirport?: boolean;
    active?: boolean;
  },
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
): Promise<B2bPackageDto> {
  const name = input.name.trim();
  const saved = await prisma.$transaction(async (tx) => {
    const pkg = await tx.b2bPackage.upsert({
      where: { organizationId_name: { organizationId, name } },
      create: {
        id: newEntityId(),
        organizationId,
        name,
        nameAr: (input.nameAr ?? "").trim(),
        monthlyBudgetMinor: toMinor(Math.max(0, input.monthlyBudget)),
        monthlyKmLimit: Math.max(0, Number(input.monthlyKmLimit ?? 0)),
        dailyTripLimit:
          input.dailyTripLimit === null || input.dailyTripLimit === undefined
            ? null
            : Math.max(1, Math.trunc(Number(input.dailyTripLimit))),
        allowedVehicleKeys: input.allowedVehicleKeys ?? ["taxi_shared"],
        allowScheduled: input.allowScheduled ?? true,
        allowAirport: input.allowAirport ?? false,
        active: input.active ?? true,
      },
      update: {
        ...(input.nameAr !== undefined ? { nameAr: input.nameAr.trim() } : {}),
        monthlyBudgetMinor: toMinor(Math.max(0, input.monthlyBudget)),
        ...(input.monthlyKmLimit !== undefined
          ? { monthlyKmLimit: Math.max(0, Number(input.monthlyKmLimit)) }
          : {}),
        ...(input.dailyTripLimit !== undefined
          ? {
              dailyTripLimit:
                input.dailyTripLimit === null
                  ? null
                  : Math.max(1, Math.trunc(Number(input.dailyTripLimit))),
            }
          : {}),
        ...(input.allowedVehicleKeys
          ? { allowedVehicleKeys: input.allowedVehicleKeys }
          : {}),
        ...(input.allowScheduled !== undefined
          ? { allowScheduled: input.allowScheduled }
          : {}),
        ...(input.allowAirport !== undefined
          ? { allowAirport: input.allowAirport }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: organizationId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "package.upserted",
      entityType: "b2b_package",
      entityId: pkg.id,
      after: {
        name: pkg.name,
        monthlyBudget: fromMinor(pkg.monthlyBudgetMinor),
        monthlyKmLimit: pkg.monthlyKmLimit,
        dailyTripLimit: pkg.dailyTripLimit,
        allowScheduled: pkg.allowScheduled,
        allowAirport: pkg.allowAirport,
      },
    });
    return pkg;
  });

  return {
    id: saved.id,
    name: saved.name,
    nameAr: saved.nameAr || saved.name,
    monthlyBudget: fromMinor(saved.monthlyBudgetMinor),
    monthlyKmLimit: saved.monthlyKmLimit,
    dailyTripLimit: saved.dailyTripLimit,
    allowedVehicleKeys: saved.allowedVehicleKeys,
    allowScheduled: saved.allowScheduled,
    allowAirport: saved.allowAirport,
    active: saved.active,
  };
}

export async function updateOrgSettings(
  organizationId: string,
  patch: Partial<B2bOrgPolicyConfig>,
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
): Promise<B2bOrgPolicyConfig> {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, policyConfig: true },
    });
    const before = normalizeOrgPolicyConfig(org.policyConfig);
    const next: B2bOrgPolicyConfig = {
      unusedAllowanceRollover:
        patch.unusedAllowanceRollover ?? before.unusedAllowanceRollover,
      allowScheduleEditMinutesBeforePickup:
        patch.allowScheduleEditMinutesBeforePickup !== undefined
          ? Math.max(0, Math.trunc(patch.allowScheduleEditMinutesBeforePickup))
          : before.allowScheduleEditMinutesBeforePickup,
      requireManagerPoApproval:
        patch.requireManagerPoApproval ?? before.requireManagerPoApproval,
      allowAirportOverrideForLeadership:
        patch.allowAirportOverrideForLeadership ??
        before.allowAirportOverrideForLeadership,
    };

    await tx.organization.update({
      where: { id: organizationId },
      data: { policyConfig: next as unknown as Prisma.InputJsonValue },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: organizationId,
      actorUserId: actor.userId,
      actorRole: actor.tenantRole,
      isPlatformOverride: actor.isPlatformOverride,
      action: "organization.policy_updated",
      entityType: "organization",
      entityId: organizationId,
      before,
      after: next,
    });
    return next;
  });
}

export async function listOrgComplaints(
  organizationId: string,
): Promise<B2bComplaintDto[]> {
  const orgTrips = await prisma.trip.findMany({
    where: { organizationId },
    select: { id: true, tripNumber: true, employeeProfileId: true },
    take: 500,
  });
  if (orgTrips.length === 0) return [];

  const tripIds = orgTrips.map((t) => t.id);
  const tripById = new Map(orgTrips.map((t) => [t.id, t]));
  const profileIds = Array.from(
    new Set(
      orgTrips.map((t) => t.employeeProfileId).filter(Boolean) as string[],
    ),
  );
  const [reports, incidentLinks, profiles] = await Promise.all([
    prisma.tripReport.findMany({
      where: { tripId: { in: tripIds } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.rideIncidentTrip.findMany({
      where: { tripId: { in: tripIds } },
      include: { incident: true },
      take: 100,
    }),
    profileIds.length
      ? prisma.employeeProfile.findMany({
          where: { id: { in: profileIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const empById = new Map(profiles.map((p) => [p.id, p.name]));

  const items: B2bComplaintDto[] = [];
  for (const r of reports) {
    const trip = tripById.get(r.tripId);
    const empName =
      trip?.employeeProfileId ? (empById.get(trip.employeeProfileId) ?? "—") : "—";
    items.push({
      id: r.id,
      ticketNumber: `RPT-${r.id.slice(-6).toUpperCase()}`,
      kind: "trip_report",
      tripNumber: trip?.tripNumber ?? null,
      subject: `${r.category.replace(/_/g, " ")} · ${r.description.slice(0, 60)}`,
      employeeName: empName,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    });
  }
  for (const link of incidentLinks) {
    const trip = tripById.get(link.tripId);
    const empName =
      trip?.employeeProfileId ? (empById.get(trip.employeeProfileId) ?? "—") : "—";
    items.push({
      id: link.incident.id,
      ticketNumber: `INC-${link.incident.id.slice(-6).toUpperCase()}`,
      kind: "ride_incident",
      tripNumber: trip?.tripNumber ?? null,
      subject: `Incident: ${link.incident.type.replace(/_/g, " ")}`,
      employeeName: empName,
      status: link.incident.status,
      createdAt: link.incident.createdAt.toISOString(),
    });
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return items;
}

export interface BulkEmployeeRowInput {
  employeeCode?: string;
  name?: string;
  nameAr?: string;
  phone?: string;
  department?: string;
  departmentAr?: string;
  packageName?: string;
  budget?: number;
  eligible?: boolean;
}

export async function bulkImportEmployees(
  organizationId: string,
  rawRows: BulkEmployeeRowInput[],
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">,
) {
  const seenCodes = new Set<string>();
  let duplicates = 0;
  const errors: Array<{ row: number; code: string; reason: string }> = [];
  const validRows: Array<
    Required<Pick<BulkEmployeeRowInput, "employeeCode" | "name" | "phone">> &
      BulkEmployeeRowInput
  > = [];

  rawRows.forEach((r, idx) => {
    const rowNo = idx + 2; // 1-based + header row
    const code = (r.employeeCode ?? "").trim();
    const name = (r.name ?? "").trim();
    const phone = (r.phone ?? "").trim();

    if (!code && !name && !phone) return;
    if (!code || !name || !phone) {
      errors.push({
        row: rowNo,
        code: code || "—",
        reason: "Missing required employeeCode, name, or phone",
      });
      return;
    }
    const upper = code.toUpperCase();
    if (seenCodes.has(upper)) {
      duplicates += 1;
      return;
    }
    seenCodes.add(upper);
    validRows.push({
      ...r,
      employeeCode: code,
      name,
      phone,
    });
  });

  let imported = 0;
  let updated = 0;

  if (validRows.length > 0) {
    await prisma.$transaction(async (tx) => {
      const pkgs = await tx.b2bPackage.findMany({
        where: { organizationId },
      });
      const pkgMap = new Map(pkgs.map((p) => [p.name.toLowerCase(), p]));

      for (const row of validRows) {
        const departmentId = await resolveDepartmentId(
          tx,
          organizationId,
          row.department?.trim(),
          row.departmentAr?.trim(),
        );
        const pkg = row.packageName
          ? pkgMap.get(row.packageName.trim().toLowerCase())
          : undefined;

        const existing = await tx.employeeProfile.findUnique({
          where: {
            organizationId_employeeCode: {
              organizationId,
              employeeCode: row.employeeCode,
            },
          },
          select: { id: true },
        });

        const profile = existing
          ? await tx.employeeProfile.update({
              where: { id: existing.id },
              data: {
                name: row.name,
                ...(row.nameAr ? { nameAr: row.nameAr.trim() } : {}),
                phone: row.phone,
                ...(departmentId ? { departmentId } : {}),
                ...(pkg ? { overridePackageId: pkg.id } : {}),
                ...(row.eligible !== undefined
                  ? { eligible: row.eligible }
                  : {}),
              },
            })
          : await tx.employeeProfile.create({
              data: {
                id: newEntityId(),
                organizationId,
                employeeCode: row.employeeCode,
                name: row.name,
                nameAr: row.nameAr?.trim() ?? "",
                phone: row.phone,
                departmentId,
                overridePackageId: pkg?.id,
                eligible: row.eligible ?? true,
              },
            });

        if (existing) updated += 1;
        else imported += 1;

        const effectiveBudget =
          typeof row.budget === "number" &&
          Number.isFinite(row.budget) &&
          row.budget >= 0
            ? row.budget
            : pkg
              ? fromMinor(pkg.monthlyBudgetMinor)
              : undefined;
        if (effectiveBudget !== undefined) {
          await setCurrentBudget(
            tx,
            profile.id,
            effectiveBudget,
            pkg?.monthlyKmLimit ?? 0,
          );
        }
      }

      await appendTenantAuditLog(tx, {
        tenantType: "client_org",
        tenantId: organizationId,
        actorUserId: actor.userId,
        actorRole: actor.tenantRole,
        isPlatformOverride: actor.isPlatformOverride,
        action: "employee.bulk_imported",
        entityType: "employee_profile",
        after: {
          imported,
          updated,
          duplicates,
          errorCount: errors.length,
        },
      });
    });
  }

  return {
    imported,
    updated,
    duplicates,
    errors,
    employees: await listEmployees(organizationId),
  };
}

/**
 * Loads live B2B employees, trips, and full Corporate Portal payload for authorized
 * corporate members or platform admins. Falls back cleanly for unauthenticated demo visitors.
 */
export async function loadB2bPortalSnapshot(orgSlugOrId?: string | null): Promise<{
  liveEmployees?: Employee[];
  liveTrips?: Trip[];
  livePortal?: B2bLivePortalPayload;
}> {
  const auth = await requireClientOrgPermission({
    permission: "org:read",
    orgIdOrSlug: orgSlugOrId,
  });
  if (!auth.authorized) return {};

  const orgId = auth.organization.id;
  const perms = auth.actor.permissions;

  const [
    orgRow,
    liveEmployees,
    liveTrips,
    wallet,
    walletTxs,
    purchaseOrders,
    members,
    packages,
    departments,
    complaints,
    auditLogs,
  ] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: orgId },
      select: { policyConfig: true },
    }),
    perms.has("employees:read") ? listEmployees(orgId) : Promise.resolve([]),
    perms.has("trips:read")
      ? listOrganizationTrips(orgId)
      : Promise.resolve([]),
    perms.has("wallet:read")
      ? getOrgWalletSummary(orgId)
      : Promise.resolve(null),
    perms.has("wallet:read")
      ? listOrgWalletTransactions(orgId, 40)
      : Promise.resolve([]),
    perms.has("po:read") ? listPurchaseOrders(orgId) : Promise.resolve([]),
    perms.has("members:read") ? listOrgMembers(orgId) : Promise.resolve([]),
    perms.has("packages:read") ? listPackages(orgId) : Promise.resolve([]),
    perms.has("departments:read")
      ? listDepartments(orgId)
      : Promise.resolve([]),
    perms.has("complaints:read")
      ? listOrgComplaints(orgId)
      : Promise.resolve([]),
    perms.has("audit:read")
      ? listTenantAuditLogs({
          tenantType: "client_org",
          tenantId: orgId,
          take: 40,
        })
      : Promise.resolve([]),
  ]);

  const livePortal: B2bLivePortalPayload = {
    organization: {
      id: auth.organization.id,
      slug: auth.organization.slug,
      name: auth.organization.name,
      nameAr: auth.organization.nameAr,
      regionCode: auth.organization.regionCode,
      cityCode: auth.organization.cityCode,
      currencyCode: auth.organization.currencyCode,
      policyConfig: normalizeOrgPolicyConfig(orgRow?.policyConfig),
    },
    capabilities: {
      role: auth.actor.tenantRole,
      isPlatformOverride: auth.actor.isPlatformOverride,
      canManageEmployees: perms.has("employees:write"),
      canManagePackages: perms.has("packages:write"),
      canManageSettings: perms.has("org:write"),
      canManageMembers: perms.has("members:write"),
      canCreatePo: perms.has("po:create"),
      canApprovePo: perms.has("po:approve"),
      canFundPo: perms.has("po:fund"),
      canExportReports: perms.has("reports:export"),
      canReadAudit: perms.has("audit:read"),
    },
    wallet,
    walletTransactions: walletTxs.map((t) => ({
      ...t,
      createdAt: t.createdAt.toISOString(),
    })),
    purchaseOrders: purchaseOrders.map((po) => ({
      id: po.id,
      organizationId: po.organizationId,
      poNumber: po.poNumber,
      currencyCode: po.currencyCode,
      amount: po.amount,
      title: po.title,
      description: po.description,
      billingReference: po.billingReference,
      status: po.status,
      requestedByUserId: po.requestedByUserId,
      approvedByUserId: po.approvedByUserId,
      approvedAt: po.approvedAt ? po.approvedAt.toISOString() : null,
      fundedByUserId: po.fundedByUserId,
      fundedAt: po.fundedAt ? po.fundedAt.toISOString() : null,
      walletTransactionId: po.walletTransactionId,
      createdAt: po.createdAt.toISOString(),
    })),
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      name: m.name,
      email: m.email,
      phone: m.phone,
      role: m.role,
      status: m.status,
      createdAt: m.createdAt.toISOString(),
    })),
    packages,
    departments,
    complaints,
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

  return { liveEmployees, liveTrips, livePortal };
}
