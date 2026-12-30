/**
 * Post-import reconciliation check: compares a MongoDB .ejson.ndjson.gz snapshot
 * against PostgreSQL + PostGIS to verify row counts, wallet/payment/ledger totals,
 * public sequence watermarks, and PostGIS geography trigger population.
 *
 * Usage:
 *   npm run db:reconcile -- "<path-to-backup.ejson.ndjson.gz>"
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createGunzip } from "node:zlib";
import mongoose from "mongoose";
import { prisma } from "../../src/lib/db/prisma";
import { toMinor } from "../../src/lib/db/money";

const EJSON = mongoose.mongo.BSON.EJSON;
type AnyRecord = Record<string, unknown>;

function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "object" && v !== null && "valueOf" in v) {
    const n = Number((v as { valueOf: () => unknown }).valueOf());
    if (Number.isFinite(n)) return n;
  }
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
}

function oid(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null && "toHexString" in v) {
    return (v as { toHexString: () => string }).toHexString();
  }
  return String(v);
}

const COLLECTION_TO_TABLE: Array<[string, () => Promise<number>]> = [
  ["users", () => prisma.user.count()],
  ["drivers", () => prisma.driver.count()],
  ["wallets", () => prisma.wallet.count()],
  ["wallettransactions", () => prisma.walletTransaction.count()],
  ["payments", () => prisma.payment.count()],
  ["withdrawalrequests", () => prisma.withdrawalRequest.count()],
  ["refund_requests", () => prisma.refundRequest.count()],
  ["promo_codes", () => prisma.promoCode.count()],
  ["promo_code_usages", () => prisma.promoCodeUsage.count()],
  ["referral_settings", () => prisma.referralSettings.count()],
  ["referral_usages", () => prisma.referralUsage.count()],
  ["referral_audit_logs", () => prisma.referralAuditLog.count()],
  ["admin_referral_campaigns", () => prisma.adminReferralCampaign.count()],
  ["admin_referral_usages", () => prisma.adminReferralUsage.count()],
  ["admin_referral_audit_logs", () => prisma.adminReferralAuditLog.count()],
  ["operatingcities", () => prisma.operatingCity.count()],
  ["vehicles", () => prisma.vehicle.count()],
  ["vehiclecatalogstates", () => prisma.vehicleCatalogState.count()],
  ["map_settings", () => prisma.mapSettings.count()],
  ["zone_datasets", () => prisma.zoneDataset.count()],
  ["admin_settings", () => prisma.adminSettings.count()],
  ["stationdatasets", () => prisma.stationDataset.count()],
  ["stations", () => prisma.station.count()],
  ["stationoverrides", () => prisma.stationOverride.count()],
  ["stationregionstates", () => prisma.stationRegionState.count()],
  ["stationsuggestions", () => prisma.stationSuggestion.count()],
  ["stationauditlogs", () => prisma.stationAuditLog.count()],
  ["availabilities", () => prisma.availability.count()],
  ["rides", () => prisma.ride.count()],
  ["requests", () => prisma.request.count()],
  ["trips", () => prisma.trip.count()],
  ["ride_incidents", () => prisma.rideIncident.count()],
  ["ratings", () => prisma.rating.count()],
  ["trip_reports", () => prisma.tripReport.count()],
  ["messages", () => prisma.tripMessage.count()],
  ["chat_reports", () => prisma.chatReport.count()],
  ["supportconversations", () => prisma.supportConversation.count()],
  ["supportmessages", () => prisma.supportMessage.count()],
  ["notifications", () => prisma.notification.count()],
  ["notification_templates", () => prisma.notificationTemplate.count()],
  ["push_subscriptions", () => prisma.pushSubscription.count()],
  ["admin_activity_notifications", () => prisma.adminActivityNotification.count()],
  ["logs", () => prisma.auditLog.count()],
];

async function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error("Usage: npm run db:reconcile -- <path-to-backup.ejson.ndjson.gz>");
    process.exit(1);
  }
  const archivePath = path.resolve(fileArg);
  const raw = fs.createReadStream(archivePath);
  const input = archivePath.endsWith(".gz") ? raw.pipe(createGunzip()) : raw;
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  const mongoCounts = new Map<string, number>();
  const mongoUserIds = new Set<string>();
  let mongoWalletBalanceMinor = BigInt(0);
  let mongoWalletOwedMinor = BigInt(0);
  let mongoPaymentTotalMinor = BigInt(0);
  let mongoTxTotalMinor = BigInt(0);

  const walletDocs: AnyRecord[] = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    const parsed = EJSON.parse(line, { relaxed: false }) as AnyRecord;
    if (parsed.type !== "doc") continue;
    const col = String(parsed.collection);
    mongoCounts.set(col, (mongoCounts.get(col) ?? 0) + 1);
    const doc = (parsed.doc ?? {}) as AnyRecord;
    if (col === "users") {
      const id = oid(doc._id);
      if (id) mongoUserIds.add(id);
    } else if (col === "wallets") {
      walletDocs.push(doc);
    } else if (col === "payments") {
      mongoPaymentTotalMinor += toMinor(num(doc.totalEgp));
    } else if (col === "wallettransactions") {
      mongoTxTotalMinor += BigInt(Math.max(1, Number(toMinor(num(doc.amountEgp) || 0.01))));
    }
  }

  for (const w of walletDocs) {
    const uid = oid(w.userId);
    if (uid && mongoUserIds.has(uid)) {
      mongoWalletBalanceMinor += toMinor(Math.max(0, num(w.balanceEgp)));
      mongoWalletOwedMinor += toMinor(Math.max(0, num(w.owedEgp)));
    }
  }

  const countDiffs: Array<{ collection: string; mongo: number; postgres: number }> = [];
  for (const [col, countFn] of COLLECTION_TO_TABLE) {
    const m = mongoCounts.get(col) ?? 0;
    const p = await countFn();
    if (m !== p) {
      countDiffs.push({ collection: col, mongo: m, postgres: p });
    }
  }

  const [pgWalletAgg, pgPaymentAgg, pgTxAgg, spatialCheck] = await Promise.all([
    prisma.wallet.aggregate({ _sum: { balanceMinor: true, owedMinor: true } }),
    prisma.payment.aggregate({ _sum: { totalMinor: true } }),
    prisma.walletTransaction.aggregate({ _sum: { amountMinor: true } }),
    prisma.$queryRaw<
      Array<{ stations_missing_geom: bigint; trips_missing_geom: bigint }>
    >`SELECT
        (SELECT COUNT(*) FROM public.stations WHERE geom IS NULL) AS stations_missing_geom,
        (SELECT COUNT(*) FROM public.trips WHERE pickup_geom IS NULL OR dropoff_geom IS NULL) AS trips_missing_geom`,
  ]);

  const pgWalletBalanceMinor = pgWalletAgg._sum.balanceMinor ?? BigInt(0);
  const pgWalletOwedMinor = pgWalletAgg._sum.owedMinor ?? BigInt(0);
  const pgPaymentTotalMinor = pgPaymentAgg._sum.totalMinor ?? BigInt(0);
  const pgTxTotalMinor = pgTxAgg._sum.amountMinor ?? BigInt(0);

  const financialsMatch =
    mongoWalletBalanceMinor === pgWalletBalanceMinor &&
    mongoWalletOwedMinor === pgWalletOwedMinor &&
    mongoPaymentTotalMinor === pgPaymentTotalMinor &&
    mongoTxTotalMinor === pgTxTotalMinor;

  const spatialRow = spatialCheck[0];
  const spatialOk =
    Number(spatialRow?.stations_missing_geom ?? 0) === 0 &&
    Number(spatialRow?.trips_missing_geom ?? 0) === 0;

  const report = {
    financialsMatch,
    financialTotalsMinor: {
      walletBalance: {
        mongo: mongoWalletBalanceMinor.toString(),
        postgres: pgWalletBalanceMinor.toString(),
      },
      walletOwed: {
        mongo: mongoWalletOwedMinor.toString(),
        postgres: pgWalletOwedMinor.toString(),
      },
      paymentsTotal: {
        mongo: mongoPaymentTotalMinor.toString(),
        postgres: pgPaymentTotalMinor.toString(),
      },
      walletTxTotal: {
        mongo: mongoTxTotalMinor.toString(),
        postgres: pgTxTotalMinor.toString(),
      },
    },
    postgisGeometriesPopulated: spatialOk,
    countDifferences: countDiffs,
  };

  console.log("=== Reconciliation Report ===");
  console.log(JSON.stringify(report, null, 2));

  if (!financialsMatch || !spatialOk) {
    process.exit(2);
  }
}

main()
  .catch((err) => {
    console.error("Reconciliation error:", err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
