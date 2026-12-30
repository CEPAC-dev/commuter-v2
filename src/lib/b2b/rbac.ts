import "server-only";
import { NextResponse } from "next/server";
import type { CurrencyCode, RegionCode, TenantType } from "@prisma/client";
import { getSession, type SessionPayload } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";

export const PLATFORM_TENANT_ID = "commuter";

export interface B2bRegionProfile {
  regionCode: RegionCode;
  defaultCityCode: string;
  currencyCode: CurrencyCode;
  minorPerMajor: number;
}

/**
 * Multi-region B2B defaults.
 * EGY / EGP is the default, with first-class support for KSA / SAR and UAE / AED.
 */
export const DEFAULT_B2B_REGION: RegionCode = "EGY";
export const DEFAULT_B2B_CURRENCY: CurrencyCode = "EGP";

export const B2B_REGION_PROFILES: Record<RegionCode, B2bRegionProfile> = {
  EGY: {
    regionCode: "EGY",
    defaultCityCode: "cairo",
    currencyCode: "EGP",
    minorPerMajor: 100,
  },
  KSA: {
    regionCode: "KSA",
    defaultCityCode: "riyadh",
    currencyCode: "SAR",
    minorPerMajor: 100,
  },
  UAE: {
    regionCode: "UAE",
    defaultCityCode: "abu-dhabi",
    currencyCode: "AED",
    minorPerMajor: 100,
  },
};

export function resolveRegionProfile(regionCode?: RegionCode | string | null): B2bRegionProfile {
  if (regionCode === "KSA") return B2B_REGION_PROFILES.KSA;
  if (regionCode === "UAE") return B2B_REGION_PROFILES.UAE;
  return B2B_REGION_PROFILES.EGY;
}

export type ClientOrgRole =
  | "org_admin"
  | "hr"
  | "accountant"
  | "auditor"
  | "operations"
  | "manager"
  | "employee";

export type FleetProviderRole =
  | "provider_admin"
  | "hr"
  | "accountant"
  | "auditor"
  | "operations"
  | "manager"
  | "driver";

export type PlatformB2bRole =
  | "super_admin"
  | "ops"
  | "finance"
  | "auditor"
  | "support";

export type B2bPermission =
  // Client Organization permissions (Milestone 1)
  | "org:read"
  | "org:write"
  | "members:read"
  | "members:write"
  | "departments:read"
  | "departments:write"
  | "packages:read"
  | "packages:write"
  | "employees:read"
  | "employees:write"
  | "allowances:read"
  | "allowances:write"
  | "trips:read"
  | "trips:write"
  | "wallet:read"
  | "wallet:write"
  | "po:read"
  | "po:create"
  | "po:approve"
  | "po:fund"
  | "complaints:read"
  | "complaints:write"
  | "reports:read"
  | "reports:export"
  | "audit:read"
  | "audit:export"
  // Fleet Provider permissions (Milestone 2)
  | "provider:read"
  | "provider:write"
  | "fleet:read"
  | "fleet:write"
  | "drivers:read"
  | "drivers:write"
  | "shifts:read"
  | "shifts:write"
  | "contracts:read"
  | "contracts:write"
  // Commuter Platform permissions (Milestone 3)
  | "platform:read"
  | "platform:write"
  | "platform:match"
  | "platform:pricing"
  | "platform:audit";

const ALL_CLIENT_ORG_READ: B2bPermission[] = [
  "org:read",
  "members:read",
  "departments:read",
  "packages:read",
  "employees:read",
  "allowances:read",
  "trips:read",
  "wallet:read",
  "po:read",
  "complaints:read",
  "reports:read",
  "reports:export",
  "audit:read",
  "audit:export",
];

const ALL_CLIENT_ORG_PERMS: B2bPermission[] = [
  ...ALL_CLIENT_ORG_READ,
  "org:write",
  "members:write",
  "departments:write",
  "packages:write",
  "employees:write",
  "allowances:write",
  "trips:write",
  "wallet:write",
  "po:create",
  "po:approve",
  "po:fund",
  "complaints:write",
];

