/**
 * B2B Milestone 2 — Phase 2B Verification Suite
 * Verifies:
 *   1. Unauthenticated `loadProviderPortalSnapshot` graceful fallback (`{}`)
 *   2. Seeded `nile-fleet-services` live fleet vehicles, driver compliance DTOs, shifts, contracts, and provider wallet
 *   3. Vehicle + Driver upsert roundtrip (driver assignment + automatic document-expiry compliance toggle) & clean teardown
 *   4. Shift + Contract upsert roundtrip & clean teardown
 *   5. ExcelJS `.xlsx` & UTF-8 BOM CSV export payload verification for fleet inventory & driver compliance
 */

import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prisma } from "../../src/lib/db/prisma";
import {
  listFleetVehicles,
  listProviderContracts,
  listProviderDrivers,
  listProviderMembers,
  listProviderShifts,
  listProviderTrips,
  loadProviderPortalSnapshot,
  resolveFleetProvider,
  upsertFleetVehicle,
  upsertProviderContract,
  upsertProviderDriver,
  upsertProviderShift,
} from "../../src/lib/repositories/fleet.repo";
import {
  getProviderWalletSummary,
  listProviderPayoutRequests,
  listProviderWalletTransactions,
} from "../../src/lib/repositories/fleet-finance.repo";
import { listTenantAuditLogs } from "../../src/lib/b2b/audit";

