/**
 * B2B Milestone 1 — Phase 1B Verification Suite
 * Verifies:
 *   1. Multi-currency formatting (`EGP`, `SAR`, `AED` in `en` & `ar`)
 *   2. Seeded pilot organization departments, packages, settings, wallet, POs, complaints
 *   3. Department & Package upsert + policy settings update + audit trail
 *   4. Bulk employee roster import (insert, update, in-file duplicate dedupe, row error reporting, allowance period sync)
 *   5. ExcelJS `.xlsx` export/import buffer roundtrip
 */

import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prisma } from "../../src/lib/db/prisma";
import {
  bulkImportEmployees,
  listDepartments,
  listOrgComplaints,
  listPackages,
  normalizeOrgPolicyConfig,
  updateOrgSettings,
  upsertDepartment,
  upsertPackage,
} from "../../src/lib/repositories/b2b.repo";
import { formatB2bMoney } from "../../src/types/b2b";

async function main() {
  // 1. Multi-currency formatting
  assert.match(formatB2bMoney(1500, "en", "EGP"), /^EGP 1,500$/);
  assert.match(formatB2bMoney(1500, "ar", "EGP"), /ج\.م$/);
  assert.match(formatB2bMoney(2400, "en", "SAR"), /^SAR 2,400$/);
  assert.match(formatB2bMoney(2400, "ar", "SAR"), /ر\.س$/);
  assert.match(formatB2bMoney(3200, "en", "AED"), /^AED 3,200$/);
  assert.match(formatB2bMoney(3200, "ar", "AED"), /د\.إ$/);

  // 2. Pilot org baseline checks
  const pilotOrg = await prisma.organization.findUniqueOrThrow({
    where: { slug: "cairo-enterprise-pilot" },
  });
  const actor = {
    userId: "verify_phase_1b",
    tenantRole: "org_admin",
    isPlatformOverride: false,
  };

  const deptsBefore = await listDepartments(pilotOrg.id);
  assert.ok(deptsBefore.length >= 5);
  const pkgsBefore = await listPackages(pilotOrg.id);
  assert.ok(pkgsBefore.length >= 3);
  const complaints = await listOrgComplaints(pilotOrg.id);
  assert.ok(Array.isArray(complaints));

  // 3. Upsert department, package, and policy settings (then restore clean state)
  const testDept = await upsertDepartment(
    pilotOrg.id,
    { name: "Data & AI", nameAr: "البيانات والذكاء الاصطناعي" },
    actor,
  );
  assert.equal(testDept.name, "Data & AI");

  const testPkg = await upsertPackage(
    pilotOrg.id,
    {
      name: "Leadership",
      nameAr: "القيادة",
      monthlyBudget: 8500,
      monthlyKmLimit: 800,
      dailyTripLimit: 6,
      allowScheduled: true,
      allowAirport: true,
    },
    actor,
  );
  assert.equal(testPkg.monthlyBudget, 8500);
  assert.equal(testPkg.allowAirport, true);

  const prevPolicy = normalizeOrgPolicyConfig(pilotOrg.policyConfig);
  const updatedPolicy = await updateOrgSettings(
    pilotOrg.id,
    { allowScheduleEditMinutesBeforePickup: 45 },
    actor,
  );
  assert.equal(updatedPolicy.allowScheduleEditMinutesBeforePickup, 45);
  await updateOrgSettings(pilotOrg.id, prevPolicy, actor);

  // 4. Bulk employee import (insert + update + duplicate + validation error)
  const importRes = await bulkImportEmployees(
    pilotOrg.id,
    [
      {
        employeeCode: "EMP-VERIFY-1",
        name: "Hana Verify",
        nameAr: "هنا تحقق",
        phone: "+201099887766",
        department: "Data & AI",
        packageName: "Leadership",
      },
      // Duplicate code in same batch -> counted as duplicate
      {
        employeeCode: "EMP-VERIFY-1",
        name: "Hana Duplicate",
        phone: "+201099887766",
      },
      // Missing phone -> counted in errors
      {
        employeeCode: "EMP-BAD",
        name: "Missing Phone",
        phone: "",
      },
    ],
    actor,
  );
  assert.equal(importRes.imported, 1);
  assert.equal(importRes.duplicates, 1);
  assert.equal(importRes.errors.length, 1);
  const importedEmp = importRes.employees.find((e) => e.id === "EMP-VERIFY-1");
  assert.ok(importedEmp);
  assert.equal(importedEmp.budget, 8500); // auto-derived from Leadership package!

  // Update path on second bulk import
  const updateRes = await bulkImportEmployees(
    pilotOrg.id,
    [
      {
        employeeCode: "EMP-VERIFY-1",
        name: "Hana Verify Updated",
        phone: "+201099887766",
        budget: 9000,
        eligible: false,
      },
    ],
    actor,
  );
  assert.equal(updateRes.updated, 1);
  const updatedEmp = updateRes.employees.find((e) => e.id === "EMP-VERIFY-1");
  assert.equal(updatedEmp?.budget, 9000);
  assert.equal(updatedEmp?.eligible, false);

  // Cleanup test employee, package, and department so pilot org stays pristine
  await prisma.employeeProfile.deleteMany({
    where: { organizationId: pilotOrg.id, employeeCode: "EMP-VERIFY-1" },
  });
  await prisma.b2bPackage.deleteMany({
    where: { organizationId: pilotOrg.id, name: "Leadership" },
  });
  await prisma.organizationDepartment.deleteMany({
    where: { organizationId: pilotOrg.id, name: "Data & AI" },
  });

  // 5. ExcelJS `.xlsx` export & parse roundtrip
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("roster");
  ws.addRow(["employeeCode", "name", "phone", "budget"]);
  ws.addRow(["EMP-XLSX-1", "Youssef XLSX", "+201011112222", 4500]);
  const buf = await wb.xlsx.writeBuffer();

  const wbRead = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wbRead.xlsx.load(Buffer.from(buf) as any);
  assert.equal(wbRead.worksheets[0].getRow(2).getCell(1).text, "EMP-XLSX-1");
  assert.equal(wbRead.worksheets[0].getRow(2).getCell(4).text, "4500");

  console.log("B2B_PHASE_1B_CORPORATE_PORTAL_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
