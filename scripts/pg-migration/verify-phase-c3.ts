/**
 * Phase C3 live integration verification against migrated PostgreSQL 16 + PostGIS data.
 * Verifies:
 *   1. Real migrated Wallets, WalletTransactions, Payments + Timelines, Withdrawals, Refunds, Promos & Referrals
 *   2. Polymorphic `resolvePayableBooking()` & `getBookingStatus()` for standalone Trips and Request groups
 *   3. `reconcileWalletFromLedger()` on real migrated wallets
 *   4. Admin transaction query builder (`buildTxWhere`) across search, category, and refundable filters
 *   5. Transactional financial invariants (row-level `lockOrCreateWallet`, promo slot claim/release,
 *      single in-flight payment partial unique index, and immutable `wallet_transactions` trigger)
 *      inside a rolled-back transaction so migrated production totals stay 100% untouched.
 */

import assert from "node:assert/strict";
import { lockOrCreateWallet, prisma, withTx } from "../../src/lib/db/prisma";
import { newEntityId } from "../../src/lib/db/ids";
import { fromMinor, toMinor } from "../../src/lib/db/money";
import {
  appendPaymentTimeline,
  findPaymentWithTimeline,
  isPrismaUniqueViolation,
  mapPaymentToDto,
  mapRefundRequestToDto,
  mapWalletToDto,
  mapWalletTxToDto,
  mapWithdrawalRequestToDto,
} from "../../src/lib/repositories/ledger.repo";
import {
  claimPromoCodeSlot,
  decrementPromoCodeSlot,
  mapPromoCodeToDto,
} from "../../src/lib/repositories/growth.repo";
import { resolvePayableBooking } from "../../src/lib/payments/resolveBooking";
import { getBookingStatus } from "../../src/lib/services/booking-status";
import { reconcileWalletFromLedger } from "../../src/lib/wallet/wallet";
import { validateAndPreviewPromoCode } from "../../src/lib/promoCode";
import { getOrCreateReferralSettings } from "../../src/lib/referral";
import {
  buildTxWhere,
  parseFilters,
} from "../../src/app/api/admin/transactions/route";

class RollbackTestTx extends Error {
  constructor() {
    super("INTENTIONAL_TEST_ROLLBACK");
  }
}