const CLIENT_ORG_ROLE_MATRIX: Record<ClientOrgRole, B2bPermission[]> = {
  org_admin: ALL_CLIENT_ORG_PERMS,
  hr: [
    "org:read",
    "departments:read",
    "departments:write",
    "packages:read",
    "employees:read",
    "employees:write",
    "allowances:read",
    "trips:read",
    "reports:read",
  ],
  accountant: [
    "org:read",
    "packages:read",
    "employees:read",
    "allowances:read",
    "trips:read",
    "wallet:read",
    "wallet:write",
    "po:read",
    "po:create",
    "reports:read",
    "reports:export",
    "audit:read",
  ],
  // Auditors: full read + export across tenant, strictly zero mutation permissions
  auditor: ALL_CLIENT_ORG_READ,
  operations: [
    "org:read",
    "departments:read",
    "employees:read",
    "trips:read",
    "trips:write",
    "complaints:read",
    "complaints:write",
    "reports:read",
  ],
  manager: [
    "org:read",
    "departments:read",
    "packages:read",
    "employees:read",
    "allowances:read",
    "allowances:write",
    "trips:read",
    "wallet:read",
    "po:read",
    "po:approve",
    "complaints:read",
    "reports:read",
    "reports:export",
    "audit:read",
  ],
  employee: ["org:read", "trips:read"],
};

const ALL_PROVIDER_READ: B2bPermission[] = [
  "provider:read",
  "members:read",
  "fleet:read",
  "drivers:read",
  "shifts:read",
  "trips:read",
  "wallet:read",
  "contracts:read",
  "complaints:read",
  "reports:read",
  "reports:export",
  "audit:read",
  "audit:export",
];

const ALL_PROVIDER_PERMS: B2bPermission[] = [
  ...ALL_PROVIDER_READ,
  "provider:write",
  "members:write",
  "fleet:write",
  "drivers:write",
  "shifts:write",
  "trips:write",
  "wallet:write",
  "complaints:write",
];

const FLEET_PROVIDER_ROLE_MATRIX: Record<FleetProviderRole, B2bPermission[]> = {
  provider_admin: ALL_PROVIDER_PERMS,
  hr: [
    "provider:read",
    "drivers:read",
    "drivers:write",
    "shifts:read",
    "shifts:write",
    "reports:read",
  ],
  accountant: [
    "provider:read",
    "trips:read",
    "wallet:read",
    "wallet:write",
    "contracts:read",
    "reports:read",
    "reports:export",
    "audit:read",
  ],
  auditor: ALL_PROVIDER_READ,
  operations: [
    "provider:read",
    "fleet:read",
    "fleet:write",
    "drivers:read",
    "shifts:read",
    "shifts:write",
    "trips:read",
    "trips:write",
    "complaints:read",
    "complaints:write",
    "reports:read",
  ],
  manager: [
    "provider:read",
    "fleet:read",
    "drivers:read",
    "shifts:read",
    "trips:read",
    "wallet:read",
    "contracts:read",
    "complaints:read",
    "reports:read",
    "reports:export",
    "audit:read",
  ],
  driver: ["provider:read", "shifts:read", "trips:read"],
};

const ALL_PLATFORM_PERMS: B2bPermission[] = Array.from(
  new Set<B2bPermission>([
    ...ALL_CLIENT_ORG_PERMS,
    ...ALL_PROVIDER_PERMS,
    "contracts:write",
    "platform:read",
    "platform:write",
    "platform:match",
    "platform:pricing",
    "platform:audit",
  ]),
);

