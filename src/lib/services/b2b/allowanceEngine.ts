import "server-only";
import type { B2bPackage, Prisma } from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId, nextPublicNumber } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { acquireTripSpacingLock } from "@/lib/db/spatial";
import {
  computeTripPriceEgp,
  VEHICLES,
  type VehicleKey,
} from "@/lib/config/vehicles";
import { computePickupTime } from "@/lib/time/pickupWindow";
import { appendTenantAuditLog } from "@/lib/b2b/audit";
import type { B2bActorContext } from "@/lib/b2b/rbac";
import {
  captureOrgWalletReservationMinor,
  releaseOrgWalletReservationMinor,
  reserveOrgWalletMinor,
} from "@/lib/repositories/b2b-finance.repo";
import { normalizeOrgPolicyConfig } from "@/lib/repositories/b2b.repo";

const ZERO = BigInt(0);

export type B2bAllowanceErrorCode =
  | "INVALID_BOOKING_INPUT"
  | "ORGANIZATION_NOT_FOUND"
  | "EMPLOYEE_NOT_FOUND"
  | "EMPLOYEE_INELIGIBLE"
  | "NO_ACTIVE_PACKAGE"
  | "VEHICLE_NOT_ALLOWED"
  | "SCHEDULED_BOOKING_NOT_ALLOWED"
  | "AIRPORT_TRIP_NOT_ALLOWED"
  | "DAILY_TRIP_LIMIT_EXCEEDED"
  | "MONTHLY_BUDGET_EXCEEDED"
  | "MONTHLY_KM_EXCEEDED"
  | "CORPORATE_WALLET_INSUFFICIENT"
  | "SCHEDULE_EDIT_CUTOFF_PASSED"
  | "TRIP_NOT_MODIFIABLE";

export class B2bAllowanceError extends Error {
  readonly errorCode: B2bAllowanceErrorCode;
  readonly httpStatus: number;

  constructor(
    errorCode: B2bAllowanceErrorCode,
    message: string,
    httpStatus = 409,
  ) {
    super(message);
    this.name = "B2bAllowanceError";
    this.errorCode = errorCode;
    this.httpStatus = httpStatus;
  }
}

interface LockedAllowancePeriodRow {
  id: string;
  employee_profile_id: string;
  period_start: Date;
  period_end: Date;
  budget_limit_minor: bigint;
  budget_reserved_minor: bigint;
  budget_spent_minor: bigint;
  km_limit: number;
  km_reserved: number;
  km_spent: number;
}

export function monthWindowForDateStr(dateStr: string): {
  periodStart: Date;
  periodEnd: Date;
} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) {
    throw new B2bAllowanceError(
      "INVALID_BOOKING_INPUT",
      `Invalid trip date "${dateStr}" (expected YYYY-MM-DD)`,
      400,
    );
  }
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const periodStart = new Date(Date.UTC(year, monthIdx, 1));
  const periodEnd = new Date(Date.UTC(year, monthIdx + 1, 1));
  return { periodStart, periodEnd };
}

export function detectAirportAddress(
  pickupAddress: string,
  dropoffAddress: string,
  explicitFlag?: boolean,
): boolean {
  if (typeof explicitFlag === "boolean") return explicitFlag;
  const text = `${pickupAddress} ${dropoffAddress}`;
  return (
    /\b(airport|terminal\s*\d|cai|ruh|jed|auh|dxb)\b/i.test(text) ||
    /مطار/.test(text)
  );
}

const CATEGORY_VEHICLE_ALIASES: Record<string, string[]> = {
  premium: ["private_car", "taxi_private"],
  standard: ["taxi_private", "taxi_shared", "shared_car", "van_shared"],
  shared: ["taxi_shared", "van_shared", "microbus_shared", "shared_car"],
};

export function isVehicleAllowedByPackage(
  vehicleType: string,
  allowedKeys: readonly string[],
): boolean {
  if (allowedKeys.length === 0) return true;
  const normalized = vehicleType.trim().toLowerCase();
  for (const key of allowedKeys) {
    const k = key.trim().toLowerCase();
    if (k === normalized || k === "all" || k === "*") return true;
    const expanded = CATEGORY_VEHICLE_ALIASES[k];
    if (expanded?.includes(normalized)) return true;
  }
  return false;
}

