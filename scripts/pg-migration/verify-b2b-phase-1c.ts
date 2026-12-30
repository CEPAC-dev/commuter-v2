/**
 * B2B Milestone 1 — Phase 1C Verification Suite
 * End-to-end verification of the transactional Employee Booking & Monthly Allowance Engine:
 *   1. Ineligible employee & disallowed vehicle guards
 *   2. Airport transfer block on Standard role vs Executive leadership override
 *   3. Atomic dual reservation (`employee_allowance_periods` + `organization_wallets`) + PostGIS geom trigger
 *   4. Schedule edit cutoff guard + valid reschedule + `employee_schedule_audits` trail
 *   5. Daily trip limit, monthly KM limit, and monthly budget limit guards
 *   6. Automatic completion settlement via `settleTripEarning` (`reserved -> spent` + `trip_capture` idempotency)
 *   7. Cancellation release (`cancelB2bAllowanceTrip` -> `trip_release` idempotency)
 *   8. Monthly renewal expiry (`unusedAllowanceRollover = false`) vs rollover (`true`)
 */

import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import { fromMinor, toMinor } from "../../src/lib/db/money";
import {
  B2bAllowanceError,
  bookB2bAllowanceTrip,
  cancelB2bAllowanceTrip,
  captureEmployeeTripAllowance,
  renewOrganizationAllowancePeriods,
  rescheduleEmployeeTrip,
} from "../../src/lib/services/b2b/allowanceEngine";
import { settleTripEarning } from "../../src/lib/services/tripEarnings";

async function assertAllowanceRejects(
  fn: () => Promise<unknown>,
  expectedCode: string,
) {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(
    caught instanceof B2bAllowanceError,
    `Expected B2bAllowanceError(${expectedCode}), got: ${String(caught)}`,
  );
  assert.equal(caught.errorCode, expectedCode);
}