const PLATFORM_ROLE_MATRIX: Record<PlatformB2bRole, B2bPermission[]> = {
  super_admin: ALL_PLATFORM_PERMS,
  ops: [
    ...ALL_CLIENT_ORG_READ,
    ...ALL_PROVIDER_READ,
    "trips:write",
    "fleet:write",
    "shifts:write",
    "complaints:write",
    "platform:read",
    "platform:match",
  ],
  finance: [
    ...ALL_CLIENT_ORG_READ,
    ...ALL_PROVIDER_READ,
    "wallet:write",
    "po:approve",
    "po:fund",
    "contracts:write",
    "platform:read",
    "platform:pricing",
  ],
  auditor: [
    ...ALL_CLIENT_ORG_READ,
    ...ALL_PROVIDER_READ,
    "platform:read",
    "platform:audit",
  ],
  support: [
    "org:read",
    "provider:read",
    "employees:read",
    "drivers:read",
    "trips:read",
    "complaints:read",
    "complaints:write",
    "platform:read",
  ],
};

export function resolveEffectivePermissions(
  tenantType: TenantType,
  role: string,
  extraPermissions: readonly string[] = [],
  deniedPermissions: readonly string[] = [],
): Set<B2bPermission> {
  let base: B2bPermission[] = [];
  if (tenantType === "client_org") {
    base = CLIENT_ORG_ROLE_MATRIX[role as ClientOrgRole] ?? [];
  } else if (tenantType === "fleet_provider") {
    base = FLEET_PROVIDER_ROLE_MATRIX[role as FleetProviderRole] ?? [];
  } else if (tenantType === "platform") {
    base = PLATFORM_ROLE_MATRIX[role as PlatformB2bRole] ?? [];
  }

  const denied = new Set(deniedPermissions);
  const result = new Set<B2bPermission>();
  for (const p of base) {
    if (!denied.has(p)) result.add(p);
  }
  for (const p of extraPermissions) {
    if (!denied.has(p)) result.add(p as B2bPermission);
  }
  return result;
}

export interface B2bActorContext {
  userId: string;
  email: string;
  sessionRole: SessionPayload["role"];
  tenantRole: string;
  isPlatformOverride: boolean;
  permissions: Set<B2bPermission>;
}

export interface ResolvedClientOrgTenant {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  regionCode: RegionCode;
  cityCode: string;
  currencyCode: CurrencyCode;
}

export type B2bClientOrgAuthResult =
  | {
      authorized: true;
      actor: B2bActorContext;
      organization: ResolvedClientOrgTenant;
    }
  | {
      authorized: false;
      status: 401 | 403 | 404;
      error: string;
      response: NextResponse;
    };

/**
 * Resolves the target Client Organization + verifies the caller holds `permission`
 * either via an active `client_org` / `platform` `TenantMembership` OR as a Commuter
 * platform `admin`. Never leaks cross-tenant records to unauthorized users.
 */