async function lockOrCreateAllowancePeriod(
  tx: TxClient,
  input: {
    employeeProfileId: string;
    periodStart: Date;
    periodEnd: Date;
    defaultBudgetMinor: bigint;
    defaultKmLimit: number;
  },
): Promise<LockedAllowancePeriodRow> {
  await tx.employeeAllowancePeriod.upsert({
    where: {
      employeeProfileId_periodStart: {
        employeeProfileId: input.employeeProfileId,
        periodStart: input.periodStart,
      },
    },
    create: {
      id: newEntityId(),
      employeeProfileId: input.employeeProfileId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      budgetLimitMinor: input.defaultBudgetMinor,
      kmLimit: input.defaultKmLimit,
    },
    update: {},
  });

  const rows = await tx.$queryRaw<LockedAllowancePeriodRow[]>`
    SELECT id, employee_profile_id, period_start, period_end,
           budget_limit_minor, budget_reserved_minor, budget_spent_minor,
           km_limit, km_reserved, km_spent
      FROM public.employee_allowance_periods
     WHERE employee_profile_id = ${input.employeeProfileId}
       AND period_start = ${input.periodStart}
       FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw new Error(
      `Failed to lock allowance period for employee ${input.employeeProfileId}`,
    );
  }
  return row;
}

async function resolveBookingUserId(
  tx: TxClient,
  profileUserId: string | null,
  fallbackActorUserId?: string | null,
): Promise<string> {
  if (profileUserId && isValidEntityId(profileUserId)) return profileUserId;
  if (fallbackActorUserId && isValidEntityId(fallbackActorUserId)) {
    const exists = await tx.user.findUnique({
      where: { id: fallbackActorUserId },
      select: { id: true },
    });
    if (exists) return exists.id;
  }
  const anyAdmin = await tx.user.findFirst({
    where: { role: "admin" },
    select: { id: true },
  });
  if (anyAdmin) return anyAdmin.id;
  const anyUser = await tx.user.findFirst({ select: { id: true } });
  if (!anyUser) throw new Error("No platform user available to anchor B2B trip");
  return anyUser.id;
}

export interface BookB2bAllowanceTripInput {
  organizationId: string;
  employeeIdOrCode: string;
  date: string; // YYYY-MM-DD
  arrivalTime: string; // HH:MM (24h)
  vehicleType: VehicleKey;
  pickup: { address: string; lat: number; lng: number };
  dropoff: { address: string; lat: number; lng: number };
  distanceKm: number;
  durationMinutes: number;
  numberOfPassengers?: number;
  note?: string;
  isScheduled?: boolean;
  isAirportTrip?: boolean;
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}

/**
 * Atomically books a B2B trip backed by the employee's monthly allowance package AND
 * the organization's corporate wallet:
 *   1. Recomputes `pickupTime` and `priceMinor` server-side from `VEHICLES` + `computePickupTime`.
 *   2. Enforces employee eligibility, effective package (`overridePackage ?? role.defaultPackage`),
 *      vehicle whitelist, scheduled booking rule, airport rule (with executive policy override),
 *      `dailyTripLimit`, remaining monthly budget, and remaining monthly KM.
 *   3. Acquires `FOR UPDATE` row locks on `employee_allowance_periods` and `organization_wallets`.
 *   4. Reserves both employee budget/KM and corporate wallet funds, allocates `tripNumber`,
 *      creates the `Trip` (`billingSource: "B2B_ALLOWANCE"`, `paymentStatus: "paid"`, `status: "submitted"`),
 *      and writes `employee_schedule_audits` + `tenant_audit_logs`.
 */
export async function bookB2bAllowanceTrip(input: BookB2bAllowanceTripInput) {
  const vehicleCfg = VEHICLES[input.vehicleType];
  if (!vehicleCfg) {
    throw new B2bAllowanceError(
      "INVALID_BOOKING_INPUT",
      `Unsupported vehicleType "${input.vehicleType}"`,
      400,
    );
  }
  if (!/^\d{2}:\d{2}$/.test(input.arrivalTime)) {
    throw new B2bAllowanceError(
      "INVALID_BOOKING_INPUT",
      "arrivalTime must be HH:MM (24h)",
      400,
    );
  }
  const distanceKm = Number(input.distanceKm);
  const durationMinutes = Number(input.durationMinutes);
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0
  ) {
    throw new B2bAllowanceError(
      "INVALID_BOOKING_INPUT",
      "distanceKm and durationMinutes must be positive numbers",
      400,
    );
  }

  const { periodStart, periodEnd } = monthWindowForDateStr(input.date);
  const numberOfPassengers = Math.max(
    1,
    Math.min(vehicleCfg.capacity, Math.round(input.numberOfPassengers ?? 1)),
  );

  // Server-authoritative fare & pickup time (AGENTS.md invariant)
  const priceMajor = computeTripPriceEgp({
    distanceKm,
    vehicleType: input.vehicleType,
    numberOfPassengers,
  });
  const priceMinor = toMinor(priceMajor);
  const pickupTime = computePickupTime(
    input.arrivalTime,
    durationMinutes,
    input.vehicleType,
  );

  return withTx(async (tx) => {
    const org = await tx.organization.findFirst({
      where: { id: input.organizationId, active: true },
    });
    if (!org) {
      throw new B2bAllowanceError(
        "ORGANIZATION_NOT_FOUND",
        "Organization not found or inactive",
        404,
      );
    }
    const policy = normalizeOrgPolicyConfig(org.policyConfig);

    const profile = await tx.employeeProfile.findFirst({
      where: {
        organizationId: org.id,
        OR: [
          { id: input.employeeIdOrCode },
          { employeeCode: input.employeeIdOrCode },
        ],
      },
      include: {
        role: { include: { defaultPackage: true } },
        overridePackage: true,
      },
    });
    if (!profile) {
      throw new B2bAllowanceError(
        "EMPLOYEE_NOT_FOUND",
        `Employee "${input.employeeIdOrCode}" not found`,
        404,
      );
    }
    if (!profile.eligible) {
      throw new B2bAllowanceError(
        "EMPLOYEE_INELIGIBLE",
        "Employee is currently marked ineligible for corporate mobility",
        403,
      );
    }
    if (profile.eligibilityStartDate) {
      const startDay = profile.eligibilityStartDate.toISOString().slice(0, 10);
      if (input.date < startDay) {
        throw new B2bAllowanceError(
          "EMPLOYEE_INELIGIBLE",
          `Employee eligibility begins on ${startDay}`,
          403,
        );
      }
    }

    const pkg: B2bPackage | null =
      profile.overridePackage ?? profile.role?.defaultPackage ?? null;
    if (!pkg || !pkg.active) {
      throw new B2bAllowanceError(
        "NO_ACTIVE_PACKAGE",
        "No active mobility package assigned to employee or role",
        403,
      );
    }

    if (!isVehicleAllowedByPackage(input.vehicleType, pkg.allowedVehicleKeys)) {
      throw new B2bAllowanceError(
        "VEHICLE_NOT_ALLOWED",
        `Vehicle "${input.vehicleType}" is not permitted by package "${pkg.name}"`,
        403,
      );
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const isScheduledBooking =
      input.isScheduled !== undefined ? input.isScheduled : input.date > todayStr;
    if (isScheduledBooking && !pkg.allowScheduled) {
      throw new B2bAllowanceError(
        "SCHEDULED_BOOKING_NOT_ALLOWED",
        `Scheduled advance bookings are disabled on package "${pkg.name}"`,
        403,
      );
    }

    const isAirport = detectAirportAddress(
      input.pickup.address,
      input.dropoff.address,
      input.isAirportTrip,
    );
    const leadershipOverride =
      policy.allowAirportOverrideForLeadership &&
      /executive|leadership|director|chief|vp|تنفيذي|قيادة/i.test(
        profile.role?.name ?? "",
      );
    if (isAirport && !pkg.allowAirport && !leadershipOverride) {
      throw new B2bAllowanceError(
        "AIRPORT_TRIP_NOT_ALLOWED",
        `Airport transfers are not permitted on package "${pkg.name}"`,
        403,
      );
    }

    const anchorUserId = await resolveBookingUserId(
      tx,
      profile.userId,
      input.actor.userId,
    );
    await acquireTripSpacingLock(tx, anchorUserId, input.date);

    const period = await lockOrCreateAllowancePeriod(tx, {
      employeeProfileId: profile.id,
      periodStart,
      periodEnd,
      defaultBudgetMinor: pkg.monthlyBudgetMinor,
      defaultKmLimit: pkg.monthlyKmLimit,
    });

    if (pkg.dailyTripLimit !== null && pkg.dailyTripLimit > 0) {
      const dailyCount = await tx.trip.count({
        where: {
          organizationId: org.id,
          employeeProfileId: profile.id,
          date: input.date,
          status: { notIn: ["cancelled", "rejected", "time_out"] },
        },
      });
      if (dailyCount >= pkg.dailyTripLimit) {
        throw new B2bAllowanceError(
          "DAILY_TRIP_LIMIT_EXCEEDED",
          `Daily trip limit (${pkg.dailyTripLimit}) reached for ${input.date}`,
          409,
        );
      }
    }

    const remainingBudgetMinor =
      period.budget_limit_minor -
      period.budget_spent_minor -
      period.budget_reserved_minor;
    if (remainingBudgetMinor < priceMinor) {
      throw new B2bAllowanceError(
        "MONTHLY_BUDGET_EXCEEDED",
        `Insufficient monthly employee budget (required ${fromMinor(priceMinor)} ${org.currencyCode}, remaining ${fromMinor(remainingBudgetMinor > ZERO ? remainingBudgetMinor : ZERO)} ${org.currencyCode})`,
        409,
      );
    }

    if (period.km_limit > 0) {
      const remainingKm =
        period.km_limit - period.km_spent - period.km_reserved;
      if (remainingKm + 1e-6 < distanceKm) {
        throw new B2bAllowanceError(
          "MONTHLY_KM_EXCEEDED",
          `Insufficient monthly KM allowance (required ${distanceKm.toFixed(1)} km, remaining ${Math.max(0, remainingKm).toFixed(1)} km)`,
          409,
        );
      }
    }

    const tripId = newEntityId();
    const tripNumber = await nextPublicNumber("trip", tx);

    await tx.employeeAllowancePeriod.update({
      where: { id: period.id },
      data: {
        budgetReservedMinor: period.budget_reserved_minor + priceMinor,
        kmReserved: Number((period.km_reserved + distanceKm).toFixed(3)),
      },
    });

    try {
      await reserveOrgWalletMinor(tx, {
        organizationId: org.id,
        amountMinor: priceMinor,
        referenceType: "trip",
        referenceId: tripId,
        idempotencyKey: `trip_reserve:${tripId}`,
        description: `Reserved for B2B trip #${tripNumber} (${profile.employeeCode})`,
        actorUserId: input.actor.userId,
      });
    } catch (err) {
      if (
        err instanceof Error &&
        /Insufficient corporate wallet balance|frozen/i.test(err.message)
      ) {
        throw new B2bAllowanceError(
          "CORPORATE_WALLET_INSUFFICIENT",
          err.message,
          409,
        );
      }
      throw err;
    }

    const createdTrip = await tx.trip.create({
      data: {
        id: tripId,
        tripNumber,
        organizationId: org.id,
        employeeProfileId: profile.id,
        billingSource: "B2B_ALLOWANCE",
        regionCode: org.regionCode,
        cityCode: org.cityCode,
        currencyCode: org.currencyCode,
        userId: anchorUserId,
        date: input.date,
        cycleIndex: 0,
        pickupAddress: input.pickup.address,
        pickupLat: input.pickup.lat,
        pickupLng: input.pickup.lng,
        dropoffAddress: input.dropoff.address,
        dropoffLat: input.dropoff.lat,
        dropoffLng: input.dropoff.lng,
        vehicleType: input.vehicleType,
        rideType: vehicleCfg.ride,
        arrivalTime: input.arrivalTime,
        pickupTime,
        distanceKm,
        durationMinutes,
        priceMinor,
        basePriceMinor: priceMinor,
        numberOfPassengers,
        extraPassengers: Math.max(0, numberOfPassengers - 1),
        note: input.note?.trim() || null,
        paymentStatus: "paid",
        status: "submitted",
        paidAt: new Date(),
      },
    });

    await tx.employeeScheduleAudit.create({
      data: {
        id: newEntityId(),
        employeeProfileId: profile.id,
        actorUserId: input.actor.userId,
        tripId: createdTrip.id,
        action: "trip.booked",
        afterState: {
          tripNumber,
          date: createdTrip.date,
          pickupTime: createdTrip.pickupTime,
          arrivalTime: createdTrip.arrivalTime,
          vehicleType: createdTrip.vehicleType,
          fare: fromMinor(priceMinor),
          distanceKm,
        } as Prisma.InputJsonValue,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: org.id,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "b2b_trip.booked",
      entityType: "trip",
      entityId: createdTrip.id,
      after: {
        tripNumber,
        employeeCode: profile.employeeCode,
        date: createdTrip.date,
        pickupTime,
        arrivalTime: input.arrivalTime,
        fare: fromMinor(priceMinor),
        currencyCode: org.currencyCode,
        distanceKm,
      },
    });

    return {
      tripId: createdTrip.id,
      tripNumber: createdTrip.tripNumber,
      employeeCode: profile.employeeCode,
      packageName: pkg.name,
      date: createdTrip.date,
      pickupTime: createdTrip.pickupTime,
      arrivalTime: createdTrip.arrivalTime,
      vehicleType: createdTrip.vehicleType,
      rideType: createdTrip.rideType,
      distanceKm: createdTrip.distanceKm,
      fare: fromMinor(createdTrip.priceMinor),
      currencyCode: createdTrip.currencyCode,
      status: createdTrip.status,
      allowanceAfter: {
        budgetLimit: fromMinor(period.budget_limit_minor),
        budgetReserved: fromMinor(period.budget_reserved_minor + priceMinor),
        budgetSpent: fromMinor(period.budget_spent_minor),
        kmLimit: period.km_limit,
        kmReserved: Number((period.km_reserved + distanceKm).toFixed(3)),
        kmSpent: period.km_spent,
      },
    };
  });
}

