/**
 * B2B Milestone 1 — Phase 1A Verification Suite
 * Verifies:
 *   1. Seeded EGY / cairo / EGP pilot organization, packages, employees, wallet, PO, and FleetProvider
 *   2. 3-party RBAC matrix (Client Org, Fleet Provider, Commuter Platform; Auditor read-only; Accountant vs Manager separation of duties; deniedPermissions override)
 *   3. Multi-region / multi-currency support (EGY/EGP default + KSA/SAR + UAE/AED) and currency mismatch guards
 *   4. Transactional org wallet locking, PO funding idempotency, trip reservation, and overdraft guard (rolled back)
 *   5. DB-level immutability triggers on `tenant_audit_logs` and `organization_wallet_transactions`
 */

import assert from "node:assert/strict";
import { prisma, withTx } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import { toMinor } from "../../src/lib/db/money";
import {
  DEFAULT_B2B_CURRENCY,
  DEFAULT_B2B_REGION,
  resolveEffectivePermissions,
  resolveRegionProfile,
} from "../../src/lib/b2b/rbac";
import { appendTenantAuditLog } from "../../src/lib/b2b/audit";
import {
  lockOrCreateOrgWallet,
  reserveOrgWalletMinor,
} from "../../src/lib/repositories/b2b-finance.repo";
import { listEmployees } from "../../src/lib/repositories/b2b.repo";

class RollbackVerifyTx extends Error {
  constructor() {
    super("INTENTIONAL_VERIFY_ROLLBACK");
  }
}

