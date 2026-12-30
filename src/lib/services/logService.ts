import { Prisma, type AuditLog } from "@prisma/client";
import { prisma, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";

export interface CreateLogInput {
  tripId: string;
  rideId?: string | null;
  userId: string | null;
  driverId?: string | null;
  status: string;
  previousStatus?: string | null;
  action: string;
  description: string;
  stationIndex?: number | null;
  stationName?: string | null;
  boardingCount?: number | null;
  alightingCount?: number | null;
  metadata?: Record<string, unknown>;
  actorType?: "system" | "user" | "driver" | "admin";
  actorId?: string | null;
  tx?: TxClient;
}

export function mapAuditLogToDto(row: AuditLog) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    rideId: row.rideId,
    userId: row.userId,
    driverId: row.driverId,
    status: row.status,
    previousStatus: row.previousStatus,
    action: row.action,
    description: row.description,
    stationIndex: row.stationIndex,
    stationName: row.stationName,
    boardingCount: row.boardingCount,
    alightingCount: row.alightingCount,
    actionTimestamp: row.actionTimestamp,
    metadata: row.metadata,
    actorType: row.actorType,
    actorId: row.actorId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function normalizeFilterOperator(value: unknown): unknown {
  if (
    value === null ||
    typeof value !== "object" ||
    value instanceof Date ||
    Array.isArray(value)
  ) {
    return value;
  }

  const record = value as Record<string, unknown>;
  const mapped: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(record)) {
    if (key === "$in") mapped.in = nested;
    else if (key === "$nin") mapped.notIn = nested;
    else if (key === "$ne") mapped.not = nested;
    else if (key === "$gt") mapped.gt = nested;
    else if (key === "$gte") mapped.gte = nested;
    else if (key === "$lt") mapped.lt = nested;
    else if (key === "$lte") mapped.lte = nested;
    else mapped[key] = nested;
  }
  return mapped;
}

function toAuditLogWhere(
  filter: Record<string, unknown>,
): Prisma.AuditLogWhereInput {
  const where: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(filter)) {
    if (rawValue === undefined) continue;
    if (rawKey === "$or" && Array.isArray(rawValue)) {
      where.OR = rawValue.map((item) =>
        toAuditLogWhere((item ?? {}) as Record<string, unknown>),
      );
      continue;
    }
    if (rawKey === "$and" && Array.isArray(rawValue)) {
      where.AND = rawValue.map((item) =>
        toAuditLogWhere((item ?? {}) as Record<string, unknown>),
      );
      continue;
    }
    const key = rawKey === "_id" ? "id" : rawKey;
    where[key] = normalizeFilterOperator(rawValue);
  }
  return where as Prisma.AuditLogWhereInput;
}

/**
 * Create a log entry for a trip
 * This is the main service method used by actions and other handlers
 */
export async function createLog(input: CreateLogInput, tx?: TxClient) {
  try {
    const db = tx ?? input.tx ?? prisma;

    const {
      tripId,
      rideId = null,
      userId,
      driverId = null,
      status,
      previousStatus = null,
      action,
      description,
      stationIndex = null,
      stationName = null,
      boardingCount = null,
      alightingCount = null,
      metadata = {},
      actorType = "system",
      actorId = null,
    } = input;

    const tripIdStr = String(tripId);
    if (!isValidEntityId(tripIdStr)) {
      throw new Error(`Trip not found: ${tripIdStr}`);
    }

    // Verify trip exists
    const trip = await db.trip.findUnique({
      where: { id: tripIdStr },
      select: { id: true, userId: true },
    });
    if (!trip) {
      throw new Error(`Trip not found: ${tripIdStr}`);
    }

    // Create audit log
    const log = await db.auditLog.create({
      data: {
        id: newEntityId(),
        tripId: tripIdStr,
        rideId: rideId ? String(rideId) : null,
        userId: userId ? String(userId) : trip.userId,
        driverId: driverId ? String(driverId) : null,
        status,
        previousStatus,
        action,
        description,
        stationIndex,
        stationName,
        boardingCount,
        alightingCount,
        metadata: (metadata ?? {}) as Prisma.InputJsonValue,
        actorType,
        actorId: actorId ? String(actorId) : null,
      },
    });

    return {
      success: true,
      data: mapAuditLogToDto(log),
    };
  } catch (error) {
    console.error("[createLog]", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to create log",
    };
  }
}

/**
 * Get all logs for a trip
 */