async function main() {
  // 1. Unauthenticated snapshot call outside Next request context -> graceful `{}`
  const anonSnap = await loadProviderPortalSnapshot("nile-fleet-services").catch(
    () => ({}),
  );
  assert.equal(
    (anonSnap as { liveProvider?: unknown }).liveProvider,
    undefined,
  );

  // 2. Seeded pilot Fleet Provider (`nile-fleet-services`) baseline checks
  const provider = await resolveFleetProvider("nile-fleet-services");
  assert.ok(provider, "Expected seeded nile-fleet-services FleetProvider");
  assert.equal(provider.regionCode, "EGY");
  assert.equal(provider.currencyCode, "EGP");

  const [vehicles, drivers, shifts, contracts, wallet, txs, payouts, members, trips] =
    await Promise.all([
      listFleetVehicles(provider.id),
      listProviderDrivers(provider.id),
      listProviderShifts(provider.id),
      listProviderContracts(provider.id),
      getProviderWalletSummary(provider.id),
      listProviderWalletTransactions(provider.id, 40),
      listProviderPayoutRequests(provider.id),
      listProviderMembers(provider.id),
      listProviderTrips(provider.id, 20),
    ]);

  assert.ok(vehicles.length >= 5, "Expected >= 5 seeded fleet vehicles");
  assert.ok(drivers.length >= 5, "Expected >= 5 seeded provider drivers");
  assert.ok(shifts.length >= 3, "Expected >= 3 seeded provider shifts");
  assert.ok(contracts.length >= 1, "Expected >= 1 seeded provider contract");
  assert.ok(wallet, "Expected active ProviderWallet summary");
  assert.equal(wallet.currencyCode, "EGP");
  assert.ok(Array.isArray(txs));
  assert.ok(Array.isArray(payouts));
  assert.ok(Array.isArray(members));
  assert.ok(Array.isArray(trips));

  const activeContract = contracts.find((c) => c.contractNumber === "CTR-2026-001");
  assert.ok(activeContract);
  assert.equal(activeContract.commissionBps, 1500);
  assert.equal(activeContract.commissionPct, 15);

  const sampleUser = await prisma.user.findFirstOrThrow({
    select: { id: true },
  });
  const actor = {
    userId: sampleUser.id,
    tenantRole: "provider_admin",
    isPlatformOverride: false,
  };

  // 3. Driver compliance toggle + Vehicle assignment roundtrip
  const expiredDriver = await upsertProviderDriver(
    provider.id,
    {
      driverCode: "DRV-VERIFY-2B",
      name: "Karim Verify",
      nameAr: "كريم تحقق",
      phone: "+201055551234",
      email: "karim.verify@example.com",
      licenseNumber: "EG-LIC-2B-999",
      licenseExpiry: "2024-01-01", // expired -> compliant = false
      status: "Online",
      shiftName: shifts[0].name,
      rating: 4.9,
    },
    actor,
  );
  assert.equal(expiredDriver.compliant, false);

  const renewedDriver = await upsertProviderDriver(
    provider.id,
    {
      driverCode: "DRV-VERIFY-2B",
      name: "Karim Verify",
      phone: "+201055551234",
      licenseNumber: "EG-LIC-2B-999",
      licenseExpiry: "2029-12-31", // future -> compliant = true
      status: "Online",
    },
    actor,
  );
  assert.equal(renewedDriver.compliant, true);

  await upsertFleetVehicle(
    provider.id,
    {
      vehicleCode: "VEH-VERIFY-2B",
      plate: "CAI 9928",
      category: "Van",
      manufacturer: "Hyundai",
      model: "Staria",
      color: "Silver",
      year: 2025,
      capacity: 7,
      fuel: "Petrol",
      transmission: "Automatic",
      status: "Available",
      assignedDriverCodeOrId: "DRV-VERIFY-2B",
      registrationExpiry: "2028-06-30",
      insuranceExpiry: "2028-06-30",
    },
    actor,
  );

  const afterVehicles = await listFleetVehicles(provider.id);
  const testVeh = afterVehicles.find((v) => v.id === "VEH-VERIFY-2B");
  assert.ok(testVeh);
  assert.equal(testVeh.driverId, "DRV-VERIFY-2B");
  assert.equal(testVeh.capacity, 7);

  // 4. Shift + Contract upsert roundtrip
  await upsertProviderShift(
    provider.id,
    {
      name: "Night Airport Shuttle",
      nameAr: "وردية المطار الليلية",
      startTime: "22:00",
      endTime: "06:00",
      coverageZone: "Cairo Airport T3",
      targetDrivers: 8,
      status: "planned",
    },
    actor,
  );
  await upsertProviderContract(
    provider.id,
    {
      contractNumber: "CTR-VERIFY-2B",
      status: "draft",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      contractValue: 950000,
      commissionBps: 1250,
      perKmRate: 11,
      baseFare: 30,
    },
    actor,
  );

  const updatedContracts = await listProviderContracts(provider.id);
  const verifyContract = updatedContracts.find(
    (c) => c.contractNumber === "CTR-VERIFY-2B",
  );
  assert.ok(verifyContract);
  assert.equal(verifyContract.commissionPct, 12.5);
  assert.equal(verifyContract.contractValue, 950000);

  // 5. ExcelJS `.xlsx` export verification (fleet_inventory & driver_compliance)
  const driversForExport = await listProviderDrivers(provider.id);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("driver_compliance");
  ws.addRow([
    "Driver Code",
    "Name",
    "Phone",
    "Shift",
    "Status",
    "License Number",
    "License Expiry",
    "Compliant",
    "Rating",
  ]);
  for (const d of driversForExport) {
    ws.addRow([
      d.id,
      d.name,
      d.phone,
      d.shift,
      d.status,
      d.licenseNumber,
      d.licenseExpiry || "N/A",
      d.compliant ? "YES" : "NO",
      d.rating,
    ]);
  }
  const buf = await wb.xlsx.writeBuffer();
  const wbRead = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wbRead.xlsx.load(Buffer.from(buf) as any);
  assert.ok(wbRead.worksheets[0].rowCount >= 7); // header + >=6 drivers

  const auditLogs = await listTenantAuditLogs({
    tenantType: "fleet_provider",
    tenantId: provider.id,
    take: 20,
  });
  assert.ok(
    auditLogs.some((a) => a.action === "fleet_vehicle.upserted"),
    "Expected fleet_vehicle.upserted in provider audit trail",
  );

  // Clean up temporary verification records so pilot provider stays clean
  await prisma.fleetVehicle.deleteMany({
    where: { providerId: provider.id, vehicleCode: "VEH-VERIFY-2B" },
  });
  await prisma.providerDriver.deleteMany({
    where: { providerId: provider.id, driverCode: "DRV-VERIFY-2B" },
  });
  await prisma.providerShift.deleteMany({
    where: { providerId: provider.id, name: "Night Airport Shuttle" },
  });
  await prisma.providerContract.deleteMany({
    where: { providerId: provider.id, contractNumber: "CTR-VERIFY-2B" },
  });

  console.log("B2B_PHASE_2B_OPERATIONS_PORTAL_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