/**
 * Settles a completed `B2B_ALLOWANCE` trip: moves employee budget & KM from reserved -> spent
 * and captures the reserved corporate wallet amount. Idempotent on repeated calls.
 */
export async function captureEmployeeTripAllowance(
  tripId: string,
  actor?: Partial<Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">>,
): Promise<"captured" | "already_captured" | "not_b2b"> {
  if (!isValidEntityId(tripId)) return "not_b2b";

  return withTx(async (tx) => {
    const trip = await tx.trip.findUnique({
      where: { id: tripId },
      select: {
        id: true,
        tripNumber: true,
        billingSource: true,
        organizationId: true,
        employeeProfileId: true,
        date: true,
        priceMinor: true,
        distanceKm: true,
      },
    });
    if (
      !trip ||
      trip.billingSource !== "B2B_ALLOWANCE" ||
      !trip.organizationId ||
      !trip.employeeProfileId
    ) {
      return "not_b2b";
    }

    const captureKey = `trip_capture:${trip.id}`;
    const existingCapture = await tx.organizationWalletTransaction.findUnique({
      where: { idempotencyKey: captureKey },
      select: { id: true },
    });
    if (existingCapture) return "already_captured";

    const { periodStart, periodEnd } = monthWindowForDateStr(trip.date);
    const period = await lockOrCreateAllowancePeriod(tx, {
      employeeProfileId: trip.employeeProfileId,
      periodStart,
      periodEnd,
      defaultBudgetMinor: trip.priceMinor,
      defaultKmLimit: trip.distanceKm,
    });

    const nextBudgetReserved =
      period.budget_reserved_minor >= trip.priceMinor
        ? period.budget_reserved_minor - trip.priceMinor
        : ZERO;
    const nextBudgetSpent = period.budget_spent_minor + trip.priceMinor;
    const nextKmReserved = Math.max(
      0,
      Number((period.km_reserved - trip.distanceKm).toFixed(3)),
    );
    const nextKmSpent = Number((period.km_spent + trip.distanceKm).toFixed(3));

    await tx.employeeAllowancePeriod.update({
      where: { id: period.id },
      data: {
        budgetReservedMinor: nextBudgetReserved,
        budgetSpentMinor: nextBudgetSpent,
        kmReserved: nextKmReserved,
        kmSpent: nextKmSpent,
      },
    });

    await captureOrgWalletReservationMinor(tx, {
      organizationId: trip.organizationId,
      amountMinor: trip.priceMinor,
      referenceType: "trip",
      referenceId: trip.id,
      idempotencyKey: captureKey,
      releaseIdempotencyKey: `trip_release:${trip.id}`,
      description: `Captured B2B trip #${trip.tripNumber}`,
      actorUserId: actor?.userId ?? null,
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: trip.organizationId,
      actorUserId: actor?.userId ?? null,
      actorRole: actor?.tenantRole ?? "system",
      isPlatformOverride: actor?.isPlatformOverride,
      action: "b2b_trip.allowance_captured",
      entityType: "trip",
      entityId: trip.id,
      after: {
        tripNumber: trip.tripNumber,
        amountCaptured: fromMinor(trip.priceMinor),
        distanceKm: trip.distanceKm,
      },
    });

    return "captured";
  });
}