async function main() {
  const runTag = Date.now().toString(36);
  const actor = {
    userId: "verify_phase_1c",
    tenantRole: "org_admin",
    isPlatformOverride: false,
  };

  // Dedicated sandbox org kept `active: false` at rest so `/b2b` UI never selects it
  const org = await prisma.organization.upsert({
    where: { slug: "verify-phase-1c-sandbox" },
    create: {
      id: newEntityId(),
      slug: "verify-phase-1c-sandbox",
      name: "Phase 1C Sandbox (Inactive)",
      regionCode: "EGY",
      cityCode: "cairo",
      currencyCode: "EGP",
      active: true,
      policyConfig: {
        unusedAllowanceRollover: false,
        allowScheduleEditMinutesBeforePickup: 60,
        requireManagerPoApproval: true,
        allowAirportOverrideForLeadership: true,
      } as Prisma.InputJsonValue,
    },
    update: {
      active: true,
      policyConfig: {
        unusedAllowanceRollover: false,
        allowScheduleEditMinutesBeforePickup: 60,
        requireManagerPoApproval: true,
        allowAirportOverrideForLeadership: true,
      } as Prisma.InputJsonValue,
    },
  });

  try {
    // Fund sandbox org wallet with 50,000 EGP
    await prisma.organizationWallet.upsert({
      where: { organizationId: org.id },
      create: {
        id: newEntityId(),
        organizationId: org.id,
        currencyCode: "EGP",
        balanceMinor: toMinor(50_000),
        reservedMinor: BigInt(0),
        totalCreditedMinor: toMinor(50_000),
        totalDebitedMinor: BigInt(0),
      },
      update: {
        balanceMinor: toMinor(50_000),
        reservedMinor: BigInt(0),
      },
    });

    // Packages: Standard (no airport, max 2/day, 350 EGP, 45 km) & SharedOnly (only taxi_shared)
    const stdPkg = await prisma.b2bPackage.upsert({
      where: { organizationId_name: { organizationId: org.id, name: "Standard1C" } },
      create: {
        id: newEntityId(),
        organizationId: org.id,
        name: "Standard1C",
        monthlyBudgetMinor: toMinor(350),
        monthlyKmLimit: 45,
        dailyTripLimit: 2,
        allowedVehicleKeys: ["taxi_private", "taxi_shared"],
        allowScheduled: true,
        allowAirport: false,
        active: true,
      },
      update: {
        monthlyBudgetMinor: toMinor(350),
        monthlyKmLimit: 45,
        dailyTripLimit: 2,
        allowedVehicleKeys: ["taxi_private", "taxi_shared"],
        allowScheduled: true,
        allowAirport: false,
        active: true,
      },
    });

    const execRole = await prisma.organizationRole.upsert({
      where: { organizationId_name: { organizationId: org.id, name: "Executive" } },
      create: {
        id: newEntityId(),
        organizationId: org.id,
        name: "Executive",
        defaultPackageId: stdPkg.id,
      },
      update: { defaultPackageId: stdPkg.id },
    });

    const staffRole = await prisma.organizationRole.upsert({
      where: { organizationId_name: { organizationId: org.id, name: "Specialist" } },
      create: {
        id: newEntityId(),
        organizationId: org.id,
        name: "Specialist",
        defaultPackageId: stdPkg.id,
      },
      update: { defaultPackageId: stdPkg.id },
    });

    const staffCode = `EMP-STAFF-${runTag}`;
    const execCode = `EMP-EXEC-${runTag}`;
    const ineligCode = `EMP-OFF-${runTag}`;

    const staffEmp = await prisma.employeeProfile.create({
      data: {
        id: newEntityId(),
        organizationId: org.id,
        employeeCode: staffCode,
        name: "Staff Rider",
        phone: "+201011110001",
        roleId: staffRole.id,
        eligible: true,
      },
    });
    await prisma.employeeProfile.create({
      data: {
        id: newEntityId(),
        organizationId: org.id,
        employeeCode: execCode,
        name: "Executive Rider",
        phone: "+201011110002",
        roleId: execRole.id,
        eligible: true,
      },
    });
    await prisma.employeeProfile.create({
      data: {
        id: newEntityId(),
        organizationId: org.id,
        employeeCode: ineligCode,
        name: "Suspended Rider",
        phone: "+201011110003",
        roleId: staffRole.id,
        eligible: false,
      },
    });

    const basePickup = { address: "Smart Village, Giza", lat: 30.0711, lng: 31.0167 };
    const baseDropoff = { address: "Dokki, Giza", lat: 30.0385, lng: 31.2122 };
    const airportDropoff = {
      address: "Cairo International Airport Terminal 3",
      lat: 30.1114,
      lng: 31.4139,
    };

    // 1. Ineligible employee & disallowed vehicle guards
    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: ineligCode,
          date: "2027-02-10",
          arrivalTime: "09:00",
          vehicleType: "taxi_shared",
          pickup: basePickup,
          dropoff: baseDropoff,
          distanceKm: 10,
          durationMinutes: 25,
          actor,
        }),
      "EMPLOYEE_INELIGIBLE",
    );

    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: staffCode,
          date: "2027-02-10",
          arrivalTime: "09:00",
          vehicleType: "private_car", // not in ["taxi_private", "taxi_shared"]
          pickup: basePickup,
          dropoff: baseDropoff,
          distanceKm: 10,
          durationMinutes: 25,
          actor,
        }),
      "VEHICLE_NOT_ALLOWED",
    );

    // 2. Airport transfer blocked for Specialist, allowed via policy override for Executive
    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: staffCode,
          date: "2027-02-10",
          arrivalTime: "10:00",
          vehicleType: "taxi_private",
          pickup: basePickup,
          dropoff: airportDropoff,
          distanceKm: 15,
          durationMinutes: 35,
          actor,
        }),
      "AIRPORT_TRIP_NOT_ALLOWED",
    );

    const execAirportTrip = await bookB2bAllowanceTrip({
      organizationId: org.id,
      employeeIdOrCode: execCode,
      date: "2027-02-10",
      arrivalTime: "10:00",
      vehicleType: "taxi_private",
      pickup: basePickup,
      dropoff: airportDropoff,
      distanceKm: 15,
      durationMinutes: 35,
      actor,
    });
    assert.ok(execAirportTrip.tripNumber > 10000);

    // 3. Atomic dual reservation + PostGIS geom check for Staff Trip #1 (20 km, taxi_private -> 100 EGP)
    const walletBefore = await prisma.organizationWallet.findUniqueOrThrow({
      where: { organizationId: org.id },
    });

    const trip1 = await bookB2bAllowanceTrip({
      organizationId: org.id,
      employeeIdOrCode: staffCode,
      date: "2027-02-11",
      arrivalTime: "09:00",
      vehicleType: "taxi_private",
      pickup: basePickup,
      dropoff: baseDropoff,
      distanceKm: 20,
      durationMinutes: 30,
      actor,
    });
    assert.equal(trip1.fare, 100); // 20 km * 5 EGP/km = 100 EGP (>= 75 min)
    assert.equal(trip1.pickupTime, "08:20"); // 09:00 - 30m - 10m window = 08:20
    assert.equal(trip1.allowanceAfter.budgetReserved, 100);
    assert.equal(trip1.allowanceAfter.kmReserved, 20);

    const geomCheck = await prisma.$queryRaw<Array<{ has_geom: boolean }>>`
      SELECT (pickup_geom IS NOT NULL AND dropoff_geom IS NOT NULL) AS has_geom
        FROM public.trips
       WHERE id = ${trip1.tripId}
    `;
    assert.equal(geomCheck[0]?.has_geom, true, "Expected PostGIS geoms on B2B trip");

    const walletMid = await prisma.organizationWallet.findUniqueOrThrow({
      where: { organizationId: org.id },
    });
    assert.equal(
      walletMid.reservedMinor - walletBefore.reservedMinor,
      toMinor(100),
    );

    // 4. Schedule edit cutoff guard & valid reschedule + audit log
    await assertAllowanceRejects(
      () =>
        rescheduleEmployeeTrip({
          organizationId: org.id,
          tripId: trip1.tripId,
          newArrivalTime: "10:00",
          now: new Date("2027-02-11T08:00:00Z"), // only 20 min before 08:20 pickup (< 60m cutoff)
          actor,
        }),
      "SCHEDULE_EDIT_CUTOFF_PASSED",
    );

    const rescheduled = await rescheduleEmployeeTrip({
      organizationId: org.id,
      tripId: trip1.tripId,
      newArrivalTime: "10:00",
      reason: "Client meeting shifted",
      now: new Date("2027-02-11T06:00:00Z"), // 140 min before 08:20 pickup
      actor,
    });
    assert.equal(rescheduled.arrivalTime, "10:00");
    assert.equal(rescheduled.pickupTime, "09:20");

    const scheduleAudits = await prisma.employeeScheduleAudit.findMany({
      where: { tripId: trip1.tripId },
      orderBy: { createdAt: "asc" },
    });
    assert.deepEqual(
      scheduleAudits.map((a) => a.action),
      ["trip.booked", "trip.rescheduled"],
    );

    // 5. Daily trip limit (max 2/day), Monthly KM limit (45 km), and Monthly Budget limit (350 EGP)
    const trip2 = await bookB2bAllowanceTrip({
      organizationId: org.id,
      employeeIdOrCode: staffCode,
      date: "2027-02-11",
      arrivalTime: "18:00",
      vehicleType: "taxi_shared",
      pickup: baseDropoff,
      dropoff: basePickup,
      distanceKm: 20, // total reserved km = 40 / 45; total reserved budget = 100 + 80 = 180 / 350
      durationMinutes: 35,
      actor,
    });
    assert.equal(trip2.fare, 80); // 20 km * 4 EGP/km = 80 EGP

    // 3rd trip on 2027-02-11 hits dailyTripLimit = 2
    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: staffCode,
          date: "2027-02-11",
          arrivalTime: "22:00",
          vehicleType: "taxi_shared",
          pickup: basePickup,
          dropoff: baseDropoff,
          distanceKm: 3,
          durationMinutes: 10,
          actor,
        }),
      "DAILY_TRIP_LIMIT_EXCEEDED",
    );

    // Next day (2027-02-12) with 10 km exceeds remaining 5 km (40 + 10 > 45 km)
    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: staffCode,
          date: "2027-02-12",
          arrivalTime: "09:00",
          vehicleType: "taxi_shared",
          pickup: basePickup,
          dropoff: baseDropoff,
          distanceKm: 10,
          durationMinutes: 20,
          actor,
        }),
      "MONTHLY_KM_EXCEEDED",
    );

    // Raise km_limit to 200 to isolate MONTHLY_BUDGET_EXCEEDED (remaining budget = 350 - 180 = 170 EGP; 50 km * 5 = 250 EGP)
    await prisma.employeeAllowancePeriod.updateMany({
      where: { employeeProfileId: staffEmp.id },
      data: { kmLimit: 200 },
    });
    await assertAllowanceRejects(
      () =>
        bookB2bAllowanceTrip({
          organizationId: org.id,
          employeeIdOrCode: staffCode,
          date: "2027-02-12",
          arrivalTime: "09:00",
          vehicleType: "taxi_private",
          pickup: basePickup,
          dropoff: baseDropoff,
          distanceKm: 50,
          durationMinutes: 55,
          actor,
        }),
      "MONTHLY_BUDGET_EXCEEDED",
    );

    // 6. Completion lifecycle settlement via `settleTripEarning` + idempotency
    await prisma.trip.update({
      where: { id: trip1.tripId },
      data: { status: "completed" },
    });
    await settleTripEarning(trip1.tripId);
    const secondCapture = await captureEmployeeTripAllowance(trip1.tripId, actor);
    assert.equal(secondCapture, "already_captured");

    // 7. Cancellation release on Trip #2 + idempotency
    const cancel1 = await cancelB2bAllowanceTrip({
      organizationId: org.id,
      tripId: trip2.tripId,
      reason: "Work from home",
      actor,
    });
    assert.equal(cancel1.alreadyCancelled, false);
    const cancel2 = await cancelB2bAllowanceTrip({
      organizationId: org.id,
      tripId: trip2.tripId,
      actor,
    });
    assert.equal(cancel2.alreadyCancelled, true);

    // Verify staff Feb 2027 period: Trip #1 (100 EGP, 20 km) spent; Trip #2 released -> 0 reserved!
    const febPeriod = await prisma.employeeAllowancePeriod.findUniqueOrThrow({
      where: {
        employeeProfileId_periodStart: {
          employeeProfileId: staffEmp.id,
          periodStart: new Date(Date.UTC(2027, 1, 1)),
        },
      },
    });
    assert.equal(fromMinor(febPeriod.budgetSpentMinor), 100);
    assert.equal(fromMinor(febPeriod.budgetReservedMinor), 0);
    assert.equal(febPeriod.kmSpent, 20);
    assert.equal(febPeriod.kmReserved, 0);

    // Also release execAirportTrip so sandbox wallet has 0 active reservations
    await cancelB2bAllowanceTrip({
      organizationId: org.id,
      tripId: execAirportTrip.tripId,
      actor,
    });

    const walletAfter = await prisma.organizationWallet.findUniqueOrThrow({
      where: { organizationId: org.id },
    });
    assert.equal(fromMinor(walletAfter.balanceMinor), 49_900); // 50,000 - 100 captured
    assert.equal(fromMinor(walletAfter.reservedMinor), 0);

    // 8. Monthly renewal: March 2027 with rollover=false (unused 250 EGP expires -> fresh 350 EGP)
    const marchRenew = await renewOrganizationAllowancePeriods({
      organizationId: org.id,
      year: 2027,
      month: 3,
      actor,
    });
    assert.equal(marchRenew.rolloverApplied, false);
    assert.ok(marchRenew.createdCount >= 2);

    const marchPeriod = await prisma.employeeAllowancePeriod.findUniqueOrThrow({
      where: {
        employeeProfileId_periodStart: {
          employeeProfileId: staffEmp.id,
          periodStart: new Date(Date.UTC(2027, 2, 1)),
        },
      },
    });
    assert.equal(fromMinor(marchPeriod.budgetLimitMinor), 350);

    // Enable rollover=true and renew April 2027 -> carries 350 unspent + 350 base = 700 EGP!
    await prisma.organization.update({
      where: { id: org.id },
      data: {
        policyConfig: {
          unusedAllowanceRollover: true,
          allowScheduleEditMinutesBeforePickup: 60,
          requireManagerPoApproval: true,
          allowAirportOverrideForLeadership: true,
        } as Prisma.InputJsonValue,
      },
    });
    const aprilRenew = await renewOrganizationAllowancePeriods({
      organizationId: org.id,
      year: 2027,
      month: 4,
      actor,
    });
    assert.equal(aprilRenew.rolloverApplied, true);

    const aprilPeriod = await prisma.employeeAllowancePeriod.findUniqueOrThrow({
      where: {
        employeeProfileId_periodStart: {
          employeeProfileId: staffEmp.id,
          periodStart: new Date(Date.UTC(2027, 3, 1)),
        },
      },
    });
    assert.equal(fromMinor(aprilPeriod.budgetLimitMinor), 700);

    console.log("B2B_PHASE_1C_ALLOWANCE_ENGINE_VERIFIED_OK");
  } finally {
    // Keep sandbox inactive so `/b2b` UI always resolves `cairo-enterprise-pilot`
    await prisma.organization.update({
      where: { id: org.id },
      data: { active: false },
    });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
