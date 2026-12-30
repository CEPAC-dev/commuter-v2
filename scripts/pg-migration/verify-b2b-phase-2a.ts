/**
 * B2B Milestone 2 — Phase 2A Verification Suite
 * End-to-end verification of the Fleet / Vehicle Provider Foundation:
 *   1. Seeded `nile-fleet-services` (`EGY`/`EGP`) shifts, drivers, vehicles, contract, and provider wallet
 *   2. Fleet Provider RBAC separation of duties (`auditor` read-only, `hr`, `operations`, `accountant` vs `platform` payout settlement)
 *   3. Automatic driver document compliance detection (`licenseExpiry` expired -> `compliant: false`)
 *   4. Double-sided immutable settlement on trip completion (`settleTripEarning` captures 100 EGP from Client Org wallet AND credits 85 EGP [net of 15% commission] to Provider wallet, idempotent)
 *   5. Payout lifecycle (`requestProviderPayout` overdraft block -> reserve -> reject release -> re-request -> approve -> settle)
 *   6. PostgreSQL immutability trigger on `provider_wallet_transactions` (`trg_immutable_provider_wallet_tx`)
 */

import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";
import { prisma, withTx } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import { toMinor } from "../../src/lib/db/money";
import { resolveEffectivePermissions } from "../../src/lib/b2b/rbac";
import {
  listFleetVehicles,
  listProviderContracts,
  listProviderDrivers,
  listProviderShifts,
  upsertFleetVehicle,
  upsertProviderContract,
  upsertProviderDriver,
} from "../../src/lib/repositories/fleet.repo";
import {
  creditProviderTripEarning,
  getProviderWalletSummary,
  requestProviderPayout,
  reviewProviderPayout,
} from "../../src/lib/repositories/fleet-finance.repo";
import { bookB2bAllowanceTrip } from "../../src/lib/services/b2b/allowanceEngine";
import { settleTripEarning } from "../../src/lib/services/tripEarnings";

