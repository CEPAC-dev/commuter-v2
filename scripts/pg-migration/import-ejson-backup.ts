/**
 * Deterministic, non-destructive MongoDB EJSON (.ejson.ndjson.gz) -> PostgreSQL/PostGIS importer.
 *
 * Usage:
 *   npm run db:import-backup -- "<path-to-backup.ejson.ndjson.gz>"
 *
 * Never connects to or modifies MongoDB. Reads the offline backup archive exported from
 * /admin/backups, imports all in-scope tables in topological FK order, normalizes embedded
 * arrays, transfers GridFS uploads (if included) via putMediaObject(), and seeds native
 * PostgreSQL public sequences above the highest migrated numbers.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createGunzip } from "node:zlib";
import mongoose from "mongoose";
import {
  Prisma,
  type CurrencyCode,
  type DiscountType,
  type DriverVerificationStatus,
  type Gender,
  type PaymentGatewayLegStatus,
  type PaymentOverallStatus,
  type PaymentWalletLegStatus,
  type PayoutMethod,
  type ReferralClaimType,
  type RegionCode,
  type RideType,
  type UserRole,
  type WalletStatus,
  type WalletTxStatus,
  type WalletTxType,
} from "@prisma/client";
import { prisma } from "../../src/lib/db/prisma";
import { toMinor, toOptionalMinor } from "../../src/lib/db/money";
import { putMediaObject } from "../../src/lib/storage/mediaStorage";

const EJSON = mongoose.mongo.BSON.EJSON;

type AnyRecord = Record<string, unknown>;

const EPHEMERAL_COLLECTIONS = new Set([
  "smsotps",
  "securityratelimits",
  "driverlocations",
  "ridelocationsamples",
  "tripshares",
  "chat_read_states",
  "trip_spacing_locks",
]);

const EXCLUDED_COLLECTIONS = new Set([
  "testRides",
  "backupruns",
  "backuprunnerstate",
]);

// ---------------------------------------------------------------------------
// BSON / EJSON Coercion Helpers
// ---------------------------------------------------------------------------

function oid(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "object" && v !== null) {
    if ("toHexString" in v && typeof (v as { toHexString: () => string }).toHexString === "function") {
      return (v as { toHexString: () => string }).toHexString();
    }
    if ("$oid" in v && typeof (v as { $oid: unknown }).$oid === "string") {
      return (v as { $oid: string }).$oid;
    }
  }
  const s = String(v).trim();
  return s && s !== "[object Object]" ? s : null;
}

function reqOid(v: unknown, label: string): string {
  const id = oid(v);
  if (!id) throw new Error(`Missing required ID for ${label}`);
  return id;
}

function str(v: unknown, fallback = ""): string {
  if (v === null || v === undefined) return fallback;
  return String(v);
}

function optStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s.length > 0 ? s : null;
}

function num(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "object" && v !== null) {
    if ("valueOf" in v) {
      const val = Number((v as { valueOf: () => unknown }).valueOf());
      if (Number.isFinite(val)) return val;
    }
    const n = Number(String(v));
    if (Number.isFinite(n)) return n;
  }
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = num(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
}

function int(v: unknown, fallback = 0): number {
  return Math.trunc(num(v, fallback));
}

function optInt(v: unknown): number | null {
  const n = optNum(v);
  return n === null ? null : Math.trunc(n);
}

function bool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (v === null || v === undefined) return fallback;
  return Boolean(v);
}

function dt(v: unknown, fallback?: Date): Date {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (fallback) return fallback;
  return new Date();
}

function optDt(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function strArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => oid(x) ?? str(x)).filter((s) => s.length > 0);
}

function intArr(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => int(x)).filter((n) => Number.isFinite(n));
}

function regionEnum(v: unknown): RegionCode | null {
  const s = optStr(v)?.toUpperCase();
  if (s === "EGY" || s === "KSA" || s === "UAE") return s;
  if (s?.startsWith("EG-")) return "EGY";
  if (s?.startsWith("AE-")) return "UAE";
  if (s?.startsWith("SA-")) return "KSA";
  return null;
}

function cityOrLegacy(rawRegion: unknown, rawCity: unknown): string {
  const city = str(rawCity).toLowerCase();
  if (city) return city;
  const r = optStr(rawRegion)?.toUpperCase();
  if (r === "EG-CAIRO") return "cairo";
  if (r === "AE-ABU-DHABI") return "abu-dhabi";
  return "";
}

function regionArr(v: unknown): RegionCode[] {
  if (!Array.isArray(v)) return [];
  return v.map(regionEnum).filter((r): r is RegionCode => r !== null);
}

function currencyEnum(v: unknown, fallback: CurrencyCode = "EGP"): CurrencyCode {
  const s = optStr(v)?.toUpperCase();
  if (s === "EGP" || s === "SAR" || s === "AED") return s;
  return fallback;
}

function genderEnum(v: unknown): Gender | null {
  const s = optStr(v)?.toLowerCase();
  if (s === "male" || s === "female") return s;
  return null;
}

function roleEnum(v: unknown, fallback: UserRole = "passenger"): UserRole {
  const s = optStr(v)?.toLowerCase();
  if (s === "passenger" || s === "driver" || s === "admin") return s;
  return fallback;
}

function rideTypeEnum(v: unknown): RideType {
  return optStr(v)?.toLowerCase() === "shared" ? "shared" : "private";
}

function payoutMethodEnum(v: unknown): PayoutMethod | null {
  const s = optStr(v)?.toLowerCase();
  if (s === "mobile_wallet" || s === "bank") return s;
  return null;
}

function discountTypeEnum(v: unknown): DiscountType {
  return optStr(v)?.toLowerCase() === "fixed" ? "fixed" : "percentage";
}

function nestedJson(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("toHexString" in v && typeof (v as { toHexString: () => string }).toHexString === "function") {
      return (v as { toHexString: () => string }).toHexString();
    }
    if ("buffer" in v && v.buffer instanceof Uint8Array) {
      return Buffer.from(v.buffer).toString("base64");
    }
    if ("_bsontype" in v) {
      const bt = (v as { _bsontype: string })._bsontype;
      if (bt === "Int32" || bt === "Double") {
        const val = Number((v as { valueOf: () => unknown }).valueOf());
        return Number.isFinite(val) ? val : 0;
      }
      if (bt === "Long" || bt === "Int64") {
        if ("toNumber" in v && typeof (v as { toNumber: () => number }).toNumber === "function") {
          return (v as { toNumber: () => number }).toNumber();
        }
        const val = Number(String(v));
        return Number.isFinite(val) ? val : String(v);
      }
      if (bt === "Decimal128") {
        const val = Number(String(v));
        return Number.isFinite(val) ? val : String(v);
      }
    }
    if (Array.isArray(v)) {
      return v.map((item) => nestedJson(item));
    }
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as AnyRecord)) {
      if (val !== undefined) {
        out[k] = nestedJson(val);
      }
    }
    return out;
  }
  return String(v);
}

function plainJson(v: unknown): Prisma.InputJsonValue {
  if (v === null || v === undefined) return Prisma.JsonNull as unknown as Prisma.InputJsonValue;
  return nestedJson(v) as Prisma.InputJsonValue;
}

function optJson(
  v: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (v === undefined) return undefined;
  if (v === null) return Prisma.DbNull;
  return nestedJson(v) as Prisma.InputJsonValue;
}

// ---------------------------------------------------------------------------
// Stream Reader
// ---------------------------------------------------------------------------

async function openLineReader(filePath: string) {
  const raw = fs.createReadStream(filePath);
  const input = filePath.endsWith(".gz") ? raw.pipe(createGunzip()) : raw;
  return readline.createInterface({ input, crlfDelay: Infinity });
}

async function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error("Usage: npm run db:import-backup -- <path-to-backup.ejson.ndjson.gz>");
    process.exit(1);
  }
  const archivePath = path.resolve(fileArg);
  if (!fs.existsSync(archivePath)) {
    console.error(`Archive not found: ${archivePath}`);
    process.exit(1);
  }

  console.log(`Reading backup archive: ${path.basename(archivePath)}`);
  const docsByCol = new Map<string, AnyRecord[]>();
  const expectedCounts = new Map<string, number>();
  let chunkLineCount = 0;
  let footerOk = false;

  const rl = await openLineReader(archivePath);
  for await (const line of rl) {
    if (!line.trim()) continue;
    const parsed = EJSON.parse(line, { relaxed: false }) as AnyRecord;
    const type = parsed.type;
    if (type === "collection") {
      const name = str(parsed.name);
      expectedCounts.set(name, int(parsed.expectedCount));
      if (!docsByCol.has(name)) docsByCol.set(name, []);
    } else if (type === "doc") {
      const col = str(parsed.collection);
      if (col === "uploads.chunks") {
        chunkLineCount += 1;
        continue; // streamed in Pass 2 to keep memory low
      }
      const list = docsByCol.get(col) ?? [];
      list.push((parsed.doc ?? {}) as AnyRecord);
      docsByCol.set(col, list);
    } else if (type === "footer") {
      footerOk = parsed.complete === true;
    }
  }

  if (!footerOk) {
    throw new Error("Backup archive is missing a valid complete:true footer; aborting import.");
  }

  const getDocs = (name: string) => docsByCol.get(name) ?? [];
  const stats = {
    imported: {} as Record<string, number>,
    skippedOrphans: [] as Array<{ collection: string; id: string; reason: string }>,
    nulledFks: 0,
    repairedNumbers: 0,
    supersededInflightPayments: 0,
  };

  const bump = (table: string, n = 1) => {
    stats.imported[table] = (stats.imported[table] ?? 0) + n;
  };

  // Known ID registries for safe FK resolution
  const userIds = new Set<string>();
  const promoIds = new Set<string>();
  const availabilityIds = new Set<string>();
  const rideIds = new Set<string>();
  const requestIds = new Set<string>();
  const tripIds = new Set<string>();
  const campaignIds = new Set<string>();
  const supportConvIds = new Set<string>();

  const fkOrNull = (set: Set<string>, id: string | null): string | null => {
    if (!id) return null;
    if (set.has(id)) return id;
    stats.nulledFks += 1;
    return null;
  };

  // ── 1. Config & Catalog ────────────────────────────────────────────────────
  for (const d of getDocs("operatingcities")) {
    const id = reqOid(d._id, "operatingcities._id");
    const regionCode = regionEnum(d.regionCode) ?? "EGY";
    const mc = (d.mapCenter ?? {}) as AnyRecord;
    const b = (d.bounds ?? {}) as AnyRecord;
    const payload = {
      cityCode: str(d.cityCode).toLowerCase(),
      regionCode,
      name: str(d.name),
      nameAr: str(d.nameAr),
      isCapital: bool(d.isCapital),
      active: bool(d.active, true),
      timezone: str(d.timezone, "Africa/Cairo"),
      mapCenterLat: num(mc.lat),
      mapCenterLng: num(mc.lng),
      mapZoom: int(d.mapZoom, 11),
      boundsMinLat: optNum(b.minLat),
      boundsMaxLat: optNum(b.maxLat),
      boundsMinLng: optNum(b.minLng),
      boundsMaxLng: optNum(b.maxLng),
      zoneFeatures: plainJson(d.zoneFeatures ?? []),
      zoneSourceName: str(d.zoneSourceName),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.operatingCity.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("operating_cities");
  }

  for (const d of getDocs("vehicles")) {
    const id = reqOid(d._id, "vehicles._id");
    const payload = {
      key: str(d.key),
      label: str(d.label),
      rate: num(d.rate),
      additionalRate: num(d.additional_rate),
      ride: rideTypeEnum(d.ride),
      buffer: int(d.buffer),
      window: int(d.window),
      capacity: int(d.capacity),
      occupancy: int(d.occupancy),
      minOccupancy: int(d.min_occupancy),
      minimumCharge: num(d.minimum_charge),
      vehicleTypeNum: int(d.vehicle_type),
      tripTypeNum: int(d.trip_type),
      regionCodes: regionArr(d.regionCodes),
      sortOrder: int(d.sortOrder),
      active: bool(d.active, true),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.vehicle.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("vehicles");

    await prisma.vehicleRegionConfig.deleteMany({ where: { vehicleId: id } });
    const rcs = Array.isArray(d.regionConfigs) ? (d.regionConfigs as AnyRecord[]) : [];
    for (const rc of rcs) {
      const regionCode = regionEnum(rc.regionCode);
      if (!regionCode) continue;
      const cityCode = str(rc.cityCode).trim().toLowerCase();
      await prisma.vehicleRegionConfig.upsert({
        where: {
          vehicleId_regionCode_cityCode: { vehicleId: id, regionCode, cityCode },
        },
        create: {
          vehicleId: id,
          regionCode,
          cityCode,
          currencyCode: currencyEnum(rc.currencyCode),
          pricingConfigured: bool(rc.pricingConfigured),
          active: bool(rc.active, true),
          rate: num(rc.rate),
          additionalRate: num(rc.additional_rate),
          buffer: int(rc.buffer),
          window: int(rc.window),
          capacity: int(rc.capacity),
          occupancy: int(rc.occupancy),
          minOccupancy: int(rc.min_occupancy),
          minimumCharge: num(rc.minimum_charge),
          vehicleTypeNum: int(rc.vehicle_type),
          tripTypeNum: int(rc.trip_type),
          sortOrder: int(rc.sortOrder),
        },
        update: {
          currencyCode: currencyEnum(rc.currencyCode),
          pricingConfigured: bool(rc.pricingConfigured),
          active: bool(rc.active, true),
          rate: num(rc.rate),
        },
      });
      bump("vehicle_region_configs");
    }
  }

  for (const d of getDocs("vehiclecatalogstates")) {
    const id = reqOid(d._id, "vehiclecatalogstates._id");
    await prisma.vehicleCatalogState.upsert({
      where: { id },
      create: { id, key: str(d.key), createdAt: dt(d.createdAt), updatedAt: dt(d.updatedAt) },
      update: { key: str(d.key), updatedAt: dt(d.updatedAt) },
    });
    bump("vehicle_catalog_states");
  }

  const mapSettingsByKey = new Map<
    string,
    { id: string; regionCode: RegionCode; cityCode: string; updatedAt: Date; doc: AnyRecord }
  >();
  for (const d of getDocs("map_settings")) {
    const id = reqOid(d._id, "map_settings._id");
    const rawRegion = str(d.regionCode).toUpperCase();
    let regionCode: RegionCode = regionEnum(d.regionCode) ?? "EGY";
    let cityCode = str(d.cityCode).toLowerCase();
    if (!cityCode && rawRegion === "EG-CAIRO") {
      regionCode = "EGY";
      cityCode = "cairo";
    } else if (!cityCode && rawRegion === "AE-ABU-DHABI") {
      regionCode = "UAE";
      cityCode = "abu-dhabi";
    }
    const updatedAt = dt(d.updatedAt);
    const key = `${regionCode}:${cityCode}`;
    const prev = mapSettingsByKey.get(key);
    if (!prev || updatedAt >= prev.updatedAt) {
      mapSettingsByKey.set(key, { id, regionCode, cityCode, updatedAt, doc: d });
    }
  }
  for (const { id, regionCode, cityCode, doc: d } of mapSettingsByKey.values()) {
    const payload = {
      regionCode,
      cityCode,
      provider: str(d.provider, "google"),
      canvasStyle: str(d.canvasStyle, "roadmap"),
      osmTheme: str(d.osmTheme, "app"),
      showStations: bool(d.showStations, true),
      stationAssignmentMode: str(d.stationAssignmentMode, "shared-vehicles"),
      directPointZoneIds: strArr(d.directPointZoneIds),
      stationZoneIds: strArr(d.stationZoneIds),
      showZones: bool(d.showZones),
      showZoneLabels: bool(d.showZoneLabels),
      maskOutsideZones: bool(d.maskOutsideZones),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.mapSettings.upsert({
      where: { regionCode_cityCode: { regionCode, cityCode } },
      create: { id, ...payload },
      update: payload,
    });
    bump("map_settings");
  }

  for (const d of getDocs("admin_settings")) {
    const id = reqOid(d._id, "admin_settings._id");
    const payload = {
      walletReserveMinor: toMinor(num(d.walletReserveAmount, 200)),
      defaultWithdrawalLimitMinor: toOptionalMinor(optNum(d.defaultWithdrawalLimit)),
      availabilityLockTime: str(d.availabilityLockTime, "17:00"),
      nomatchCutoffTime: str(d.nomatchCutoffTime, "23:00"),
      sharedRideWaitingListEnabled: bool(d.sharedRideWaitingListEnabled, true),
      sharedRideWaitingListEnabledUpdatedBy: oid(d.sharedRideWaitingListEnabledUpdatedBy),
      sharedRideWaitingListEnabledUpdatedAt: optDt(d.sharedRideWaitingListEnabledUpdatedAt),
      verificationMethod: str(d.verificationMethod, "sms_otp"),
      cancellationTiers: plainJson(d.cancellationTiers ?? []),
      passengerCancellationTiers: plainJson(d.passengerCancellationTiers ?? []),
      broadcastOriginFilter: plainJson(d.broadcastOriginFilter ?? { enabled: true, radiusKm: 7 }),
      broadcastDestinationFilter: plainJson(
        d.broadcastDestinationFilter ?? { enabled: true, radiusKm: 7 },
      ),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.adminSettings.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("admin_settings");
  }

  for (const d of getDocs("referral_settings")) {
    const id = reqOid(d._id, "referral_settings._id");
    const payload = {
      singletonKey: str(d.singletonKey, "passenger"),
      referrerBonusMinor: toMinor(num(d.referrerBonusAmount, 50)),
      refereeBonusMinor: toMinor(num(d.refereeBonusAmount, 100)),
      maxUsersPerCode: int(d.maxUsersPerCode, 5),
      isActive: bool(d.isActive, true),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.referralSettings.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("referral_settings");
  }

  // ── 2. Users (2-pass for self-referential referredBy) ──────────────────────
  const userDocs = getDocs("users");
  let maxUserNumber = userDocs.reduce((m, u) => Math.max(m, int(u.userNumber, 0)), 1000);
  const seenUserNumbers = new Set<number>();
  const deferredReferrals: Array<{ id: string; referredById: string }> = [];

  for (const d of userDocs) {
    const id = reqOid(d._id, "users._id");
    let userNumber = optInt(d.userNumber);
    if (!userNumber || userNumber <= 0 || seenUserNumbers.has(userNumber)) {
      maxUserNumber += 1;
      userNumber = maxUserNumber;
      stats.repairedNumbers += 1;
    }
    seenUserNumbers.add(userNumber);

    const claimRaw = optStr(d.referralClaimType);
    const referralClaimType: ReferralClaimType | null =
      claimRaw === "user" || claimRaw === "admin_campaign" ? claimRaw : null;

    const payload = {
      userNumber,
      name: str(d.name, "Unknown"),
      role: roleEnum(d.role),
      phone: str(d.phone),
      phoneVerifiedAt: optDt(d.phoneVerifiedAt),
      gender: genderEnum(d.gender),
      passwordHash: str(d.passwordHash),
      resetPassword: bool(d.resetPassword),
      securityQuestionId: optStr(d.securityQuestionId),
      securityAnswerHash: optStr(d.securityAnswerHash),
      email: optStr(d.email)?.toLowerCase() ?? null,
      profilePic: optStr(d.profilePic),
      region: regionEnum(d.region),
      defaultRegionCode: regionEnum(d.defaultRegionCode),
      defaultCityCode: optStr(d.defaultCityCode)?.toLowerCase() ?? null,
      allowedRegionCodes: regionArr(d.allowedRegionCodes),
      permissions: strArr(d.permissions),
      referralCode: optStr(d.referralCode),
      referredById: null as string | null,
      referralClaimedAt: optDt(d.referralClaimedAt),
      referralClaimType,
      referralUnlimited: bool(d.referralUnlimited),
      referralLockVersion: int(d.referralLockVersion),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };

    await prisma.user.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    userIds.add(id);
    bump("users");

    const refId = oid(d.referredBy);
    if (refId) deferredReferrals.push({ id, referredById: refId });

    await prisma.userSavedAddress.deleteMany({ where: { userId: id } });
    const addrs = Array.isArray(d.savedAddresses) ? (d.savedAddresses as AnyRecord[]) : [];
    for (let i = 0; i < addrs.length; i++) {
      const a = addrs[i];
      const addrId = oid(a._id);
      await prisma.userSavedAddress.create({
        data: {
          ...(addrId ? { id: addrId } : {}),
          userId: id,
          label: str(a.label, "Saved"),
          address: str(a.address),
          lat: num(a.lat),
          lng: num(a.lng),
          sortOrder: i,
        },
      });
      bump("user_saved_addresses");
    }
  }

  for (const r of deferredReferrals) {
    const validRef = fkOrNull(userIds, r.referredById);
    if (validRef) {
      await prisma.user.update({ where: { id: r.id }, data: { referredById: validRef } });
    }
  }

  // ── 3. Drivers, Wallets, PromoCodes, AdminReferralCampaigns, ZoneDatasets, Templates
  for (const d of getDocs("drivers")) {
    const id = reqOid(d._id, "drivers._id");
    const userId = oid(d.userId);
    if (!userId || !userIds.has(userId)) {
      stats.skippedOrphans.push({ collection: "drivers", id, reason: `Missing user ${userId}` });
      continue;
    }
    const docs = (d.documents ?? {}) as AnyRecord;
    const vsRaw = optStr(d.verificationStatus);
    const verificationStatus: DriverVerificationStatus =
      vsRaw === "pending" || vsRaw === "verified" ? vsRaw : "incomplete";
    const payload = {
      userId,
      gender: genderEnum(d.gender) ?? "male",
      carType: optStr(d.carType),
      carBrand: optStr(d.carBrand),
      carModel: optStr(d.carModel),
      modelYear: optInt(d.modelYear),
      vehicleColor: optStr(d.vehicleColor),
      plateChar1: optStr(d.plateChar1),
      plateChar2: optStr(d.plateChar2),
      plateChar3: optStr(d.plateChar3),
      plateDigits: optStr(d.plateDigits),
      licenseExpiry: optStr(d.licenseExpiry),
      carCapacity: optInt(d.carCapacity),
      verificationStatus,
      docNationalIdFront: optStr(docs.nationalIdFront),
      docNationalIdBack: optStr(docs.nationalIdBack),
      docDrivingLicense: optStr(docs.drivingLicense),
      docCarLicenseFront: optStr(docs.carLicenseFront),
      docCarLicenseBack: optStr(docs.carLicenseBack),
      docCriminalRecord: optStr(docs.criminalRecord),
      docProfilePic: optStr(docs.profilePic),
      docCarImage: optStr(docs.carImage),
      payoutMethod: payoutMethodEnum(d.payoutMethod),
      payoutMobile: optStr(d.payoutMobile),
      payoutBankName: optStr(d.payoutBankName),
      payoutAccountNumber: optStr(d.payoutAccountNumber),
      payoutAccountHolder: optStr(d.payoutAccountHolder),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.driver.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("drivers");
  }

  for (const d of getDocs("wallets")) {
    const id = reqOid(d._id, "wallets._id");
    const userId = oid(d.userId);
    if (!userId || !userIds.has(userId)) {
      stats.skippedOrphans.push({ collection: "wallets", id, reason: `Missing user ${userId}` });
      continue;
    }
    const status: WalletStatus = optStr(d.status) === "frozen" ? "frozen" : "active";
    const balanceMinor = toMinor(Math.max(0, num(d.balanceEgp)));
    const reservedMinor = toMinor(Math.min(Math.max(0, num(d.reservedBalanceEgp)), num(d.balanceEgp)));
    const payload = {
      userId,
      balanceMinor,
      owedMinor: toMinor(Math.max(0, num(d.owedEgp))),
      reserveMinor: toOptionalMinor(optNum(d.reserveAmount)),
      withdrawalLimitMinor: toOptionalMinor(optNum(d.withdrawalLimit)),
      pendingWithdrawalMinor: toMinor(Math.max(0, num(d.pendingWithdrawalAmount))),
      reservedMinor,
      totalCreditedMinor: toMinor(Math.max(0, num(d.totalCreditedEgp))),
      totalDebitedMinor: toMinor(Math.max(0, num(d.totalDebitedEgp))),
      status,
      lastTransactionAt: optDt(d.lastTransactionAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.wallet.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("wallets");
  }

  for (const d of getDocs("promo_codes")) {
    const id = reqOid(d._id, "promo_codes._id");
    const payload = {
      code: str(d.code).toUpperCase().trim(),
      discountType: discountTypeEnum(d.discountType),
      discountValue: num(d.discountValue),
      maxUses: optInt(d.maxUses),
      expiresAt: optDt(d.expiresAt),
      usedCount: int(d.usedCount),
      isActive: bool(d.isActive, true),
      createdById: oid(d.createdBy),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.promoCode.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    promoIds.add(id);
    bump("promo_codes");
  }

  for (const d of getDocs("admin_referral_campaigns")) {
    const id = reqOid(d._id, "admin_referral_campaigns._id");
    const payload = {
      role: roleEnum(d.role),
      token: str(d.token),
      rewardAmountMinor: toMinor(num(d.rewardAmount, 1)),
      maxUses: optInt(d.maxUses),
      usedCount: int(d.usedCount),
      isActive: bool(d.isActive),
      createdById: oid(d.createdBy) ?? "",
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.adminReferralCampaign.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    campaignIds.add(id);
    bump("admin_referral_campaigns");
  }

  for (const d of getDocs("zone_datasets")) {
    const id = reqOid(d._id, "zone_datasets._id");
    const payload = {
      regionCode: regionEnum(d.regionCode) ?? "EGY",
      sourceName: str(d.sourceName),
      features: plainJson(d.features ?? []),
      featureCount: Math.max(1, int(d.featureCount, 1)),
      updatedById: oid(d.updatedBy) ?? "",
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.zoneDataset.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("zone_datasets");
  }

  for (const d of getDocs("notification_templates")) {
    const id = reqOid(d._id, "notification_templates._id");
    const payload = {
      name: str(d.name),
      title: str(d.title),
      message: str(d.message),
      titleAr: str(d.titleAr),
      messageAr: str(d.messageAr),
      icon: str(d.icon, "bell"),
      style: str(d.style, "info"),
      linkUrl: str(d.linkUrl),
      linkLabel: str(d.linkLabel),
      linkLabelAr: str(d.linkLabelAr),
      createdById: oid(d.createdBy) ?? "",
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.notificationTemplate.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("notification_templates");
  }

  // ── 4. Stations & Station Operations ───────────────────────────────────────
  for (const d of getDocs("stationdatasets")) {
    const id = reqOid(d._id, "stationdatasets._id");
    const f = (d.file ?? {}) as AnyRecord;
    const payload = {
      regionCode: regionEnum(d.regionCode) ?? "EGY",
      cityCode: cityOrLegacy(d.regionCode, d.cityCode),
      version: int(d.version, 1),
      status: str(d.status, "UPLOADED"),
      fileOriginalName: str(f.originalName),
      fileContentType: str(f.contentType, "application/json"),
      fileSize: Math.max(1, int(f.size, 1)),
      fileChecksumSha256: str(f.checksumSha256),
      fileStorageKey: str(f.storageKey),
      uploadedById: oid(d.uploadedBy) ?? "",
      uploadedAt: dt(d.uploadedAt),
      validatedAt: optDt(d.validatedAt),
      publishedAt: optDt(d.publishedAt),
      publishedById: oid(d.publishedBy),
      stationCount: int(d.stationCount),
      validCount: int(d.validCount),
      invalidCount: int(d.invalidCount),
      newCount: int(d.newCount),
      updatedCount: int(d.updatedCount),
      removedCount: int(d.removedCount),
      unchangedCount: int(d.unchangedCount),
      errors: plainJson(d.errors ?? []),
      warnings: plainJson(d.warnings ?? []),
      normalizedStations: plainJson(d.normalizedStations ?? []),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.stationDataset.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("station_datasets");
  }

  // Batch stations in chunks of 250 for fast import (PostGIS trigger auto-builds geom!)
  // Deduplicate legacy EG-CAIRO (no cityCode) vs modern EGY/cairo by preferring modern/newest.
  const stationByKey = new Map<string, { id: string; hasCity: boolean; updatedAt: Date; doc: AnyRecord }>();
  const stationWithoutKey: AnyRecord[] = [];
  for (const d of getDocs("stations")) {
    const id = reqOid(d._id, "stations._id");
    const regionCode = regionEnum(d.regionCode);
    const cityCode = cityOrLegacy(d.regionCode, d.cityCode) || "cairo";
    const objId = int(d.objectId);
    if (!regionCode) {
      stationWithoutKey.push(d);
      continue;
    }
    const key = `${regionCode}|${cityCode}|${objId}`;
    const hasCity = Boolean(optStr(d.cityCode));
    const updatedAt = dt(d.updatedAt);
    const prev = stationByKey.get(key);
    if (
      !prev ||
      (hasCity && !prev.hasCity) ||
      (hasCity === prev.hasCity && updatedAt >= prev.updatedAt)
    ) {
      stationByKey.set(key, { id, hasCity, updatedAt, doc: d });
    }
  }
  const dedupedStationDocs = [
    ...Array.from(stationByKey.values(), (v) => v.doc),
    ...stationWithoutKey,
  ];
  for (let i = 0; i < dedupedStationDocs.length; i += 250) {
    const slice = dedupedStationDocs.slice(i, i + 250);
    await prisma.$transaction(
      slice.map((d) => {
        const id = reqOid(d._id, "stations._id");
        const regionCode = regionEnum(d.regionCode);
        const cityCode = cityOrLegacy(d.regionCode, d.cityCode) || "cairo";
        const payload = {
          objectId: int(d.objectId),
          name: str(d.name),
          direction: str(d.direction),
          zones: str(d.zones),
          description: str(d.description),
          landmark: str(d.landmark),
          stationType: str(d.stationType),
          lat: num(d.lat),
          lng: num(d.lng),
          active: bool(d.active, true),
          regionCode,
          cityCode,
          datasetVersionId: oid(d.datasetVersionId),
          sourceObjectId: optInt(d.sourceObjectId),
          sourceKind: str(d.sourceKind, "dataset"),
          createdAt: dt(d.createdAt),
          updatedAt: dt(d.updatedAt),
        };
        return prisma.station.upsert({
          where: { id },
          create: { id, ...payload },
          update: payload,
        });
      }),
    );
    bump("stations", slice.length);
  }

  for (const d of getDocs("stationoverrides")) {
    const id = reqOid(d._id, "stationoverrides._id");
    const payload = {
      regionCode: regionEnum(d.regionCode) ?? "EGY",
      cityCode: cityOrLegacy(d.regionCode, d.cityCode),
      stationId: oid(d.stationId) ?? "",
      objectId: int(d.objectId),
      fields: plainJson(d.fields ?? {}),
      actorId: oid(d.actorId) ?? "",
      reason: str(d.reason),
      sourceRemoved: bool(d.sourceRemoved),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.stationOverride.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("station_overrides");
  }

  for (const d of getDocs("stationregionstates")) {
    const id = reqOid(d._id, "stationregionstates._id");
    const regionCode = regionEnum(d.regionCode) ?? "EGY";
    const cityCode = cityOrLegacy(d.regionCode, d.cityCode);
    const payload = {
      regionCode,
      cityCode,
      activeDatasetVersionId: oid(d.activeDatasetVersionId),
      publishingDatasetVersionId: oid(d.publishingDatasetVersionId),
      lockAcquiredAt: optDt(d.lockAcquiredAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.stationRegionState.upsert({
      where: { regionCode_cityCode: { regionCode, cityCode } },
      create: { id, ...payload },
      update: payload,
    });
    bump("station_region_states");
  }

  let maxSuggestionNumber = 0;
  for (const d of getDocs("stationsuggestions")) {
    const id = reqOid(d._id, "stationsuggestions._id");
    const reqNum = int(d.requestNumber, maxSuggestionNumber + 1);
    maxSuggestionNumber = Math.max(maxSuggestionNumber, reqNum);
    const payload = {
      requestNumber: reqNum,
      requesterId: oid(d.requesterId) ?? "",
      requesterSnapshot: plainJson(d.requester ?? {}),
      regionCode: regionEnum(d.regionCode) ?? "EGY",
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      locationType: str(d.locationType, "pickup"),
      targetLocation: plainJson(d.targetLocation ?? {}),
      suggestedPoint: plainJson(d.suggestedPoint ?? {}),
      zoneName: str(d.zoneName),
      description: str(d.description),
      status: str(d.status, "pending"),
      reviewedById: oid(d.reviewedBy),
      reviewedAt: optDt(d.reviewedAt),
      rejectionReason: str(d.rejectionReason),
      stationId: oid(d.stationId),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.stationSuggestion.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("station_suggestions");
  }

  for (const d of getDocs("stationauditlogs")) {
    const id = reqOid(d._id, "stationauditlogs._id");
    const payload = {
      action: str(d.action),
      regionCode: regionEnum(d.regionCode) ?? "EGY",
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      datasetVersionId: oid(d.datasetVersionId),
      stationId: oid(d.stationId),
      actorId: oid(d.actorId) ?? "",
      metadata: plainJson(d.metadata ?? {}),
      createdAt: dt(d.createdAt),
    };
    await prisma.stationAuditLog.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("station_audit_logs");
  }

  // ── 5. Availabilities ──────────────────────────────────────────────────────
  for (const d of getDocs("availabilities")) {
    const id = reqOid(d._id, "availabilities._id");
    const driverId = oid(d.driverId);
    if (!driverId || !userIds.has(driverId)) {
      stats.skippedOrphans.push({
        collection: "availabilities",
        id,
        reason: `Missing driver user ${driverId}`,
      });
      continue;
    }
    const orig = (d.origin ?? {}) as AnyRecord;
    const dest = d.destination ? (d.destination as AnyRecord) : null;
    const payload = {
      driverId,
      regionCode: regionEnum(d.regionCode),
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      dayOfWeek: str(d.dayOfWeek, "sun"),
      originAddress: str(orig.address),
      originLat: num(orig.lat),
      originLng: num(orig.lng),
      destinationAddress: dest ? optStr(dest.address) : null,
      destinationLat: dest ? optNum(dest.lat) : null,
      destinationLng: dest ? optNum(dest.lng) : null,
      startNearestStation: optJson(d.startNearestStation),
      destinationNearestStation: optJson(d.destinationNearestStation),
      startTime: str(d.startTime),
      endTime: str(d.endTime),
      active: bool(d.active, true),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.availability.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    availabilityIds.add(id);
    bump("availabilities");
  }

  // ── 6. Rides (header + stops + logs + offers; passengers inserted after trips)
  const rideDocs = getDocs("rides");
  let maxRideNumber = rideDocs.reduce((m, r) => Math.max(m, int(r.rideNumber, 0)), 1000);
  const seenRideNumbers = new Set<number>();

  for (const d of rideDocs) {
    const id = reqOid(d._id, "rides._id");
    let rideNumber = optInt(d.rideNumber);
    if (!rideNumber || rideNumber <= 0 || seenRideNumbers.has(rideNumber)) {
      maxRideNumber += 1;
      rideNumber = maxRideNumber;
      stats.repairedNumbers += 1;
    }
    seenRideNumbers.add(rideNumber);

    const payload = {
      rideNumber,
      regionCode: regionEnum(d.regionCode),
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      availabilityId: fkOrNull(availabilityIds, oid(d.availabilityId)),
      driverId: fkOrNull(userIds, oid(d.driverId)),
      assignedDriver: optJson(d.assignedDriver),
      date: str(d.date),
      rideType: rideTypeEnum(d.rideType),
      vehicleType: str(d.vehicleType),
      routeCoordinates: optJson(d.routeCoordinates ?? []),
      pickupStation: optJson(d.pickupStation),
      dropoffStation: optJson(d.dropoffStation),
      driverOrigin: optJson(d.driverOrigin),
      driverDestination: optJson(d.driverDestination),
      startTime: str(d.startTime),
      endTime: str(d.endTime),
      passengersCount: optInt(d.passengersCount),
      passengerNumberSequence: int(d.passengerNumberSequence),
      totalCostMinor: toMinor(num(d.totalCost)),
      additionalFeesMinor: toMinor(num(d.additionalFees)),
      kmRate: num(d.kmRate),
      hrRate: num(d.hrRate),
      cancellation: optJson(d.cancellation),
      status: str(d.status, "matched"),
      completedAt: optDt(d.completedAt),
      needsManualAssignment: bool(d.needsManualAssignment),
      hasOpenIncident: bool(d.hasOpenIncident),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };

    await prisma.ride.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    rideIds.add(id);
    bump("rides");

    await prisma.rideStop.deleteMany({ where: { rideId: id } });
    const stops = Array.isArray(d.route) ? (d.route as AnyRecord[]) : [];
    for (let idx = 0; idx < stops.length; idx++) {
      const s = stops[idx];
      const pt = (s.point ?? {}) as AnyRecord;
      await prisma.rideStop.create({
        data: {
          rideId: id,
          idx,
          pointAddress: str(pt.address),
          pointLat: num(pt.lat),
          pointLng: num(pt.lng),
          arrival: optStr(s.arrival),
          departure: optStr(s.departure),
          waitingMinutes: num(s.waitingMinutes),
          boardingNumber: int(s.boardingNumber),
          alightingNumber: int(s.alightingNumber),
          boarding: optJson(s.boarding ?? []),
          alighting: optJson(s.alighting ?? []),
        },
      });
      bump("ride_stops");
    }

    await prisma.rideLog.deleteMany({ where: { rideId: id } });
    const logs = Array.isArray(d.logs) ? (d.logs as AnyRecord[]) : [];
    for (let idx = 0; idx < logs.length; idx++) {
      const l = logs[idx];
      await prisma.rideLog.create({
        data: {
          rideId: id,
          idx,
          action: str(l.action),
          tripId: oid(l.tripId),
          userId: oid(l.userId),
          stationIndex: optInt(l.stationIndex),
          stationName: optStr(l.stationName),
          previousStatus: optStr(l.previousStatus),
          newStatus: optStr(l.newStatus),
          metadata: optJson(l.metadata ?? {}),
          createdAt: dt(l.createdAt),
        },
      });
      bump("ride_logs");
    }

    await prisma.rideDriverOffer.deleteMany({ where: { rideId: id } });
    const offered = new Set(strArr(d.offeredToDriverIds));
    const rejected = new Set(strArr(d.rejectedByDriverIds));
    const allOfferDrivers = new Set([...offered, ...rejected]);
    for (const drvId of allOfferDrivers) {
      await prisma.rideDriverOffer.create({
        data: {
          rideId: id,
          driverId: drvId,
          state: rejected.has(drvId) ? "rejected" : "offered",
        },
      });
      bump("ride_driver_offers");
    }
  }

  // ── 7. Requests (Booking groups) ───────────────────────────────────────────
  for (const d of getDocs("requests")) {
    const id = reqOid(d._id, "requests._id");
    const userId = oid(d.userId);
    if (!userId || !userIds.has(userId)) {
      stats.skippedOrphans.push({ collection: "requests", id, reason: `Missing user ${userId}` });
      continue;
    }
    const payload = {
      userId,
      regionCode: regionEnum(d.regionCode),
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      currencyCode: currencyEnum(d.currencyCode),
      dates: strArr(d.dates),
      amountMinor: toMinor(num(d.amountEgp)),
      note: str(d.note),
      reviewedById: oid(d.reviewedBy),
      reviewedAt: optDt(d.reviewedAt),
      rejectionReason: optStr(d.rejectionReason),
      paymentStatus: str(d.paymentStatus, "pending"),
      kashierSessionId: optStr(d.kashierSessionId),
      kashierOrderId: optStr(d.kashierOrderId),
      kashierTransactionIds: strArr(d.kashierTransactionIds),
      paidAt: optDt(d.paidAt),
      status: str(d.status, "pending_payment"),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.request.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    requestIds.add(id);
    bump("requests");
  }

  // ── 8. Trips (+ trip_passengers + trip_stops) ──────────────────────────────
  const tripDocs = getDocs("trips");
  let maxTripNumber = tripDocs.reduce((m, t) => Math.max(m, int(t.tripNumber, 0)), 10000);
  const seenTripNumbers = new Set<number>();

  for (const d of tripDocs) {
    const id = reqOid(d._id, "trips._id");
    const userId = oid(d.userId);
    if (!userId || !userIds.has(userId)) {
      stats.skippedOrphans.push({ collection: "trips", id, reason: `Missing user ${userId}` });
      continue;
    }

    let tripNumber = optInt(d.tripNumber);
    if (!tripNumber || tripNumber <= 0 || seenTripNumbers.has(tripNumber)) {
      maxTripNumber += 1;
      tripNumber = maxTripNumber;
      stats.repairedNumbers += 1;
    }
    seenTripNumbers.add(tripNumber);

    const p = (d.pickup ?? {}) as AnyRecord;
    const drop = (d.dropoff ?? {}) as AnyRecord;
    const pdtRaw = optStr(d.promoDiscountType);
    const promoDiscountType: DiscountType | null =
      pdtRaw === "percentage" || pdtRaw === "fixed" ? pdtRaw : null;

    const payload = {
      tripNumber,
      requestId: fkOrNull(requestIds, oid(d.requestId)),
      batchId: optStr(d.batchId),
      regionCode: regionEnum(d.regionCode),
      cityCode: optStr(d.cityCode)?.toLowerCase() ?? null,
      currencyCode: currencyEnum(d.currencyCode),
      userId,
      driverId: fkOrNull(userIds, oid(d.driverId)),
      assignedDriver: optJson(d.assignedDriver),
      date: str(d.date),
      cycleIndex: int(d.cycleIndex),
      pickupAddress: str(p.address),
      pickupLat: num(p.lat),
      pickupLng: num(p.lng),
      dropoffAddress: str(drop.address),
      dropoffLat: num(drop.lat),
      dropoffLng: num(drop.lng),
      vehicleType: str(d.vehicleType),
      retryAllowed: bool(d.retryAllowed),
      rideType: rideTypeEnum(d.rideType),
      arrivalTime: str(d.arrivalTime),
      pickupTime: str(d.pickupTime),
      distanceKm: num(d.distanceKm),
      durationMinutes: num(d.durationMinutes),
      routeCoordinates: optJson(d.routeCoordinates),
      priceMinor: toMinor(num(d.priceEgp)),
      basePriceMinor: toOptionalMinor(optNum(d.basePriceEgp)),
      appliedPromoCodeId: fkOrNull(promoIds, oid(d.appliedPromoCode)),
      promoDiscountType,
      promoDiscountValue: optNum(d.promoDiscountValue),
      promoDiscountMinor: toOptionalMinor(optNum(d.promoDiscountAmountEgp)),
      note: optStr(d.note),
      reviewedById: oid(d.reviewedBy),
      reviewedAt: optDt(d.reviewedAt),
      rejectionReason: optStr(d.rejectionReason),
      privateRideOffer: optJson(d.privateRideOffer),
      kashierSessionId: optStr(d.kashierSessionId),
      kashierOrderId: optStr(d.kashierOrderId),
      kashierTransactionIds: strArr(d.kashierTransactionIds),
      paidAt: optDt(d.paidAt),
      settlementPaymentId: oid(d.settlementPaymentId),
      extraPassengers: int(d.extraPassengers),
      preferedGender: genderEnum(d.preferedGender),
      numberOfPassengers: Math.max(1, int(d.numberOfPassengers, 1)),
      pickupStation: optJson(d.pickupStation),
      dropoffStation: optJson(d.dropoffStation),
      seatNumbers: intArr(d.seatNumbers),
      pickupStationOptions: optJson(d.pickupStationOptions),
      dropoffStationOptions: optJson(d.dropoffStationOptions),
      walkingMinToStation: optNum(d.walkingMinToStation),
      walkingMinFromStation: optNum(d.walkingMinFromStation),
      paymentStatus: str(d.paymentStatus, "pending"),
      status: str(d.status, "pending_payment"),
      cancelledBy: optStr(d.cancelledBy),
      cancelReason: optStr(d.cancelReason),
      rideId: fkOrNull(rideIds, oid(d.rideId)),
      pinVersion: int(d.pinVersion),
      pinFailedAttempts: int(d.pinFailedAttempts),
      pinLockedUntil: optDt(d.pinLockedUntil),
      pickupEtaNotifiedRideId: oid(d.pickupEtaNotifiedRideId),
      pickupEtaNotifiedAt: optDt(d.pickupEtaNotifiedAt),
      noShowAt: optDt(d.noShowAt),
      noShowReviewRequestedAt: optDt(d.noShowReviewRequestedAt),
      summary: optJson(d.summary),
      details: optJson(d.details),
      cancellation: optJson(d.cancellation),
      adminRefund: optJson(d.adminRefund),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };

    await prisma.trip.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    tripIds.add(id);
    bump("trips");

    await prisma.tripPassenger.deleteMany({ where: { tripId: id } });
    const pax = Array.isArray(d.passengers) ? (d.passengers as AnyRecord[]) : [];
    for (let idx = 0; idx < pax.length; idx++) {
      const px = pax[idx];
      await prisma.tripPassenger.create({
        data: {
          tripId: id,
          idx,
          sameAsMain: bool(px.sameAsMain, true),
          pickup: optJson(px.pickup),
          dropoff: optJson(px.dropoff),
        },
      });
      bump("trip_passengers");
    }

    await prisma.tripStop.deleteMany({ where: { tripId: id } });
    const stops = Array.isArray(d.stops) ? (d.stops as AnyRecord[]) : [];
    for (let idx = 0; idx < stops.length; idx++) {
      const s = stops[idx];
      const pt = (s.point ?? {}) as AnyRecord;
      await prisma.tripStop.create({
        data: {
          tripId: id,
          idx,
          pointAddress: str(pt.address),
          pointLat: num(pt.lat),
          pointLng: num(pt.lng),
          alighting: int(s.alighting),
          boarding: int(s.boarding),
          waitingMinutes: num(s.waitingMinutes),
          departure: optStr(s.departure),
          arrival: optStr(s.arrival),
          boardingPoint: optJson(s.boardingPoint),
          alightingPoint: optJson(s.alightingPoint),
          seatNumber: optInt(s.seatNumber),
          passengerNumber: optInt(s.passengerNumber),
          rideType: optStr(s.rideType),
          tripNumber: optInt(s.tripNumber),
        },
      });
      bump("trip_stops");
    }
  }

  // ── 9. RidePassengers (after both rides & trips exist) ─────────────────────
  for (const d of rideDocs) {
    const rideId = reqOid(d._id, "rides._id");
    if (!rideIds.has(rideId)) continue;
    await prisma.ridePassenger.deleteMany({ where: { rideId } });
    const pax = Array.isArray(d.passengers) ? (d.passengers as AnyRecord[]) : [];
    const seenTripsOnRide = new Set<string>();
    for (const p of pax) {
      const tripId = oid(p.tripId);
      if (!tripId || !tripIds.has(tripId) || seenTripsOnRide.has(tripId)) {
        stats.skippedOrphans.push({
          collection: "rides.passengers",
          id: `${rideId}:${tripId}`,
          reason: "Missing or duplicate tripId on ride",
        });
        continue;
      }
      seenTripsOnRide.add(tripId);
      const pu = (p.pickup ?? {}) as AnyRecord;
      const dr = (p.dropoff ?? {}) as AnyRecord;
      await prisma.ridePassenger.create({
        data: {
          rideId,
          tripId,
          tripNumber: optInt(p.tripNumber),
          userId: oid(p.userId) ?? "",
          passengerNumber: optInt(p.passengerNumber),
          pickupAddress: str(pu.address),
          pickupLat: num(pu.lat),
          pickupLng: num(pu.lng),
          dropoffAddress: str(dr.address),
          dropoffLat: num(dr.lat),
          dropoffLng: num(dr.lng),
          pickupOrder: int(p.pickupOrder),
          dropoffOrder: int(p.dropoffOrder),
          numberOfPassengers: Math.max(1, int(p.numberOfPassengers, 1)),
          tripCostMinor: toMinor(num(p.tripCost)),
          pickupStation: optJson(p.pickupStation),
          dropoffStation: optJson(p.dropoffStation),
          seatNumbers: intArr(p.seatNumbers),
          arrivedAt: optDt(p.arrivedAt),
          noShowAt: optDt(p.noShowAt),
          status: str(p.status, "waiting"),
        },
      });
      bump("ride_passengers");
    }
  }

  // ── 10. Safety, Ratings, Messages, Chat Reports ────────────────────────────
  for (const d of getDocs("ride_incidents")) {
    const id = reqOid(d._id, "ride_incidents._id");
    const rideId = oid(d.rideId);
    if (!rideId || !rideIds.has(rideId)) {
      stats.skippedOrphans.push({ collection: "ride_incidents", id, reason: `Missing ride ${rideId}` });
      continue;
    }
    const payload = {
      rideId,
      driverId: oid(d.driverId) ?? "",
      type: str(d.type, "other"),
      note: optStr(d.note),
      rideStatusAtReport: str(d.rideStatusAtReport, "active"),
      status: str(d.status, "open"),
      resolution: optStr(d.resolution),
      adminNote: optStr(d.adminNote),
      resolvedById: oid(d.resolvedBy),
      resolvedAt: optDt(d.resolvedAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.rideIncident.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("ride_incidents");

    await prisma.rideIncidentTrip.deleteMany({ where: { incidentId: id } });
    const affected = new Set(strArr(d.affectedTripIds));
    const followUp = new Set(strArr(d.needsFollowUpTripIds));
    for (const tId of new Set([...affected, ...followUp])) {
      await prisma.rideIncidentTrip.create({
        data: { incidentId: id, tripId: tId, needsFollowUp: followUp.has(tId) },
      });
      bump("ride_incident_trips");
    }
  }

  for (const d of getDocs("ratings")) {
    const id = reqOid(d._id, "ratings._id");
    const tripId = oid(d.tripId);
    if (!tripId || !tripIds.has(tripId)) {
      stats.skippedOrphans.push({ collection: "ratings", id, reason: `Missing trip ${tripId}` });
      continue;
    }
    const payload = {
      tripId,
      userId: oid(d.userId) ?? "",
      driverRating: int(d.driverRating, 5),
      carRating: int(d.carRating, 5),
      feedback: str(d.feedback),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.rating.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("ratings");
  }

  for (const d of getDocs("trip_reports")) {
    const id = reqOid(d._id, "trip_reports._id");
    const payload = {
      tripId: oid(d.tripId) ?? "",
      userId: oid(d.userId) ?? "",
      driverId: oid(d.driverId),
      category: str(d.category, "other"),
      description: str(d.description),
      status: str(d.status, "open"),
      adminNote: optStr(d.adminNote),
      reviewedById: oid(d.reviewedBy),
      reviewedAt: optDt(d.reviewedAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.tripReport.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("trip_reports");
  }

  for (const d of getDocs("messages")) {
    const id = reqOid(d._id, "messages._id");
    const tripId = oid(d.tripId);
    if (!tripId || !tripIds.has(tripId)) {
      stats.skippedOrphans.push({ collection: "messages", id, reason: `Missing trip ${tripId}` });
      continue;
    }
    const payload = {
      tripId,
      senderId: oid(d.senderId) ?? "",
      senderRole: str(d.senderRole, "user"),
      kind: str(d.kind, "text"),
      presetKey: optStr(d.presetKey),
      text: optStr(d.text),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.tripMessage.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("trip_messages");
  }

  for (const d of getDocs("chat_reports")) {
    const id = reqOid(d._id, "chat_reports._id");
    const payload = {
      tripId: oid(d.tripId) ?? "",
      rideId: oid(d.rideId) ?? "",
      reporterId: oid(d.reporterId) ?? "",
      reporterRole: str(d.reporterRole, "passenger"),
      reason: str(d.reason, "other"),
      note: optStr(d.note),
      status: str(d.status, "open"),
      adminNote: optStr(d.adminNote),
      reviewedById: oid(d.reviewedBy),
      reviewedAt: optDt(d.reviewedAt),
      snapshot: plainJson(d.snapshot ?? []),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.chatReport.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("chat_reports");
  }

  // ── 11. Payments, WalletTransactions, Withdrawals, Refunds, Promos, Referrals
  // Sort payments newest-first so if pre-constraint legacy data has multiple stale
  // in-flight ("created"/"wallet_reserved"/"kashier_pending") attempts for one bookingId,
  // the newest stays in-flight (unless already paid) and older superseded attempts become
  // "cancelled" with an explicit timeline audit note — preserving 100% of rows & totals.
  const INFLIGHT_PAYMENT_STATUSES = new Set([
    "created",
    "wallet_reserved",
    "kashier_pending",
  ]);
  const paymentDocs = [...getDocs("payments")].sort(
    (a, b) => dt(b.createdAt).getTime() - dt(a.createdAt).getTime(),
  );
  const bookingsWithPaidOrActiveAttempt = new Set<string>();
  for (const d of paymentDocs) {
    if (optStr(d.overallStatus) === "paid") {
      const bId = oid(d.bookingId);
      if (bId) bookingsWithPaidOrActiveAttempt.add(bId);
    }
  }

  for (const d of paymentDocs) {
    const id = reqOid(d._id, "payments._id");
    const bookingId = oid(d.bookingId) ?? "";
    const lock = d.refundLock ? (d.refundLock as AnyRecord) : null;
    let overallStatus = (optStr(d.overallStatus) ?? "created") as PaymentOverallStatus;
    let supersededNote = false;

    if (bookingId && INFLIGHT_PAYMENT_STATUSES.has(overallStatus)) {
      if (bookingsWithPaidOrActiveAttempt.has(bookingId)) {
        overallStatus = "cancelled";
        supersededNote = true;
        stats.supersededInflightPayments += 1;
      } else {
        bookingsWithPaidOrActiveAttempt.add(bookingId);
      }
    }

    const payload = {
      userId: oid(d.userId) ?? "",
      bookingId,
      currencyCode: currencyEnum(d.currencyCode),
      totalMinor: toMinor(num(d.totalEgp)),
      walletAmountMinor: toMinor(num(d.walletAmountEgp)),
      gatewayAmountMinor: toMinor(num(d.gatewayAmountEgp)),
      walletStatus: (optStr(d.walletStatus) ?? "none") as PaymentWalletLegStatus,
      gatewayStatus: (optStr(d.gatewayStatus) ?? "none") as PaymentGatewayLegStatus,
      overallStatus,
      kashierSessionId: optStr(d.kashierSessionId),
      kashierOrderId: optStr(d.kashierOrderId),
      kashierTransactionIds: strArr(d.kashierTransactionIds),
      kashierRefundIds: strArr(d.kashierRefundIds),
      walletReservationTxId: oid(d.walletReservationTxId),
      walletCaptureTxId: oid(d.walletCaptureTxId),
      walletReleaseTxId: oid(d.walletReleaseTxId),
      walletRefundTxIds: strArr(d.walletRefundTxIds),
      idempotencyKey: optStr(d.idempotencyKey),
      paidAt: optDt(d.paidAt),
      refundedAt: optDt(d.refundedAt),
      refundedMinor: toMinor(num(d.refundedAmountEgp)),
      compensatedMinor: toMinor(num(d.compensatedAmountEgp)),
      lastRefundAttemptAt: optDt(d.lastRefundAttemptAt),
      refundLockToken: lock ? optStr(lock.token) : null,
      refundLockAcquiredAt: lock ? optDt(lock.acquiredAt) : null,
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.payment.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("payments");

    await prisma.paymentTimelineEvent.deleteMany({ where: { paymentId: id } });
    const tl = Array.isArray(d.timeline) ? (d.timeline as AnyRecord[]) : [];
    for (let idx = 0; idx < tl.length; idx++) {
      const ev = tl[idx];
      await prisma.paymentTimelineEvent.create({
        data: {
          paymentId: id,
          idx,
          at: dt(ev.at),
          event: str(ev.event),
          detail: optStr(ev.detail),
          actor: str(ev.actor, "system"),
          meta: optJson(ev.meta),
        },
      });
      bump("payment_timeline_events");
    }
    if (supersededNote) {
      await prisma.paymentTimelineEvent.create({
        data: {
          paymentId: id,
          idx: tl.length,
          at: new Date(),
          event: "etl_superseded_inflight",
          detail: "Historical duplicate in-flight attempt marked cancelled during PostgreSQL import",
          actor: "system",
        },
      });
      bump("payment_timeline_events");
    }
  }

  for (const d of getDocs("wallettransactions")) {
    const id = reqOid(d._id, "wallettransactions._id");
    const existing = await prisma.walletTransaction.findUnique({ where: { id } });
    if (existing) {
      bump("wallet_transactions");
      continue; // immutable ledger trigger forbids mutating amount_minor/type/user_id
    }
    await prisma.walletTransaction.create({
      data: {
        id,
        userId: oid(d.userId) ?? "",
        type: str(d.type, "payment") as WalletTxType,
        amountMinor: BigInt(Math.max(1, Number(toMinor(num(d.amountEgp, 0.01))))),
        status: (optStr(d.status) ?? "completed") as WalletTxStatus,
        description: str(d.description, "Transaction"),
        balanceAfterMinor: toOptionalMinor(optNum(d.balanceAfterEgp)),
        bookingId: oid(d.bookingId),
        rideId: oid(d.rideId),
        paymentId: oid(d.paymentId),
        refundOperationId: optStr(d.refundOperationId),
        tripId: oid(d.tripId),
        referralUsageId: oid(d.referralUsageId),
        adminReferralUsageId: oid(d.adminReferralUsageId),
        kashierSessionId: optStr(d.kashierSessionId),
        kashierSessionUrl: optStr(d.kashierSessionUrl),
        kashierSessionExpiresAt: optDt(d.kashierSessionExpiresAt),
        kashierOrderId: optStr(d.kashierOrderId),
        kashierTransactionIds: strArr(d.kashierTransactionIds),
        kashierRefundId: optStr(d.kashierRefundId),
        kashierPayoutId: optStr(d.kashierPayoutId),
        payoutMethod: payoutMethodEnum(d.payoutMethod),
        payoutDestination: optStr(d.payoutDestination),
        createdAt: dt(d.createdAt),
        updatedAt: dt(d.updatedAt),
      },
    });
    bump("wallet_transactions");
  }

  for (const d of getDocs("withdrawalrequests")) {
    const id = reqOid(d._id, "withdrawalrequests._id");
    const payload = {
      driverId: oid(d.driverId) ?? "",
      amountMinor: toMinor(num(d.amountEgp)),
      status: str(d.status, "pending"),
      payoutMethod: payoutMethodEnum(d.payoutMethod) ?? "mobile_wallet",
      payoutDestination: str(d.payoutDestination),
      rejectionReason: optStr(d.rejectionReason),
      resolvedById: oid(d.resolvedBy),
      requestedAt: dt(d.requestedAt),
      resolvedAt: optDt(d.resolvedAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.withdrawalRequest.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("withdrawal_requests");
  }

  for (const d of getDocs("refund_requests")) {
    const id = reqOid(d._id, "refund_requests._id");
    const payload = {
      tripId: oid(d.tripId) ?? "",
      passengerId: oid(d.passengerId) ?? "",
      requestedAt: dt(d.requestedAt),
      refundMinor: toMinor(num(d.refundAmount)),
      retainedMinor: toMinor(num(d.retainedAmount)),
      tier: str(d.tier),
      status: str(d.status, "pending"),
      reviewedAt: optDt(d.reviewedAt),
      reviewedById: oid(d.reviewedBy),
      rejectionReason: optStr(d.rejectionReason),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.refundRequest.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("refund_requests");
  }

  for (const d of getDocs("promo_code_usages")) {
    const id = reqOid(d._id, "promo_code_usages._id");
    const promoCodeId = oid(d.promoCode);
    if (!promoCodeId || !promoIds.has(promoCodeId)) {
      stats.skippedOrphans.push({
        collection: "promo_code_usages",
        id,
        reason: `Missing promoCode ${promoCodeId}`,
      });
      continue;
    }
    const payload = {
      promoCodeId,
      userId: oid(d.user) ?? "",
      tripId: oid(d.trip) ?? "",
      discountType: discountTypeEnum(d.discountType),
      discountValue: num(d.discountValue),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.promoCodeUsage.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("promo_code_usages");
  }

  for (const d of getDocs("referral_usages")) {
    const id = reqOid(d._id, "referral_usages._id");
    const payload = {
      referrerId: oid(d.referrer) ?? "",
      referredUserId: oid(d.referredUser) ?? "",
      referrerBonusMinor: toMinor(num(d.referrerBonusAmount)),
      refereeBonusMinor: toMinor(num(d.refereeBonusAmount)),
      status: str(d.status, "pending"),
      creditedAt: optDt(d.creditedAt),
      firstTripId: oid(d.firstTripId),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.referralUsage.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("referral_usages");
  }

  for (const d of getDocs("referral_audit_logs")) {
    const id = reqOid(d._id, "referral_audit_logs._id");
    const payload = {
      eventType: str(d.eventType),
      actorId: oid(d.actorId) ?? "",
      targetUserId: oid(d.targetUserId) ?? "",
      actorSnapshot: plainJson(d.actorSnapshot ?? {}),
      targetSnapshot: plainJson(d.targetSnapshot ?? {}),
      createdAt: dt(d.createdAt),
    };
    await prisma.referralAuditLog.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("referral_audit_logs");
  }

  for (const d of getDocs("admin_referral_usages")) {
    const id = reqOid(d._id, "admin_referral_usages._id");
    const campaignId = oid(d.campaignId);
    if (!campaignId || !campaignIds.has(campaignId)) {
      stats.skippedOrphans.push({
        collection: "admin_referral_usages",
        id,
        reason: `Missing campaign ${campaignId}`,
      });
      continue;
    }
    const payload = {
      campaignId,
      recipientUserId: oid(d.recipientUserId) ?? "",
      rewardAmountMinor: toMinor(num(d.rewardAmount)),
      status: str(d.status, "credited"),
      creditedAt: dt(d.creditedAt),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.adminReferralUsage.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("admin_referral_usages");
  }

  for (const d of getDocs("admin_referral_audit_logs")) {
    const id = reqOid(d._id, "admin_referral_audit_logs._id");
    const campaignId = oid(d.campaignId);
    if (!campaignId || !campaignIds.has(campaignId)) continue;
    const payload = {
      campaignId,
      eventType: str(d.eventType),
      actorId: oid(d.actorId) ?? "",
      recipientUserId: oid(d.recipientUserId),
      actorSnapshot: plainJson(d.actorSnapshot ?? {}),
      recipientSnapshot: optJson(d.recipientSnapshot),
      metadata: optJson(d.metadata ?? {}),
      createdAt: dt(d.createdAt),
    };
    await prisma.adminReferralAuditLog.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("admin_referral_audit_logs");
  }

  // ── 12. Support, Notifications, Push & Audit Logs ──────────────────────────
  for (const d of getDocs("supportconversations")) {
    const id = reqOid(d._id, "supportconversations._id");
    const payload = {
      userId: oid(d.userId),
      contactName: str(d.contactName),
      contactEmail: str(d.contactEmail),
      category: str(d.category, "other"),
      status: str(d.status, "open"),
      lastMessage: str(d.lastMessage),
      lastMessageAt: dt(d.lastMessageAt),
      customerLastReadAt: optDt(d.customerLastReadAt),
      adminLastReadAt: optDt(d.adminLastReadAt),
      guestAccessTokenHash: optStr(d.guestAccessTokenHash),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.supportConversation.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    supportConvIds.add(id);
    bump("support_conversations");
  }

  for (const d of getDocs("supportmessages")) {
    const id = reqOid(d._id, "supportmessages._id");
    const conversationId = oid(d.conversationId);
    if (!conversationId || !supportConvIds.has(conversationId)) {
      stats.skippedOrphans.push({
        collection: "supportmessages",
        id,
        reason: `Missing conversation ${conversationId}`,
      });
      continue;
    }
    const payload = {
      conversationId,
      senderId: oid(d.senderId),
      senderRole: str(d.senderRole, "customer"),
      text: str(d.text),
      eventType: optStr(d.eventType),
      status: optStr(d.status),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.supportMessage.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("support_messages");
  }

  const notifDocs = getDocs("notifications");
  for (let i = 0; i < notifDocs.length; i += 250) {
    const slice = notifDocs.slice(i, i + 250);
    await prisma.$transaction(
      slice.map((d) => {
        const id = reqOid(d._id, "notifications._id");
        const payload = {
          userId: oid(d.userId) ?? "",
          type: str(d.type),
          title: str(d.title),
          body: str(d.body),
          titleAr: str(d.titleAr),
          bodyAr: str(d.bodyAr),
          data: plainJson(d.data ?? {}),
          sentAt: dt(d.sentAt),
          deliveryStatus: str(d.deliveryStatus, "pending"),
          deliveredAt: optDt(d.deliveredAt),
          seenAt: optDt(d.seenAt),
          isRead: bool(d.isRead),
          readAt: optDt(d.readAt),
          createdAt: dt(d.createdAt),
          updatedAt: dt(d.updatedAt),
        };
        return prisma.notification.upsert({
          where: { id },
          create: { id, ...payload },
          update: payload,
        });
      }),
    );
    bump("notifications", slice.length);
  }

  for (const d of getDocs("push_subscriptions")) {
    const id = reqOid(d._id, "push_subscriptions._id");
    const keys = (d.keys ?? {}) as AnyRecord;
    const payload = {
      userId: oid(d.userId) ?? "",
      endpoint: str(d.endpoint),
      expirationTime: optNum(d.expirationTime),
      keyP256dh: str(keys.p256dh),
      keyAuth: str(keys.auth),
      userAgent: str(d.userAgent),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.pushSubscription.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("push_subscriptions");
  }

  const adminActDocs = getDocs("admin_activity_notifications");
  for (let i = 0; i < adminActDocs.length; i += 250) {
    const slice = adminActDocs.slice(i, i + 250);
    await prisma.$transaction(
      slice.map((d) => {
        const id = reqOid(d._id, "admin_activity_notifications._id");
        const payload = {
          adminId: oid(d.adminId) ?? "",
          eventType: str(d.eventType),
          dedupeKey: str(d.dedupeKey),
          title: str(d.title),
          body: str(d.body),
          data: plainJson(d.data ?? {}),
          isRead: bool(d.isRead),
          readAt: optDt(d.readAt),
          createdAt: dt(d.createdAt),
          updatedAt: dt(d.updatedAt),
        };
        return prisma.adminActivityNotification.upsert({
          where: { id },
          create: { id, ...payload },
          update: payload,
        });
      }),
    );
    bump("admin_activity_notifications", slice.length);
  }

  for (const d of getDocs("logs")) {
    const id = reqOid(d._id, "logs._id");
    const payload = {
      tripId: oid(d.tripId),
      rideId: oid(d.rideId),
      userId: oid(d.userId) ?? "",
      driverId: oid(d.driverId),
      status: str(d.status),
      previousStatus: optStr(d.previousStatus),
      action: str(d.action),
      description: str(d.description),
      stationIndex: optInt(d.stationIndex),
      stationName: optStr(d.stationName),
      boardingCount: optInt(d.boardingCount),
      alightingCount: optInt(d.alightingCount),
      actionTimestamp: dt(d.actionTimestamp),
      metadata: plainJson(d.metadata ?? {}),
      actorType: str(d.actorType, "system"),
      actorId: oid(d.actorId),
      createdAt: dt(d.createdAt),
      updatedAt: dt(d.updatedAt),
    };
    await prisma.auditLog.upsert({
      where: { id },
      create: { id, ...payload },
      update: payload,
    });
    bump("audit_logs");
  }

  // ── 13. Seed Native PostgreSQL Sequences from Counters + Max Numbers ───────
  const counterMap = new Map<string, number>();
  for (const c of getDocs("counters")) {
    counterMap.set(str(c._id), int(c.value));
  }
  const userSeqVal = Math.max(maxUserNumber, counterMap.get("userNumber") ?? 0, 1000);
  const tripSeqVal = Math.max(maxTripNumber, counterMap.get("tripNumber") ?? 0, 10000);
  const rideSeqVal = Math.max(maxRideNumber, counterMap.get("rideNumber") ?? 0, 1000);
  const suggSeqVal = Math.max(
    maxSuggestionNumber,
    counterMap.get("stationSuggestionNumber") ?? counterMap.get("stationSuggestion") ?? 0,
    1,
  );

  await prisma.$queryRaw`SELECT setval('public.user_number_seq', ${userSeqVal}, true)`;
  await prisma.$queryRaw`SELECT setval('public.trip_number_seq', ${tripSeqVal}, true)`;
  await prisma.$queryRaw`SELECT setval('public.ride_number_seq', ${rideSeqVal}, true)`;
  await prisma.$queryRaw`SELECT setval('public.station_suggestion_number_seq', ${suggSeqVal}, true)`;

  // ── 14. Pass 2: GridFS uploads.files + uploads.chunks (if chunks present) ──
  const uploadFiles = getDocs("uploads.files");
  if (uploadFiles.length > 0 && chunkLineCount > 0) {
    console.log(`Streaming ${uploadFiles.length} GridFS files (${chunkLineCount} chunks)...`);
    const chunksByFileId = new Map<string, Array<{ n: number; buf: Buffer }>>();
    const rl2 = await openLineReader(archivePath);
    for await (const line of rl2) {
      if (!line.startsWith('{"type":"doc","collection":"uploads.chunks"')) continue;
      const parsed = EJSON.parse(line, { relaxed: false }) as AnyRecord;
      const doc = (parsed.doc ?? {}) as AnyRecord;
      const fileId = oid(doc.files_id);
      if (!fileId) continue;
      const n = int(doc.n);
      const bin = doc.data as { buffer?: Uint8Array } | undefined;
      const buf = bin?.buffer ? Buffer.from(bin.buffer) : Buffer.alloc(0);
      const list = chunksByFileId.get(fileId) ?? [];
      list.push({ n, buf });
      chunksByFileId.set(fileId, list);
    }

    for (const f of uploadFiles) {
      const id = reqOid(f._id, "uploads.files._id");
      const filename = str(f.filename);
      const meta = (f.metadata ?? {}) as AnyRecord;
      const contentType =
        optStr(meta.contentType) ?? optStr(f.contentType) ?? "application/octet-stream";
      const parts = (chunksByFileId.get(id) ?? []).sort((a, b) => a.n - b.n);
      const fullBuf = Buffer.concat(parts.map((p) => p.buf));
      await putMediaObject({
        id,
        filename,
        buffer: fullBuf,
        contentType,
        originalName: optStr(meta.originalName),
        createdAt: optDt(f.uploadDate) ?? undefined,
      });
      chunksByFileId.delete(id);
      bump("media_files");
    }
  } else if (uploadFiles.length > 0) {
    console.log(
      `Note: Archive contains ${uploadFiles.length} uploads.files metadata rows without uploads.chunks (migration-scope snapshot). Run with a full-scope backup to transfer binary GridFS files.`,
    );
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n=== PostgreSQL ETL Import Complete ===");
  console.log(
    JSON.stringify(
      {
        sequencesSeeded: {
          user_number_seq: userSeqVal,
          trip_number_seq: tripSeqVal,
          ride_number_seq: rideSeqVal,
          station_suggestion_number_seq: suggSeqVal,
        },
        ephemeralSkipped: [...EPHEMERAL_COLLECTIONS].filter((c) => expectedCounts.has(c)),
        excludedSkipped: [...EXCLUDED_COLLECTIONS].filter((c) => expectedCounts.has(c)),
        nulledDanglingNullableFks: stats.nulledFks,
        repairedMissingOrDuplicateNumbers: stats.repairedNumbers,
        supersededInflightPayments: stats.supersededInflightPayments,
        skippedOrphansCount: stats.skippedOrphans.length,
        skippedOrphans: stats.skippedOrphans.slice(0, 20),
        importedRowsByTable: stats.imported,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Import failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
