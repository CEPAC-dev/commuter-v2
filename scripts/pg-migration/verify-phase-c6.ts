/**
 * Phase C6 verification: B2B repository against local PostgreSQL.
 * Seeds a throwaway org inside a transaction-like cleanup (deleted at the end).
 */
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import { toMinor } from "../../src/lib/db/money";
import {
  createEmployee,
  listEmployees,
  listOrganizationTrips,
  updateEmployee,
} from "../../src/lib/repositories/b2b.repo";

async function main() {
  const orgId = newEntityId();
  try {
    await prisma.organization.create({
      data: {
        id: orgId,
        slug: `verify-${orgId.slice(-8)}`,
        name: "Verify Org",
        regionCode: "EGY",
        cityCode: "cairo",
      },
    });
    await prisma.b2bPackage.create({
      data: {
        id: newEntityId(),
        organizationId: orgId,
        name: "Premium",
        monthlyBudgetMinor: toMinor(1800),
        allowedVehicleKeys: ["Standard", "Premium"],
        dailyTripLimit: 5,
      },
    });
    const created = await createEmployee(orgId, {
      employeeCode: "EMP-T1",
      name: "Test Emp",
      phone: "+20100000000",
      department: "Ops",
      packageName: "Premium",
      budget: 1800,
    });
    assert.equal(created.id, "EMP-T1");
    assert.equal(created.budget, 1800);
    assert.equal(created.category, "Premium");
    assert.equal(created.department, "Ops");

    const updated = await updateEmployee(orgId, "EMP-T1", {
      eligible: false,
      budget: 900,
    });
    assert.equal(updated?.eligible, false);
    assert.equal(updated?.budget, 900);

    const list = await listEmployees(orgId);
    assert.equal(list.length, 1);
    assert.deepEqual(await listOrganizationTrips(orgId), []);
    assert.equal(await updateEmployee(orgId, "NOPE", {}), null);
    console.log("PHASE_C6_B2B_VERIFIED_OK");
  } finally {
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
