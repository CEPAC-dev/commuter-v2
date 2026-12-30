import "server-only";
import type { Prisma, TenantType } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";

type DbClient = TxClient | typeof prisma;

export interface AppendTenantAuditLogInput {
  tenantType: TenantType;
  tenantId: string;
  actorUserId?: string | null;
  actorRole?: string | null;
  isPlatformOverride?: boolean;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
}

function toJsonValue(val: unknown): Prisma.InputJsonValue | undefined {
  if (val === undefined || val === null) return undefined;
  return JSON.parse(
    JSON.stringify(val, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  ) as Prisma.InputJsonValue;
}

/**
 * Appends an immutable row to `public.tenant_audit_logs`.
 * Backed by `trg_immutable_tenant_audit_logs`, which blocks UPDATE and DELETE at the DB level.
 */
export async function appendTenantAuditLog(
  db: DbClient,
  input: AppendTenantAuditLogInput,
) {
  const mergedMeta: Record<string, unknown> = {
    ...(input.metadata ?? {}),
    ...(input.isPlatformOverride ? { isPlatformOverride: true } : {}),
  };

  return db.tenantAuditLog.create({
    data: {
      id: newEntityId(),
      tenantType: input.tenantType,
      tenantId: input.tenantId,
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeJson: toJsonValue(input.before),
      afterJson: toJsonValue(input.after),
      reason: input.reason ?? null,
      metadata: Object.keys(mergedMeta).length
        ? toJsonValue(mergedMeta)
        : undefined,
    },
  });
}

export async function listTenantAuditLogs(input: {
  tenantType: TenantType;
  tenantId: string;
  entityType?: string;
  take?: number;
}) {
  return prisma.tenantAuditLog.findMany({
    where: {
      tenantType: input.tenantType,
      tenantId: input.tenantId,
      ...(input.entityType ? { entityType: input.entityType } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(input.take ?? 50, 1), 200),
  });
}