export async function getTripLogs(
  tripId: string,
  limit = 100,
  skip = 0,
  tx?: TxClient,
) {
  try {
    const db = tx ?? prisma;
    const tripIdStr = String(tripId);
    if (!isValidEntityId(tripIdStr)) {
      return {
        success: true,
        data: [],
        total: 0,
        limit,
        skip,
      };
    }

    const [logs, total] = await Promise.all([
      db.auditLog.findMany({
        where: { tripId: tripIdStr },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      db.auditLog.count({ where: { tripId: tripIdStr } }),
    ]);

    return {
      success: true,
      data: logs.map(mapAuditLogToDto),
      total,
      limit,
      skip,
    };
  } catch (error) {
    console.error("[getTripLogs]", error);
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Failed to fetch trip logs",
    };
  }
}

/**
 * Get logs by filter criteria
 */
export async function getLogs(
  filter: Record<string, unknown>,
  limit = 50,
  skip = 0,
  tx?: TxClient,
) {
  try {
    const db = tx ?? prisma;
    const where = toAuditLogWhere(filter);

    const [logs, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      db.auditLog.count({ where }),
    ]);

    return {
      success: true,
      data: logs.map(mapAuditLogToDto),
      total,
      limit,
      skip,
    };
  } catch (error) {
    console.error("[getLogs]", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to fetch logs",
    };
  }
}

/**
 * Get a single log by ID
 */
export async function getLogById(logId: string, tx?: TxClient) {
  try {
    const db = tx ?? prisma;
    const idStr = String(logId);
    if (!isValidEntityId(idStr)) {
      return {
        success: false,
        error: "Log not found",
      };
    }

    const log = await db.auditLog.findUnique({ where: { id: idStr } });

    if (!log) {
      return {
        success: false,
        error: "Log not found",
      };
    }

    return {
      success: true,
      data: mapAuditLogToDto(log),
    };
  } catch (error) {
    console.error("[getLogById]", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to fetch log",
    };
  }
}

/**
 * Delete a log by ID
 */
export async function deleteLog(logId: string, tx?: TxClient) {
  try {
    const db = tx ?? prisma;
    const idStr = String(logId);
    if (!isValidEntityId(idStr)) {
      return {
        success: false,
        error: "Log not found",
      };
    }

    const deleted = await db.auditLog.deleteMany({ where: { id: idStr } });

    if (deleted.count === 0) {
      return {
        success: false,
        error: "Log not found",
      };
    }

    return {
      success: true,
      message: "Log deleted successfully",
    };
  } catch (error) {
    console.error("[deleteLog]", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to delete log",
    };
  }
}

/**
 * Get log history for a trip (sorted chronologically)
 * Returns the complete timeline of events for a trip
 */
export async function getTripLogHistory(tripId: string, tx?: TxClient) {
  try {
    const db = tx ?? prisma;
    const tripIdStr = String(tripId);
    if (!isValidEntityId(tripIdStr)) {
      return {
        success: true,
        data: [],
        total: 0,
      };
    }

    const logs = await db.auditLog.findMany({
      where: { tripId: tripIdStr },
      orderBy: { createdAt: "asc" },
    });

    return {
      success: true,
      data: logs.map(mapAuditLogToDto),
      total: logs.length,
    };
  } catch (error) {
    console.error("[getTripLogHistory]", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to fetch trip log history",
    };
  }
}

/**
 * Get user activity logs (all trips' logs for a user)
 */
export async function getUserActivityLogs(
  userId: string,
  limit = 100,
  skip = 0,
  tx?: TxClient,
) {
  try {
    const db = tx ?? prisma;
    const userIdStr = String(userId);
    if (!isValidEntityId(userIdStr)) {
      return {
        success: true,
        data: [],
        total: 0,
        limit,
        skip,
      };
    }

    const [logs, total] = await Promise.all([
      db.auditLog.findMany({
        where: { userId: userIdStr },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      db.auditLog.count({ where: { userId: userIdStr } }),
    ]);

    return {
      success: true,
      data: logs.map(mapAuditLogToDto),
      total,
      limit,
      skip,
    };
  } catch (error) {
    console.error("[getUserActivityLogs]", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to fetch user activity logs",
    };
  }
}

/**
 * Get driver activity logs (all trips they've driven)
 */
export async function getDriverActivityLogs(
  driverId: string,
  limit = 100,
  skip = 0,
  tx?: TxClient,
) {
  try {
    const db = tx ?? prisma;
    const driverIdStr = String(driverId);
    if (!isValidEntityId(driverIdStr)) {
      return {
        success: true,
        data: [],
        total: 0,
        limit,
        skip,
      };
    }

    const [logs, total] = await Promise.all([
      db.auditLog.findMany({
        where: { driverId: driverIdStr },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      db.auditLog.count({ where: { driverId: driverIdStr } }),
    ]);

    return {
      success: true,
      data: logs.map(mapAuditLogToDto),
      total,
      limit,
      skip,
    };
  } catch (error) {
    console.error("[getDriverActivityLogs]", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to fetch driver activity logs",
    };
  }
}