async function main() {
  // 1. Verify migrated financial aggregates & DTO mappers
  const [walletCount, txCount, paymentCount, promoCount] = await Promise.all([
    prisma.wallet.count(),
    prisma.walletTransaction.count(),
    prisma.payment.count(),
    prisma.promoCode.count(),
  ]);
  assert.equal(walletCount, 68, `Expected 68 migrated wallets, got ${walletCount}`);
  assert.equal(txCount, 239, `Expected 239 migrated wallet_transactions, got ${txCount}`);
  assert.equal(paymentCount, 165, `Expected 165 migrated payments, got ${paymentCount}`);
  assert.equal(promoCount, 7, `Expected 7 migrated promo_codes, got ${promoCount}`);

  const sampleWallet = await prisma.wallet.findFirst({
    where: { balanceMinor: { gt: BigInt(0) } },
  });
  assert.ok(sampleWallet, "Expected a migrated wallet with positive balance");
  const walletDto = mapWalletToDto(sampleWallet);
  assert.equal(walletDto.id, sampleWallet.id);
  assert.ok(walletDto.balanceEgp > 0);

  const samplePayment = await prisma.payment.findFirst({
    where: { overallStatus: "paid" },
  });
  assert.ok(samplePayment, "Expected a migrated paid payment");
  const fullPayment = await findPaymentWithTimeline(samplePayment.id);
  assert.ok(fullPayment, "findPaymentWithTimeline must load payment");
  const paymentDto = mapPaymentToDto(fullPayment);
  assert.equal(paymentDto._id, samplePayment.id);
  assert.ok(paymentDto.totalEgp >= 0);

  const sampleTx = await prisma.walletTransaction.findFirst();
  assert.ok(sampleTx);
  assert.equal(mapWalletTxToDto(sampleTx).id, sampleTx.id);

  const sampleWithdrawal = await prisma.withdrawalRequest.findFirst();
  assert.ok(sampleWithdrawal);
  assert.equal(mapWithdrawalRequestToDto(sampleWithdrawal).id, sampleWithdrawal.id);

  const sampleRefundReq = await prisma.refundRequest.findFirst();
  assert.ok(sampleRefundReq);
  assert.equal(mapRefundRequestToDto(sampleRefundReq).id, sampleRefundReq.id);

  // 2. Polymorphic resolvePayableBooking & getBookingStatus (Trip vs Request)
  const standaloneTrip = await prisma.trip.findFirst({
    where: { requestId: null },
  });
  assert.ok(standaloneTrip, "Expected at least one standalone trip");
  const resolvedTrip = await resolvePayableBooking(
    standaloneTrip.id,
    standaloneTrip.userId,
  );
  assert.ok(resolvedTrip && resolvedTrip.kind === "trip");
  assert.equal(resolvedTrip.amountEgp, fromMinor(standaloneTrip.priceMinor));
  const tripBookingStatus = await getBookingStatus(
    standaloneTrip.userId,
    standaloneTrip.id,
  );
  assert.ok(tripBookingStatus);
  assert.equal(tripBookingStatus.id, standaloneTrip.id);

  const sampleReq = await prisma.request.findFirst();
  assert.ok(sampleReq, "Expected migrated requests");
  const resolvedReq = await resolvePayableBooking(
    sampleReq.id,
    sampleReq.userId,
  );
  assert.ok(resolvedReq && resolvedReq.kind === "request");
  assert.equal(resolvedReq.amountEgp, fromMinor(sampleReq.amountMinor));

  // 3. Wallet ledger reconciliation & referral settings
  const recon = await reconcileWalletFromLedger(sampleWallet.userId, false);
  assert.equal(recon.repaired, false);
  assert.ok(typeof recon.expected.balanceEgp === "number");

  const refSettings = await getOrCreateReferralSettings("passenger");
  assert.ok(refSettings.referrerBonusAmount >= 0);

  // 4. Promo preview & admin transaction filter builder
  const samplePromo = await prisma.promoCode.findFirst();
  assert.ok(samplePromo);
  assert.equal(mapPromoCodeToDto(samplePromo).code, samplePromo.code);
  const preview = await validateAndPreviewPromoCode(samplePromo.code);
  assert.equal(typeof preview.valid, "boolean");

  const txWhere = await buildTxWhere(
    parseFilters(
      new URLSearchParams(
        "financialView=refundable&paymentMethod=mixed&descriptionCategory=referrer_bonus",
      ),
    ),
  );
  const filteredCount = await prisma.walletTransaction.count({ where: txWhere });
  assert.ok(filteredCount >= 0);

  // 5. Rolled-back transactional stress test of PG financial invariants
  let rollbackHappened = false;
  try {
    await withTx(async (tx) => {
      // 5a. Row-level wallet lock + reserve + capture math
      const locked = await lockOrCreateWallet(tx, sampleWallet.userId);
      assert.equal(locked.balance_minor, sampleWallet.balanceMinor);

      // 5b. Promo atomic slot claim & release
      const tempPromo = await tx.promoCode.create({
        data: {
          id: newEntityId(),
          code: `TESTC3-${Date.now()}`,
          discountType: "fixed",
          discountValue: 25,
          maxUses: 1,
          usedCount: 0,
          isActive: true,
        },
      });
      const firstClaim = await claimPromoCodeSlot(tx, tempPromo.code);
      assert.ok(firstClaim, "First promo claim within maxUses=1 must succeed");
      const exhaustedClaim = await claimPromoCodeSlot(tx, tempPromo.code);
      assert.equal(exhaustedClaim, null, "Second claim beyond maxUses=1 must be rejected");
      await decrementPromoCodeSlot(tx, tempPromo.id);
      const reClaim = await claimPromoCodeSlot(tx, tempPromo.code);
      assert.ok(reClaim, "Claim after slot release must succeed");

      // 5c. Partial unique index `payments_one_inflight_per_booking_idx`
      const fakeBookingId = newEntityId();
      const p1 = await tx.payment.create({
        data: {
          id: newEntityId(),
          userId: sampleWallet.userId,
          bookingId: fakeBookingId,
          currencyCode: "EGP",
          totalMinor: toMinor(120),
          walletAmountMinor: toMinor(20),
          gatewayAmountMinor: toMinor(100),
          walletStatus: "reserved",
          gatewayStatus: "pending",
          overallStatus: "kashier_pending",
        },
      });
      await appendPaymentTimeline(tx, p1.id, {
        event: "payment_created",
        detail: "Phase C3 verification",
      });

      // Use a SAVEPOINT so the expected unique violation doesn't abort the outer PG transaction
      await tx.$executeRawUnsafe("SAVEPOINT sp_inflight_dup");
      let duplicateBlocked = false;
      try {
        await tx.payment.create({
          data: {
            id: newEntityId(),
            userId: sampleWallet.userId,
            bookingId: fakeBookingId,
            currencyCode: "EGP",
            totalMinor: toMinor(120),
            overallStatus: "created",
          },
        });
      } catch (err) {
        duplicateBlocked = isPrismaUniqueViolation(err);
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_inflight_dup");
      }
      assert.equal(
        duplicateBlocked,
        true,
        "Second concurrent in-flight payment for same bookingId must fail P2002",
      );

      // 5d. Immutable wallet_transactions trigger (`trg_immutable_wallet_tx`)
      const tempLedger = await tx.walletTransaction.create({
        data: {
          id: newEntityId(),
          userId: sampleWallet.userId,
          type: "topup",
          amountMinor: toMinor(50),
          status: "pending",
          description: "Phase C3 immutability test",
        },
      });
      // Updating status & balanceAfterMinor is permitted
      await tx.walletTransaction.update({
        where: { id: tempLedger.id },
        data: { status: "completed", balanceAfterMinor: locked.balance_minor },
      });

      // Mutating amountMinor MUST be blocked by trigger
      await tx.$executeRawUnsafe("SAVEPOINT sp_immutable_tx");
      let tamperBlocked = false;
      try {
        await tx.walletTransaction.update({
          where: { id: tempLedger.id },
          data: { amountMinor: toMinor(999) },
        });
      } catch {
        tamperBlocked = true;
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_immutable_tx");
      }
      assert.equal(
        tamperBlocked,
        true,
        "trg_immutable_wallet_tx must block mutating amount_minor",
      );

      throw new RollbackTestTx();
    });
  } catch (err) {
    if (err instanceof RollbackTestTx) {
      rollbackHappened = true;
    } else {
      throw err;
    }
  }
  assert.equal(rollbackHappened, true);

  // Confirm DB counts remain completely unchanged after rollback
  assert.equal(await prisma.payment.count(), 165);
  assert.equal(await prisma.walletTransaction.count(), 239);

  console.log(
    JSON.stringify({
      ok: true,
      wallets: walletCount,
      walletTransactions: txCount,
      payments: paymentCount,
      promoCodes: promoCount,
      standaloneTripResolvedId: standaloneTrip.id,
      requestResolvedId: sampleReq.id,
      inFlightUniqueGuardVerified: true,
      immutableLedgerTriggerVerified: true,
    }),
  );
  console.log("PHASE_C3_FINANCIAL_CORE_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error("Phase C3 verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