async function main() {
  const runTag = Date.now().toString(36);
  const actor = {
    userId: "verify_phase_2a",
    tenantRole: "provider_admin",
    isPlatformOverride: false,
  };
  const platformActor = {
    userId: "verify_platform_finance",
    tenantRole: "finance",
    isPlatformOverride: true,
  };

  // 1. Verify seeded `nile-fleet-services` (`EGY`/`EGP`)
  const pilotProvider = await prisma.fleetProvider.findUniqueOrThrow({
    where: { slug: "nile-fleet-services" },
  });
  assert.equal(pilotProvider.regionCode, "EGY");
  assert.equal(pilotProvider.currencyCode, "EGP");

  const [shifts, drivers, vehicles, contracts, pWallet] = await Promise.all([
    listProviderShifts(pilotProvider.id),
    listProviderDrivers(pilotProvider.id),
    listFleetVehicles(pilotProvider.id),
    listProviderContracts(pilotProvider.id),
    getProviderWalletSummary(pilotProvider.id),
  ]);
  assert.equal(shifts.length, 3);
  assert.equal(drivers.length, 5);
  assert.equal(vehicles.length, 5);
  assert.equal(contracts.length, 1);
  assert.equal(contracts[0].commissionBps, 1500);
  assert.equal(pWallet?.currencyCode, "EGP");
  assert.equal(vehicles[0].driverId, "DRV-201");

  // 2. Fleet Provider RBAC separation of duties
  const auditor = resolveEffectivePermissions("fleet_provider", "auditor");
  assert.equal(auditor.has("fleet:read"), true);
  assert.equal(auditor.has("wallet:read"), true);
  assert.equal(auditor.has("audit:export"), true);
  for (const p of auditor) {
    assert.equal(
      p.endsWith(":write"),
      false,
      `Provider auditor must never hold mutation permission ${p}`,
    );
  }

  const hr = resolveEffectivePermissions("fleet_provider", "hr");
  assert.equal(hr.has("drivers:write"), true);
  assert.equal(hr.has("fleet:write"), false);
  assert.equal(hr.has("wallet:write"), false);

  const ops = resolveEffectivePermissions("fleet_provider", "operations");
  assert.equal(ops.has("fleet:write"), true);
  assert.equal(ops.has("wallet:write"), false);

  const accountant = resolveEffectivePermissions("fleet_provider", "accountant");
  assert.equal(accountant.has("wallet:write"), true);
  assert.equal(accountant.has("contracts:write"), false); // only platform can settle payouts / edit contracts

  const platformFinance = resolveEffectivePermissions("platform", "finance");
  assert.equal(platformFinance.has("contracts:write"), true);

  // 3, 4, 5 & 6. Sandbox provider + sandbox client org double-sided settlement & payout flow
  const sandboxOrg = await prisma.organization.upsert({
    where: { slug: "verify-phase-2a-org-sandbox" },
    create: {
      id: newEntityId(),
      slug: "verify-phase-2a-org-sandbox",
      name: "Phase 2A Org Sandbox",
      regionCode: "EGY",
      cityCode: "cairo",
      currencyCode: "EGP",
      active: true,
    },
    update: { active: true },
  });

  const sandboxProvider = await prisma.fleetProvider.upsert({
    where: { slug: "verify-phase-2a-provider-sandbox" },
    create: {
      id: newEntityId(),
      slug: "verify-phase-2a-provider-sandbox",
      name: "Phase 2A Provider Sandbox",
      regionCode: "EGY",
      cityCode: "cairo",
      currencyCode: "EGP",
      active: true,
    },
    update: { active: true },
  });

  try {
    // Reset/prepare sandbox org wallet (10,000 EGP) + package + employee
    await prisma.organizationWallet.upsert({
      where: { organizationId: sandboxOrg.id },
      create: {
        id: newEntityId(),
        organizationId: sandboxOrg.id,
        currencyCode: "EGP",
        balanceMinor: toMinor(10_000),
        reservedMinor: BigInt(0),
        totalCreditedMinor: toMinor(10_000),
        totalDebitedMinor: BigInt(0),
      },
      update: {
        balanceMinor: toMinor(10_000),
        reservedMinor: BigInt(0),
      },
    });

    const pkg = await prisma.b2bPackage.upsert({
      where: {
        organizationId_name: { organizationId: sandboxOrg.id, name: "Corp2A" },
      },
      create: {
        id: newEntityId(),
        organizationId: sandboxOrg.id,
        name: "Corp2A",
        monthlyBudgetMinor: toMinor(5_000),
        monthlyKmLimit: 500,
        dailyTripLimit: 5,
        allowedVehicleKeys: ["taxi_private"],
        allowScheduled: true,
        allowAirport: true,
        active: true,
      },
      update: { active: true },
    });

    const empCode = `EMP-2A-${runTag}`;
    await prisma.employeeProfile.create({
      data: {
        id: newEntityId(),
        organizationId: sandboxOrg.id,
        employeeCode: empCode,
        name: "Phase 2A Employee",
        phone: "+201055550001",
        overridePackageId: pkg.id,
        eligible: true,
      },
    });

    // Reset sandbox provider wallet to 0 + set 15% commission contract
    await prisma.providerWallet.upsert({
      where: { providerId: sandboxProvider.id },
      create: {
        id: newEntityId(),
        providerId: sandboxProvider.id,
        currencyCode: "EGP",
      },
      update: {
        balanceMinor: BigInt(0),
        pendingPayoutMinor: BigInt(0),
      },
    });

    await upsertProviderContract(
      sandboxProvider.id,
      {
        contractNumber: "CTR-2A-001",
        status: "active",
        startDate: "2026-01-01",
        endDate: "2028-12-31",
        contractValue: 500_000,
        commissionBps: 1500, // 15%
      },
      platformActor,
    );

    // 3. Driver compliance check: expired license -> compliant === false
    const expiredDriver = await upsertProviderDriver(
      sandboxProvider.id,
      {
        driverCode: `DRV-EXP-${runTag}`,
        name: "Expired License Driver",
        phone: `+201077${runTag.slice(-6)}`,
        licenseNumber: "DL-EXPIRED",
        licenseExpiry: "2020-01-01",
      },
      actor,
    );
    assert.equal(expiredDriver.compliant, false);

    const activeDriver = await upsertProviderDriver(
      sandboxProvider.id,
      {
        driverCode: `DRV-OK-${runTag}`,
        name: "Compliant Driver",
        phone: `+201088${runTag.slice(-6)}`,
        licenseNumber: "DL-VALID",
        licenseExpiry: "2029-01-01",
        status: "online",
      },
      actor,
    );
    assert.equal(activeDriver.compliant, true);

    const fleetVeh = await upsertFleetVehicle(
      sandboxProvider.id,
      {
        vehicleCode: `VEH-${runTag}`,
        plate: `CAI ${runTag.slice(-4).toUpperCase()}`,
        category: "Sedan",
        vehicleTypeKey: "taxi_private",
        manufacturer: "Toyota",
        model: "Corolla",
        year: 2025,
        capacity: 4,
        assignedDriverCodeOrId: activeDriver.driverCode,
      },
      actor,
    );

    // 4. Double-sided settlement: book 100 EGP B2B trip (20 km * 5 EGP/km), assign provider, complete & settle!
    const booked = await bookB2bAllowanceTrip({
      organizationId: sandboxOrg.id,
      employeeIdOrCode: empCode,
      date: "2027-05-12",
      arrivalTime: "09:00",
      vehicleType: "taxi_private",
      pickup: { address: "Maadi, Cairo", lat: 29.9592, lng: 31.2584 },
      dropoff: { address: "New Cairo", lat: 30.0074, lng: 31.4913 },
      distanceKm: 20,
      durationMinutes: 30,
      actor: {
        userId: "verify_phase_2a",
        tenantRole: "org_admin",
        isPlatformOverride: false,
      },
    });
    assert.equal(booked.fare, 100);

    await prisma.trip.update({
      where: { id: booked.tripId },
      data: {
        fleetProviderId: sandboxProvider.id,
        fleetVehicleId: fleetVeh.id,
        status: "completed",
      },
    });

    await settleTripEarning(booked.tripId);

    // Idempotency check on second provider earning call
    const dupCredit = await creditProviderTripEarning({
      providerId: sandboxProvider.id,
      referenceType: "trip",
      referenceId: booked.tripId,
      grossAmountMajor: 100,
    });
    assert.equal(dupCredit.alreadyCredited, true);
    assert.equal(dupCredit.netCredited, 85); // 100 EGP - 15% commission = 85 EGP!

    const orgWalletAfter = await prisma.organizationWallet.findUniqueOrThrow({
      where: { organizationId: sandboxOrg.id },
    });
    assert.equal(orgWalletAfter.balanceMinor, toMinor(9_900)); // 10,000 - 100 captured
    assert.equal(orgWalletAfter.reservedMinor, BigInt(0));

    const provWalletMid = await getProviderWalletSummary(sandboxProvider.id);
    assert.equal(provWalletMid?.balance, 85);
    assert.equal(provWalletMid?.withdrawable, 85);

    // 5. Payout lifecycle: overdraft guard -> reserve 50 -> reject (release) -> request 60 -> approve -> settle
    await assert.rejects(
      () =>
        requestProviderPayout({
          providerId: sandboxProvider.id,
          payoutNumber: `POUT-OVER-${runTag}`,
          amountMajor: 90,
          actor,
        }),
      /Insufficient withdrawable provider wallet balance/,
    );

    const req1 = await requestProviderPayout({
      providerId: sandboxProvider.id,
      payoutNumber: `POUT-1-${runTag}`,
      amountMajor: 50,
      actor,
    });
    assert.equal(req1.status, "pending");

    const afterReserve = await getProviderWalletSummary(sandboxProvider.id);
    assert.equal(afterReserve?.pendingPayout, 50);
    assert.equal(afterReserve?.withdrawable, 35);

    const rejected = await reviewProviderPayout({
      providerId: sandboxProvider.id,
      payoutId: req1.id,
      action: "reject",
      rejectionReason: "Incorrect IBAN",
      actor: platformActor,
    });
    assert.equal(rejected.status, "rejected");

    const afterReject = await getProviderWalletSummary(sandboxProvider.id);
    assert.equal(afterReject?.pendingPayout, 0);
    assert.equal(afterReject?.withdrawable, 85);

    const req2 = await requestProviderPayout({
      providerId: sandboxProvider.id,
      payoutNumber: `POUT-2-${runTag}`,
      amountMajor: 60,
      actor,
    });
    await reviewProviderPayout({
      providerId: sandboxProvider.id,
      payoutId: req2.id,
      action: "approve",
      actor: platformActor,
    });
    const settled = await reviewProviderPayout({
      providerId: sandboxProvider.id,
      payoutId: req2.id,
      action: "settle",
      bankReference: "CBE-WIRE-998877",
      actor: platformActor,
    });
    assert.equal(settled.status, "paid");
    assert.equal(settled.bankReference, "CBE-WIRE-998877");

    const afterSettle = await getProviderWalletSummary(sandboxProvider.id);
    assert.equal(afterSettle?.balance, 25); // 85 - 60 settled
    assert.equal(afterSettle?.pendingPayout, 0);
    assert.equal(afterSettle?.totalSettled, 60);

    // 6. Verify PostgreSQL immutability trigger on `provider_wallet_transactions`
    const sampleLedger =
      await prisma.providerWalletTransaction.findFirstOrThrow({
        where: { providerId: sandboxProvider.id },
      });

    await withTx(async (tx) => {
      await tx.$executeRawUnsafe("SAVEPOINT sp_prov_tx_del");
      let blockedDel = false;
      try {
        await tx.$executeRaw`DELETE FROM public.provider_wallet_transactions WHERE id = ${sampleLedger.id}`;
      } catch (e) {
        blockedDel = String(e).includes("immutable");
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_prov_tx_del");
      }
      assert.equal(
        blockedDel,
        true,
        "Expected provider_wallet_transactions DELETE to be blocked by trigger",
      );

      await tx.$executeRawUnsafe("SAVEPOINT sp_prov_tx_upd");
      let blockedUpd = false;
      try {
        await tx.$executeRaw`UPDATE public.provider_wallet_transactions SET amount_minor = 1 WHERE id = ${sampleLedger.id}`;
      } catch (e) {
        blockedUpd = String(e).includes("immutable");
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_prov_tx_upd");
      }
      assert.equal(
        blockedUpd,
        true,
        "Expected provider_wallet_transactions UPDATE to be blocked by trigger",
      );
    });

    console.log("B2B_PHASE_2A_FLEET_PROVIDER_VERIFIED_OK");
  } finally {
    await prisma.organization.update({
      where: { id: sandboxOrg.id },
      data: { active: false },
    });
    await prisma.fleetProvider.update({
      where: { id: sandboxProvider.id },
      data: { active: false },
    });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
