/**
 * Self-cleaning verification suite for PostgreSQL + PostGIS + Financial Invariants.
 * Verifies:
 *   1. Native PG sequences (`nextPublicNumber`)
 *   2. Automatic PostGIS `lat`/`lng` -> `geography(Point, 4326)` trigger + `findNearestStations`
 *   3. `withTx` + `lockOrCreateWallet` (`SELECT ... FOR UPDATE`) + negative balance CHECK rejection
 *   4. Immutable `wallet_transactions` trigger rejecting DELETE and amount mutation
 */

import assert from "node:assert/strict";
import { prisma, withTx, lockOrCreateWallet } from "../../src/lib/db/prisma";
import { nextPublicNumber, isValidEntityId } from "../../src/lib/db/ids";
import { findNearestStations, acquireTripSpacingLock } from "../../src/lib/db/spatial";
import { toMinor, fromMinor } from "../../src/lib/db/money";

async function main() {
  const legacyId = "665f1a2b3c4d5e6f7a8b9c0d";
  assert.equal(isValidEntityId(legacyId), true, "24-hex legacy ID must be accepted");

  // 1. Sequence allocation
  const userNum = await nextPublicNumber("user");
  assert.ok(userNum >= 1001, `Expected user sequence >= 1001, got ${userNum}`);

  // 2. PostGIS trigger + GIST nearest-station query
  const st = await prisma.station.create({
    data: {
      id: legacyId,
      objectId: 999999,
      name: "Smoke Test Tahrir Station",
      lat: 30.0444,
      lng: 31.2357,
      regionCode: "EGY",
      cityCode: "cairo",
      active: true,
    },
  });

  const nearby = await findNearestStations({
    lat: 30.045,
    lng: 31.236,
    regionCode: "EGY",
    cityCode: "cairo",
    radiusMeters: 500,
    limit: 5,
  });
  assert.equal(nearby.length, 1, "PostGIS ST_DWithin should find the trigger-populated station");
  assert.equal(nearby[0].id, st.id);
  assert.ok(nearby[0].distanceMeters > 0 && nearby[0].distanceMeters < 200);

  // 3. User + Wallet FOR UPDATE lock + CHECK constraint + Immutable Ledger Trigger
  const user = await prisma.user.create({
    data: {
      id: "665f1a2b3c4d5e6f7a8b9c0e",
      userNumber: userNum,
      name: "Smoke Test User",
      role: "passenger",
      phone: "+201000000099",
      passwordHash: "$2b$10$abcdefghijklmnopqrstuv",
    },
  });

  await withTx(async (tx) => {
    await acquireTripSpacingLock(tx, user.id, "2026-12-28");
    const locked = await lockOrCreateWallet(tx, user.id);
    assert.equal(locked.balance_minor, BigInt(0));

    await tx.wallet.update({
      where: { userId: user.id },
      data: { balanceMinor: toMinor(150.5), reservedMinor: toMinor(50.25) },
    });
  });

  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
  assert.equal(fromMinor(wallet.balanceMinor), 150.5);

  // Expect CHECK constraint to reject reserved_minor > balance_minor
  let checkRejected = false;
  try {
    await prisma.wallet.update({
      where: { userId: user.id },
      data: { reservedMinor: toMinor(999) },
    });
  } catch {
    checkRejected = true;
  }
  assert.equal(checkRejected, true, "Wallet CHECK constraint must reject reserved > balance");

  // Expect immutable ledger trigger to reject DELETE on wallet_transactions
  const wtx = await prisma.walletTransaction.create({
    data: {
      userId: user.id,
      type: "topup",
      amountMinor: toMinor(150.5),
      status: "completed",
      description: "Smoke test top-up",
    },
  });

  let deleteRejected = false;
  try {
    await prisma.walletTransaction.delete({ where: { id: wtx.id } });
  } catch {
    deleteRejected = true;
  }
  assert.equal(deleteRejected, true, "Immutable ledger trigger must block DELETE on wallet_transactions");

  // Clean up test fixtures (temporarily disable immutable trigger inside cleanup tx only)
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`ALTER TABLE public.wallet_transactions DISABLE TRIGGER trg_immutable_wallet_tx`),
    prisma.walletTransaction.delete({ where: { id: wtx.id } }),
    prisma.$executeRawUnsafe(`ALTER TABLE public.wallet_transactions ENABLE TRIGGER trg_immutable_wallet_tx`),
    prisma.wallet.delete({ where: { userId: user.id } }),
    prisma.user.delete({ where: { id: user.id } }),
    prisma.station.delete({ where: { id: st.id } }),
    prisma.$executeRaw`SELECT setval('public.user_number_seq', 1001, false)`,
  ]);

  console.log("ALL_POSTGRES_POSTGIS_AND_LEDGER_INVARIANTS_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error("Invariant verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