/** Non-throwing lifecycle hook for `settleTripEarning` so B2C completion paths stay isolated. */
export async function captureEmployeeTripAllowanceIfB2b(
  tripId: string,
): Promise<void> {
  try {
    await captureEmployeeTripAllowance(tripId);
  } catch (err) {
    console.error(
      `[b2b-allowance] Failed to capture allowance for trip ${tripId}:`,
      err,
    );
  }
}

/**
 * Cancels a non-completed `B2B_ALLOWANCE` trip and atomically releases both the employee's
 * reserved monthly budget/KM and the organization's corporate wallet reservation.
 */
export async function cancelB2bAllowanceTrip(input: {
  organizationId: string;
  tripId: string;
  reason?: string;
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  return withTx(async (tx) => {
    const trip = await tx.trip.findFirst({
      where: {
        id: input.tripId,
        organizationId: input.organizationId,
        billingSource: "B2B_ALLOWANCE",
      },
    });
    if (!trip || !trip.employeeProfileId) {
      throw new B2bAllowanceError(
        "TRIP_NOT_MODIFIABLE",
        "B2B trip not found for this organization",
        404,
      );
    }

    const releaseKey = `trip_release:${trip.id}`;
    const alreadyReleased = await tx.organizationWalletTransaction.findUnique({
      where: { idempotencyKey: releaseKey },
      select: { id: true },
    });
    if (trip.status === "cancelled" && alreadyReleased) {
      return {
        tripId: trip.id,
        status: "cancelled" as const,
        alreadyCancelled: true,
      };
    }

    if (trip.status === "completed") {
      throw new B2bAllowanceError(
        "TRIP_NOT_MODIFIABLE",
        "Completed trips cannot be cancelled",
        409,
      );
    }

    const { periodStart, periodEnd } = monthWindowForDateStr(trip.date);
    const period = await lockOrCreateAllowancePeriod(tx, {
      employeeProfileId: trip.employeeProfileId,
      periodStart,
      periodEnd,
      defaultBudgetMinor: trip.priceMinor,
      defaultKmLimit: trip.distanceKm,
    });

    const nextBudgetReserved =
      period.budget_reserved_minor >= trip.priceMinor
        ? period.budget_reserved_minor - trip.priceMinor
        : ZERO;
    const nextKmReserved = Math.max(
      0,
      Number((period.km_reserved - trip.distanceKm).toFixed(3)),
    );

    await tx.employeeAllowancePeriod.update({
      where: { id: period.id },
      data: {
        budgetReservedMinor: nextBudgetReserved,
        kmReserved: nextKmReserved,
      },
    });

    await releaseOrgWalletReservationMinor(tx, {
      organizationId: input.organizationId,
      amountMinor: trip.priceMinor,
      referenceType: "trip",
      referenceId: trip.id,
      idempotencyKey: releaseKey,
      captureIdempotencyKey: `trip_capture:${trip.id}`,
      description: `Released cancelled B2B trip #${trip.tripNumber}`,
      actorUserId: input.actor.userId,
    });

    await tx.trip.update({
      where: { id: trip.id },
      data: {
        status: "cancelled",
        paymentStatus: "refunded",
        cancelledBy: input.actor.tenantRole,
        cancelReason: input.reason?.trim() || "Cancelled via B2B portal",
      },
    });

    await tx.employeeScheduleAudit.create({
      data: {
        id: newEntityId(),
        employeeProfileId: trip.employeeProfileId,
        actorUserId: input.actor.userId,
        tripId: trip.id,
        action: "trip.cancelled",
        beforeState: {
          date: trip.date,
          pickupTime: trip.pickupTime,
          arrivalTime: trip.arrivalTime,
          status: trip.status,
        } as Prisma.InputJsonValue,
        afterState: { status: "cancelled" } as Prisma.InputJsonValue,
        reason: input.reason?.trim() || null,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: input.organizationId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "b2b_trip.cancelled",
      entityType: "trip",
      entityId: trip.id,
      reason: input.reason?.trim() || null,
      after: {
        tripNumber: trip.tripNumber,
        releasedAmount: fromMinor(trip.priceMinor),
        releasedKm: trip.distanceKm,
      },
    });

    return {
      tripId: trip.id,
      status: "cancelled" as const,
      alreadyCancelled: false,
    };
  });
}

/**
 * Modifies a scheduled B2B trip's `date` and/or `arrivalTime` within organization policy
 * (`allowScheduleEditMinutesBeforePickup`), enforces `dailyTripLimit` & cross-month allowance
 * transfers if the month changes, and records `employee_schedule_audits`.
 */
export async function rescheduleEmployeeTrip(input: {
  organizationId: string;
  tripId: string;
  newDate?: string;
  newArrivalTime?: string;
  reason?: string;
  now?: Date;
  bypassCutoff?: boolean;
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  return withTx(async (tx) => {
    const org = await tx.organization.findFirst({
      where: { id: input.organizationId, active: true },
    });
    if (!org) {
      throw new B2bAllowanceError(
        "ORGANIZATION_NOT_FOUND",
        "Organization not found",
        404,
      );
    }
    const policy = normalizeOrgPolicyConfig(org.policyConfig);

    const trip = await tx.trip.findFirst({
      where: {
        id: input.tripId,
        organizationId: org.id,
        billingSource: "B2B_ALLOWANCE",
      },
    });
    if (!trip || !trip.employeeProfileId) {
      throw new B2bAllowanceError(
        "TRIP_NOT_MODIFIABLE",
        "B2B trip not found",
        404,
      );
    }
    if (!["submitted", "confirmed", "matched"].includes(trip.status)) {
      throw new B2bAllowanceError(
        "TRIP_NOT_MODIFIABLE",
        `Trip in status "${trip.status}" cannot be rescheduled`,
        409,
      );
    }

    if (!input.bypassCutoff && policy.allowScheduleEditMinutesBeforePickup > 0) {
      const now = input.now ?? new Date();
      const currentPickupUtc = new Date(`${trip.date}T${trip.pickupTime}:00Z`);
      const diffMinutes = (currentPickupUtc.getTime() - now.getTime()) / 60_000;
      if (diffMinutes < policy.allowScheduleEditMinutesBeforePickup) {
        throw new B2bAllowanceError(
          "SCHEDULE_EDIT_CUTOFF_PASSED",
          `Schedule changes require at least ${policy.allowScheduleEditMinutesBeforePickup} minutes notice before pickup`,
          409,
        );
      }
    }

    const nextDate = input.newDate ?? trip.date;
    const nextArrivalTime = input.newArrivalTime ?? trip.arrivalTime;
    if (!/^\d{2}:\d{2}$/.test(nextArrivalTime)) {
      throw new B2bAllowanceError(
        "INVALID_BOOKING_INPUT",
        "newArrivalTime must be HH:MM (24h)",
        400,
      );
    }
    const nextMonth = monthWindowForDateStr(nextDate);
    const oldMonth = monthWindowForDateStr(trip.date);

    const profile = await tx.employeeProfile.findUniqueOrThrow({
      where: { id: trip.employeeProfileId },
      include: {
        role: { include: { defaultPackage: true } },
        overridePackage: true,
      },
    });
    const pkg = profile.overridePackage ?? profile.role?.defaultPackage ?? null;

    if (
      nextDate !== trip.date &&
      pkg?.dailyTripLimit !== null &&
      pkg?.dailyTripLimit !== undefined &&
      pkg.dailyTripLimit > 0
    ) {
      const dailyCount = await tx.trip.count({
        where: {
          organizationId: org.id,
          employeeProfileId: profile.id,
          date: nextDate,
          id: { not: trip.id },
          status: { notIn: ["cancelled", "rejected", "time_out"] },
        },
      });
      if (dailyCount >= pkg.dailyTripLimit) {
        throw new B2bAllowanceError(
          "DAILY_TRIP_LIMIT_EXCEEDED",
          `Daily trip limit (${pkg.dailyTripLimit}) already reached on ${nextDate}`,
          409,
        );
      }
    }

    // If rescheduling across calendar months, transfer reservation atomically
    if (nextMonth.periodStart.getTime() !== oldMonth.periodStart.getTime()) {
      const oldPeriod = await lockOrCreateAllowancePeriod(tx, {
        employeeProfileId: profile.id,
        periodStart: oldMonth.periodStart,
        periodEnd: oldMonth.periodEnd,
        defaultBudgetMinor: pkg?.monthlyBudgetMinor ?? trip.priceMinor,
        defaultKmLimit: pkg?.monthlyKmLimit ?? trip.distanceKm,
      });
      const targetPeriod = await lockOrCreateAllowancePeriod(tx, {
        employeeProfileId: profile.id,
        periodStart: nextMonth.periodStart,
        periodEnd: nextMonth.periodEnd,
        defaultBudgetMinor: pkg?.monthlyBudgetMinor ?? trip.priceMinor,
        defaultKmLimit: pkg?.monthlyKmLimit ?? trip.distanceKm,
      });

      const targetRemBudget =
        targetPeriod.budget_limit_minor -
        targetPeriod.budget_spent_minor -
        targetPeriod.budget_reserved_minor;
      if (targetRemBudget < trip.priceMinor) {
        throw new B2bAllowanceError(
          "MONTHLY_BUDGET_EXCEEDED",
          "Target month does not have enough employee budget allowance",
          409,
        );
      }
      if (targetPeriod.km_limit > 0) {
        const targetRemKm =
          targetPeriod.km_limit -
          targetPeriod.km_spent -
          targetPeriod.km_reserved;
        if (targetRemKm + 1e-6 < trip.distanceKm) {
          throw new B2bAllowanceError(
            "MONTHLY_KM_EXCEEDED",
            "Target month does not have enough employee KM allowance",
            409,
          );
        }
      }

      await tx.employeeAllowancePeriod.update({
        where: { id: oldPeriod.id },
        data: {
          budgetReservedMinor:
            oldPeriod.budget_reserved_minor >= trip.priceMinor
              ? oldPeriod.budget_reserved_minor - trip.priceMinor
              : ZERO,
          kmReserved: Math.max(
            0,
            Number((oldPeriod.km_reserved - trip.distanceKm).toFixed(3)),
          ),
        },
      });
      await tx.employeeAllowancePeriod.update({
        where: { id: targetPeriod.id },
        data: {
          budgetReservedMinor:
            targetPeriod.budget_reserved_minor + trip.priceMinor,
          kmReserved: Number(
            (targetPeriod.km_reserved + trip.distanceKm).toFixed(3),
          ),
        },
      });
    }

    const nextPickupTime = VEHICLES[trip.vehicleType]
      ? computePickupTime(
          nextArrivalTime,
          trip.durationMinutes,
          trip.vehicleType,
        )
      : trip.pickupTime;

    const beforeState = {
      date: trip.date,
      pickupTime: trip.pickupTime,
      arrivalTime: trip.arrivalTime,
    };
    const afterState = {
      date: nextDate,
      pickupTime: nextPickupTime,
      arrivalTime: nextArrivalTime,
    };

    const updated = await tx.trip.update({
      where: { id: trip.id },
      data: {
        date: nextDate,
        arrivalTime: nextArrivalTime,
        pickupTime: nextPickupTime,
      },
    });

    await tx.employeeScheduleAudit.create({
      data: {
        id: newEntityId(),
        employeeProfileId: profile.id,
        actorUserId: input.actor.userId,
        tripId: trip.id,
        action: "trip.rescheduled",
        beforeState: beforeState as Prisma.InputJsonValue,
        afterState: afterState as Prisma.InputJsonValue,
        reason: input.reason?.trim() || null,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: org.id,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "b2b_trip.rescheduled",
      entityType: "trip",
      entityId: trip.id,
      before: beforeState,
      after: afterState,
      reason: input.reason?.trim() || null,
    });

    return {
      tripId: updated.id,
      tripNumber: updated.tripNumber,
      date: updated.date,
      pickupTime: updated.pickupTime,
      arrivalTime: updated.arrivalTime,
    };
  });
}

/**
 * Provisions monthly `employee_allowance_periods` for all eligible employees of an organization
 * for a target `(year, month)` (1-12). Unused prior-month allowances expire by default unless
 * `organization.policyConfig.unusedAllowanceRollover === true`.
 */
export async function renewOrganizationAllowancePeriods(input: {
  organizationId: string;
  year: number;
  month: number; // 1..12
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  if (
    !Number.isInteger(input.year) ||
    !Number.isInteger(input.month) ||
    input.month < 1 ||
    input.month > 12
  ) {
    throw new B2bAllowanceError(
      "INVALID_BOOKING_INPUT",
      "Valid year and month (1-12) are required",
      400,
    );
  }

  const periodStart = new Date(Date.UTC(input.year, input.month - 1, 1));
  const periodEnd = new Date(Date.UTC(input.year, input.month, 1));
  const prevPeriodStart = new Date(Date.UTC(input.year, input.month - 2, 1));

  return withTx(async (tx) => {
    const org = await tx.organization.findFirst({
      where: { id: input.organizationId, active: true },
    });
    if (!org) {
      throw new B2bAllowanceError(
        "ORGANIZATION_NOT_FOUND",
        "Organization not found",
        404,
      );
    }
    const policy = normalizeOrgPolicyConfig(org.policyConfig);

    const profiles = await tx.employeeProfile.findMany({
      where: { organizationId: org.id, eligible: true },
      include: {
        role: { include: { defaultPackage: true } },
        overridePackage: true,
        allowancePeriods: {
          where: { periodStart: { in: [prevPeriodStart, periodStart] } },
        },
      },
    });

    let createdCount = 0;
    let skippedExisting = 0;

    for (const profile of profiles) {
      const pkg =
        profile.overridePackage ?? profile.role?.defaultPackage ?? null;
      if (!pkg || !pkg.active) continue;

      const existingTarget = profile.allowancePeriods.find(
        (p) => p.periodStart.getTime() === periodStart.getTime(),
      );
      if (existingTarget) {
        skippedExisting += 1;
        continue;
      }

      let carryBudgetMinor = ZERO;
      let carryKm = 0;
      if (policy.unusedAllowanceRollover) {
        const prev = profile.allowancePeriods.find(
          (p) => p.periodStart.getTime() === prevPeriodStart.getTime(),
        );
        if (prev) {
          const remMinor =
            prev.budgetLimitMinor -
            prev.budgetSpentMinor -
            prev.budgetReservedMinor;
          if (remMinor > ZERO) carryBudgetMinor = remMinor;
          const remKm = prev.kmLimit - prev.kmSpent - prev.kmReserved;
          if (remKm > 0) carryKm = Number(remKm.toFixed(3));
        }
      }

      await tx.employeeAllowancePeriod.create({
        data: {
          id: newEntityId(),
          employeeProfileId: profile.id,
          periodStart,
          periodEnd,
          budgetLimitMinor: pkg.monthlyBudgetMinor + carryBudgetMinor,
          kmLimit: Number((pkg.monthlyKmLimit + carryKm).toFixed(3)),
        },
      });
      createdCount += 1;
    }

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: org.id,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "allowances.period_renewed",
      entityType: "employee_allowance_period",
      after: {
        periodStart: periodStart.toISOString().slice(0, 10),
        rolloverApplied: policy.unusedAllowanceRollover,
        createdCount,
        skippedExisting,
      },
    });

    return {
      periodStart: periodStart.toISOString().slice(0, 10),
      periodEnd: periodEnd.toISOString().slice(0, 10),
      rolloverApplied: policy.unusedAllowanceRollover,
      createdCount,
      skippedExisting,
    };
  });
}