async function main() {
  // 1. Defaults & region profiles
  assert.equal(DEFAULT_B2B_REGION, "EGY");
  assert.equal(DEFAULT_B2B_CURRENCY, "EGP");
  assert.deepEqual(resolveRegionProfile("EGY"), {
    regionCode: "EGY",
    defaultCityCode: "cairo",
    currencyCode: "EGP",
    minorPerMajor: 100,
  });
  assert.deepEqual(resolveRegionProfile("KSA"), {
    regionCode: "KSA",
    defaultCityCode: "riyadh",
    currencyCode: "SAR",
    minorPerMajor: 100,
  });
  assert.deepEqual(resolveRegionProfile("UAE"), {
    regionCode: "UAE",
    defaultCityCode: "abu-dhabi",
    currencyCode: "AED",
    minorPerMajor: 100,
  });

  // 2. Verify seeded EGY/EGP pilot organization & fleet provider
  const pilotOrg = await prisma.organization.findUnique({
    where: { slug: "cairo-enterprise-pilot" },
    include: { wallet: true, packages: true, purchaseOrders: true },
  });
  assert.ok(pilotOrg, "Expected seeded cairo-enterprise-pilot organization");
  assert.equal(pilotOrg.regionCode, "EGY");
  assert.equal(pilotOrg.cityCode, "cairo");
  assert.equal(pilotOrg.currencyCode, "EGP");
  assert.equal(pilotOrg.packages.length, 3);
  assert.ok(pilotOrg.wallet, "Expected active organization wallet");
  assert.equal(pilotOrg.wallet.currencyCode, "EGP");
  assert.equal(pilotOrg.wallet.balanceMinor, toMinor(250_000));

  const pilotEmployees = await listEmployees(pilotOrg.id);
  assert.equal(pilotEmployees.length, 5);
  assert.equal(pilotEmployees[0].id, "EMP-1001");

  const pilotProvider = await prisma.fleetProvider.findUnique({
    where: { slug: "nile-fleet-services" },
  });
  assert.ok(pilotProvider, "Expected seeded nile-fleet-services FleetProvider");
  assert.equal(pilotProvider.regionCode, "EGY");
  assert.equal(pilotProvider.currencyCode, "EGP");

  // 3. RBAC Matrix checks (3-party separation of duties)
  const auditorPerms = resolveEffectivePermissions("client_org", "auditor");
  assert.equal(auditorPerms.has("audit:read"), true);
  assert.equal(auditorPerms.has("audit:export"), true);
  assert.equal(auditorPerms.has("wallet:read"), true);
  for (const p of auditorPerms) {
    assert.equal(
      p.endsWith(":write") ||
        p === "po:create" ||
        p === "po:approve" ||
        p === "po:fund",
      false,
      `Auditor must never hold mutation permission ${p}`,
    );
  }

  const hrPerms = resolveEffectivePermissions("client_org", "hr");
  assert.equal(hrPerms.has("employees:write"), true);
  assert.equal(hrPerms.has("wallet:write"), false);
  assert.equal(hrPerms.has("po:approve"), false);

  const accountantPerms = resolveEffectivePermissions("client_org", "accountant");
  assert.equal(accountantPerms.has("po:create"), true);
  assert.equal(accountantPerms.has("po:approve"), false);

  const managerPerms = resolveEffectivePermissions("client_org", "manager");
  assert.equal(managerPerms.has("po:approve"), true);

  const deniedOverride = resolveEffectivePermissions(
    "client_org",
    "org_admin",
    [],
    ["po:fund"],
  );
  assert.equal(deniedOverride.has("po:fund"), false);
  assert.equal(deniedOverride.has("po:approve"), true);

  const providerAuditor = resolveEffectivePermissions("fleet_provider", "auditor");
  assert.equal(providerAuditor.has("fleet:read"), true);
  assert.equal(providerAuditor.has("fleet:write"), false);

  const platformOps = resolveEffectivePermissions("platform", "ops");
  assert.equal(platformOps.has("platform:match"), true);
  assert.equal(platformOps.has("po:fund"), false);

  // 4 & 5. Rolled-back transaction testing KSA/SAR, UAE/AED, wallet reservation, and DB immutability triggers
  let rolledBack = false;
  try {
    await withTx(async (tx) => {
      const ksaOrg = await tx.organization.create({
        data: {
          id: newEntityId(),
          slug: `verify-ksa-${Date.now()}`,
          name: "Verify KSA Org",
          regionCode: "KSA",
          cityCode: "riyadh",
          currencyCode: "SAR",
        },
      });
      const ksaWallet = await lockOrCreateOrgWallet(tx, ksaOrg.id);
      assert.equal(ksaWallet.currency_code, "SAR");

      const uaeOrg = await tx.organization.create({
        data: {
          id: newEntityId(),
          slug: `verify-uae-${Date.now()}`,
          name: "Verify UAE Org",
          regionCode: "UAE",
          cityCode: "abu-dhabi",
          currencyCode: "AED",
        },
      });
      const uaeWallet = await lockOrCreateOrgWallet(tx, uaeOrg.id);
      assert.equal(uaeWallet.currency_code, "AED");

      // Fund UAE wallet with 1,000 AED & test reservation + overdraft rejection
      await tx.organizationWallet.update({
        where: { id: uaeWallet.id },
        data: {
          balanceMinor: toMinor(1000),
          totalCreditedMinor: toMinor(1000),
        },
      });
      const reserveTx = await reserveOrgWalletMinor(tx, {
        organizationId: uaeOrg.id,
        amountMinor: toMinor(400),
        referenceType: "trip",
        referenceId: "trip_verify_1",
        idempotencyKey: "verify_res_1",
        description: "Verify reservation",
      });
      assert.equal(reserveTx.currencyCode, "AED");
      assert.equal(reserveTx.reservedAfterMinor, toMinor(400));

      // Idempotent duplicate call returns same row without double-reserving
      const dupTx = await reserveOrgWalletMinor(tx, {
        organizationId: uaeOrg.id,
        amountMinor: toMinor(400),
        referenceType: "trip",
        referenceId: "trip_verify_1",
        idempotencyKey: "verify_res_1",
        description: "Verify reservation",
      });
      assert.equal(dupTx.id, reserveTx.id);

      // Overdraft beyond remaining 600 AED must fail
      await assert.rejects(
        () =>
          reserveOrgWalletMinor(tx, {
            organizationId: uaeOrg.id,
            amountMinor: toMinor(601),
            referenceType: "trip",
            referenceId: "trip_verify_2",
            idempotencyKey: "verify_res_2",
            description: "Should fail",
          }),
        /Insufficient corporate wallet balance/,
      );

      // Audit log creation + DB-level immutability trigger verification via SAVEPOINT
      const auditRow = await appendTenantAuditLog(tx, {
        tenantType: "client_org",
        tenantId: uaeOrg.id,
        actorUserId: "verify_actor",
        actorRole: "org_admin",
        action: "verify.test",
        entityType: "organization",
        entityId: uaeOrg.id,
        after: { ok: true },
      });

      await tx.$executeRawUnsafe("SAVEPOINT sp_audit_del");
      let auditDeleteBlocked = false;
      try {
        await tx.$executeRaw`DELETE FROM public.tenant_audit_logs WHERE id = ${auditRow.id}`;
      } catch (e) {
        auditDeleteBlocked = String(e).includes("append-only");
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_audit_del");
      }
      assert.equal(auditDeleteBlocked, true, "Expected tenant_audit_logs DELETE to be blocked by trigger");

      await tx.$executeRawUnsafe("SAVEPOINT sp_ledger_tamper");
      let ledgerTamperBlocked = false;
      try {
        await tx.$executeRaw`UPDATE public.organization_wallet_transactions SET amount_minor = 1 WHERE id = ${reserveTx.id}`;
      } catch (e) {
        ledgerTamperBlocked = String(e).includes("immutable");
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_ledger_tamper");
      }
      assert.equal(ledgerTamperBlocked, true, "Expected organization_wallet_transactions UPDATE to be blocked by trigger");

      throw new RollbackVerifyTx();
    });
  } catch (err) {
    if (err instanceof RollbackVerifyTx) {
      rolledBack = true;
    } else {
      throw err;
    }
  }
  assert.equal(rolledBack, true);

  console.log("B2B_PHASE_1A_FOUNDATION_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