export async function requireClientOrgPermission(input: {
  permission: B2bPermission;
  orgIdOrSlug?: string | null;
}): Promise<B2bClientOrgAuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      authorized: false,
      status: 401,
      error: "Unauthorized",
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const memberships = await prisma.tenantMembership.findMany({
    where: { userId: session.userId, status: "active" },
  });

  const platformMembership = memberships.find((m) => m.tenantType === "platform");
  const isPlatformAdmin = session.role === "admin" || Boolean(platformMembership);

  let org: ResolvedClientOrgTenant | null = null;
  if (input.orgIdOrSlug) {
    org = await prisma.organization.findFirst({
      where: {
        active: true,
        OR: [{ id: input.orgIdOrSlug }, { slug: input.orgIdOrSlug }],
      },
      select: {
        id: true,
        slug: true,
        name: true,
        nameAr: true,
        regionCode: true,
        cityCode: true,
        currencyCode: true,
      },
    });
  } else if (isPlatformAdmin) {
    org = await prisma.organization.findFirst({
      where: { active: true },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        slug: true,
        name: true,
        nameAr: true,
        regionCode: true,
        cityCode: true,
        currencyCode: true,
      },
    });
  } else {
    const firstClientMembership = memberships.find(
      (m) => m.tenantType === "client_org",
    );
    if (firstClientMembership) {
      org = await prisma.organization.findFirst({
        where: { id: firstClientMembership.tenantId, active: true },
        select: {
          id: true,
          slug: true,
          name: true,
          nameAr: true,
          regionCode: true,
          cityCode: true,
          currencyCode: true,
        },
      });
    }
  }

  if (!org) {
    const status = isPlatformAdmin ? 404 : 403;
    const error = isPlatformAdmin ? "No active organization found" : "Forbidden";
    return {
      authorized: false,
      status,
      error,
      response: NextResponse.json({ error }, { status }),
    };
  }

  const orgMembership = memberships.find(
    (m) => m.tenantType === "client_org" && m.tenantId === org!.id,
  );

  let tenantRole = "";
  let permissions = new Set<B2bPermission>();
  let isPlatformOverride = false;

  if (orgMembership) {
    tenantRole = orgMembership.role;
    permissions = resolveEffectivePermissions(
      "client_org",
      orgMembership.role,
      orgMembership.permissions,
      orgMembership.deniedPermissions,
    );
  } else if (session.role === "admin") {
    tenantRole = platformMembership?.role ?? "super_admin";
    permissions = platformMembership
      ? resolveEffectivePermissions(
          "platform",
          platformMembership.role,
          platformMembership.permissions,
          platformMembership.deniedPermissions,
        )
      : resolveEffectivePermissions("platform", "super_admin");
    isPlatformOverride = true;
  } else if (platformMembership) {
    tenantRole = platformMembership.role;
    permissions = resolveEffectivePermissions(
      "platform",
      platformMembership.role,
      platformMembership.permissions,
      platformMembership.deniedPermissions,
    );
    isPlatformOverride = true;
  } else {
    return {
      authorized: false,
      status: 403,
      error: "Forbidden",
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  if (!permissions.has(input.permission)) {
    return {
      authorized: false,
      status: 403,
      error: `Missing required permission: ${input.permission}`,
      response: NextResponse.json(
        { error: `Missing required permission: ${input.permission}` },
        { status: 403 },
      ),
    };
  }

  return {
    authorized: true,
    actor: {
      userId: session.userId,
      email: session.email,
      sessionRole: session.role,
      tenantRole,
      isPlatformOverride,
      permissions,
    },
    organization: org,
  };
}

export interface ResolvedFleetProviderTenant {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  regionCode: RegionCode;
  cityCode: string;
  currencyCode: CurrencyCode;
}

export type B2bFleetProviderAuthResult =
  | {
      authorized: true;
      actor: B2bActorContext;
      provider: ResolvedFleetProviderTenant;
    }
  | {
      authorized: false;
      status: 401 | 403 | 404;
      error: string;
      response: NextResponse;
    };

/**
 * Resolves the target Fleet Provider + verifies the caller holds `permission`
 * either via an active `fleet_provider` / `platform` `TenantMembership` OR as a
 * Commuter platform `admin`. Never leaks cross-provider records to unauthorized users.
 */
export async function requireFleetProviderPermission(input: {
  permission: B2bPermission;
  providerIdOrSlug?: string | null;
}): Promise<B2bFleetProviderAuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      authorized: false,
      status: 401,
      error: "Unauthorized",
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const memberships = await prisma.tenantMembership.findMany({
    where: { userId: session.userId, status: "active" },
  });

  const platformMembership = memberships.find(
    (m) => m.tenantType === "platform",
  );
  const isPlatformAdmin =
    session.role === "admin" || Boolean(platformMembership);

  const selectFields = {
    id: true,
    slug: true,
    name: true,
    nameAr: true,
    regionCode: true,
    cityCode: true,
    currencyCode: true,
  } as const;

  let provider: ResolvedFleetProviderTenant | null = null;
  if (input.providerIdOrSlug) {
    provider = await prisma.fleetProvider.findFirst({
      where: {
        active: true,
        OR: [{ id: input.providerIdOrSlug }, { slug: input.providerIdOrSlug }],
      },
      select: selectFields,
    });
  } else if (isPlatformAdmin) {
    provider = await prisma.fleetProvider.findFirst({
      where: { active: true },
      orderBy: { createdAt: "asc" },
      select: selectFields,
    });
  } else {
    const firstProviderMembership = memberships.find(
      (m) => m.tenantType === "fleet_provider",
    );
    if (firstProviderMembership) {
      provider = await prisma.fleetProvider.findFirst({
        where: { id: firstProviderMembership.tenantId, active: true },
        select: selectFields,
      });
    }
  }

  if (!provider) {
    const status = isPlatformAdmin ? 404 : 403;
    const error = isPlatformAdmin
      ? "No active fleet provider found"
      : "Forbidden";
    return {
      authorized: false,
      status,
      error,
      response: NextResponse.json({ error }, { status }),
    };
  }

  const providerMembership = memberships.find(
    (m) => m.tenantType === "fleet_provider" && m.tenantId === provider!.id,
  );

  let tenantRole = "";
  let permissions = new Set<B2bPermission>();
  let isPlatformOverride = false;

  if (providerMembership) {
    tenantRole = providerMembership.role;
    permissions = resolveEffectivePermissions(
      "fleet_provider",
      providerMembership.role,
      providerMembership.permissions,
      providerMembership.deniedPermissions,
    );
  } else if (session.role === "admin") {
    tenantRole = platformMembership?.role ?? "super_admin";
    permissions = platformMembership
      ? resolveEffectivePermissions(
          "platform",
          platformMembership.role,
          platformMembership.permissions,
          platformMembership.deniedPermissions,
        )
      : resolveEffectivePermissions("platform", "super_admin");
    isPlatformOverride = true;
  } else if (platformMembership) {
    tenantRole = platformMembership.role;
    permissions = resolveEffectivePermissions(
      "platform",
      platformMembership.role,
      platformMembership.permissions,
      platformMembership.deniedPermissions,
    );
    isPlatformOverride = true;
  } else {
    return {
      authorized: false,
      status: 403,
      error: "Forbidden",
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  if (!permissions.has(input.permission)) {
    return {
      authorized: false,
      status: 403,
      error: `Missing required permission: ${input.permission}`,
      response: NextResponse.json(
        { error: `Missing required permission: ${input.permission}` },
        { status: 403 },
      ),
    };
  }

  return {
    authorized: true,
    actor: {
      userId: session.userId,
      email: session.email,
      sessionRole: session.role,
      tenantRole,
      isPlatformOverride,
      permissions,
    },
    provider,
  };
}

export type B2bPlatformAuthResult =
  | {
      authorized: true;
      actor: B2bActorContext;
    }
  | {
      authorized: false;
      status: 401 | 403;
      error: string;
      response: NextResponse;
    };

/**
 * Verifies the caller holds a Commuter Platform Orchestrator permission
 * (`platform:read`, `platform:write`, `platform:match`, `platform:pricing`, `platform:audit`, etc.)
 * via an active `platform` `TenantMembership` or platform `admin` session role.
 */
export async function requirePlatformPermission(
  permission: B2bPermission,
): Promise<B2bPlatformAuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      authorized: false,
      status: 401,
      error: "Unauthorized",
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const platformMembership = await prisma.tenantMembership.findFirst({
    where: {
      userId: session.userId,
      tenantType: "platform",
      status: "active",
    },
  });

  if (!platformMembership && session.role !== "admin") {
    return {
      authorized: false,
      status: 403,
      error: "Forbidden: platform role required",
      response: NextResponse.json(
        { error: "Forbidden: platform role required" },
        { status: 403 },
      ),
    };
  }

  const tenantRole = platformMembership?.role ?? "super_admin";
  const permissions = platformMembership
    ? resolveEffectivePermissions(
        "platform",
        platformMembership.role,
        platformMembership.permissions,
        platformMembership.deniedPermissions,
      )
    : resolveEffectivePermissions("platform", "super_admin");

  if (!permissions.has(permission)) {
    return {
      authorized: false,
      status: 403,
      error: `Missing required permission: ${permission}`,
      response: NextResponse.json(
        { error: `Missing required permission: ${permission}` },
        { status: 403 },
      ),
    };
  }

  return {
    authorized: true,
    actor: {
      userId: session.userId,
      email: session.email,
      sessionRole: session.role,
      tenantRole,
      isPlatformOverride: true,
      permissions,
    },
  };
}
