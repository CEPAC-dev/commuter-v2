# Commuter PostgreSQL + PostGIS (Supabase + Prisma 6) Migration Guide & Handoff

> **Purpose:** Self-contained status & continuation guide for any AI agent or developer resuming the MongoDB/Mongoose → PostgreSQL 16 + PostGIS 3.4 + Prisma 6.19.3 migration on branch `fix/dbmigration`.
> **Last updated:** 2026-12-30 (B2B Milestone 2 — Phase 2A Fleet Provider Foundation COMPLETE & verified; Phase 2B NEXT).

---

## 1. Current State at a Glance

| Phase | Scope | Status | Verification |
| --- | --- | --- | --- |
| **Pre-req** | Simplified `/admin/backups` streaming `.ejson.ndjson.gz` MongoDB exporter | **DONE** | Verified intact: 56 collections, 6,890 documents |
| **Phase A** | Prisma schema (55 models), PostGIS SQL invariants, sequences, triggers, foundation libs | **DONE** | `scripts/pg-migration/verify-invariants.ts` |
| **Phase B** | Deterministic `.ejson.ndjson.gz` ETL importer & financial/PostGIS reconciler | **DONE** | `reconcile.ts` exit 0 (`financialsMatch: true`, `postgisGeometriesPopulated: true`) |
| **C1–C5** | Full app migrated from Mongoose to Prisma 6 (auth, catalog, finance, booking, comms, logs) | **DONE** | `verify-phase-c1..c5.ts` + `tsc --noEmit` (0 errors) + 0 unintended Mongoose imports |
| **Phase C6** | Wire `/b2b` UI to live PostgreSQL B2B tables (code) | **DONE (code)** | `verify-phase-c6.ts` → `PHASE_C6_B2B_VERIFIED_OK` |
| **Cutover (Test DB)** | Supabase test schema migrate + full import + reconcile + `:6543` pooler smoke test | **DONE** | `financialsMatch: true`, `postgisGeometriesPopulated: true`, `SUPABASE_POOLER_SMOKE_OK` |
| **Cutover (Prod DB)** | Supabase prod (`vtrghuwgzttnyszigurl`) migrate + import + reconcile + `:6543` smoke test | **DONE** | `financialsMatch: true`, `postgisGeometriesPopulated: true`, `PROD_SUPABASE_POOLER_SMOKE_OK` |
| **Media Storage** | Upload GridFS-extracted files to Supabase Storage `uploads` buckets | **DONE** | Test `17/17`, Prod `138/138` (`missing=0, failed=0`) via `upload-local-media.mjs` |
| **B2B M1 — Phase 1A** | 3-party RBAC, immutable audit logs, corporate wallets & ledger, POs, `FleetProvider`, EGY/EGP pilot seed | **DONE** | `verify-b2b-phase-1a.ts` → `B2B_PHASE_1A_FOUNDATION_VERIFIED_OK` + `tsc --noEmit` (0 errors) |
| **B2B M1 — Phase 1B** | Corporate Portal APIs & UI wiring (wallet/PO/members/audit/settings/complaints/reports + CSV/XLSX import & export) | **DONE** | `verify-b2b-phase-1b.ts` → `B2B_PHASE_1B_CORPORATE_PORTAL_VERIFIED_OK` + `tsc --noEmit` (0 errors) |
| **B2B M1 — Phase 1C** | Transactional Employee Booking & Monthly Allowance Engine (budget + KM reserve/capture/release, renewal, schedule audit) | **DONE** | `verify-b2b-phase-1c.ts` → `B2B_PHASE_1C_ALLOWANCE_ENGINE_VERIFIED_OK` + `tsc --noEmit` (0 errors) |
| **B2B M2 — Phase 2A** | Fleet / Vehicle Provider Foundation (`fleet_vehicles`, `provider_drivers`, `provider_shifts`, `provider_contracts`, `provider_wallets` + payouts, `/api/provider/*`) | **DONE** | `verify-b2b-phase-2a.ts` → `B2B_PHASE_2A_FLEET_PROVIDER_VERIFIED_OK` + `tsc --noEmit` (0 errors) |
| **B2B M2 — Phase 2B** | Fleet / Operations Portal UI wiring (`/b2b/operations/*`: live fleet, drivers, shifts, contracts, provider wallet/payouts, exports) | **NEXT** | See §9 |

**TypeScript status right now:** `npx tsc --noEmit -p .` passes with **0 errors** across the entire repository.
**Mongoose import scan:** **0 unintended imports** outside `src/models/**`, `mongoose.ts`, `mongodb.ts`, `walletPenalty.ts`, and `src/app/api/admin/backups/*`.

---

## 2. Approved Architecture Decisions

1. **Preserve 100% of API contracts:** Every Route Handler URL, request payload, HTTP status code, `httpOnly` JWT cookie auth, and JSON response shape (including `_id` aliases and major-unit `*Egp` numbers) remains unchanged.
2. **Prisma 6.19.3 (pinned):** Do NOT upgrade to Prisma 8. Prisma 6 natively supports `url = env("DATABASE_URL")` (Supavisor `:6543?pgbouncer=true`) and `directUrl = env("DIRECT_URL")` (`:5432`) with Next.js 16.2.9 Turbopack.
3. **24-hex legacy ID continuity:** `newEntityId()` generates time-ordered 24-char hex IDs (`4-byte epoch + 8 random bytes`). `isValidEntityId()` accepts both 24-hex legacy ObjectIds and UUIDs.
4. **Money in `BigInt` minor units (piasters/halalas/fils):** Always convert via `toMinor()` / `fromMinor()` / `toOptionalMinor()` / `fromOptionalMinor()` in `src/lib/db/money.ts`.
5. **TS target is `ES2017`:** **NEVER use `0n` BigInt literals** (causes `TS2737`). Always use `BigInt(0)`.
6. **GridFS → Supabase Storage:** `src/lib/storage/mediaStorage.ts` (`putMediaObject`, `getMediaObject`) writes to Supabase Storage when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set, with `.local-uploads/` disk fallback for local dev.
7. **B2B multi-authority tables already exist in Prisma schema:** `organizations`, `organization_departments`, `organization_roles`, `b2b_packages`, `employee_profiles`, `employee_allowance_periods`, `employee_schedule_audits` (plus nullable `organization_id`, `employee_profile_id`, `billing_source` on `requests` and `trips`).
8. **Polymorphic `bookingId`:** `payments.booking_id` and `wallet_transactions.booking_id` intentionally have **no** single-table FK to `requests.id` because `resolvePayableBooking()` resolves against either a standalone `Trip` (`requestId === null`) or a `Request` group. The partial unique index `payments_one_inflight_per_booking_idx` still enforces one active payment per booking.
9. **Local validation before Supabase:** Validate all phases against the local Docker PostGIS container first, then cut over environment variables to Supabase.

---

## 3. Local Dev Database (Already Running & Populated)

- **Docker container:** `commuter-postgis-dev` (`postgis/postgis:16-3.4-alpine`) on `127.0.0.1:5433`.
- **Database:** `commuter_pg` (populated with the reconciled 6,890-document snapshot + 17 GridFS media files in `.local-uploads/`).
- **Local connection string (dev only):**
  ```powershell
  $env:DATABASE_URL = "postgresql://postgres:commuter_local_dev_only@127.0.0.1:5433/commuter_pg?schema=public"
  $env:DIRECT_URL = "postgresql://postgres:commuter_local_dev_only@127.0.0.1:5433/commuter_pg?schema=public"
  ```
- **Do NOT remove** existing `commuter-restore-*` MongoDB Docker containers or modify the MongoDB source database.

---

## 4. Foundation & Repository Files (Reuse — Do Not Rewrite)

- `prisma/schema.prisma` — 55 normalized models covering all in-scope collections + B2B.
- `prisma/migrations/20261227000100_init_commuter_postgis/migration.sql` & `prisma/sql/0001_postgis_and_invariants.sql` — native PG sequences (`user_number_seq`, `trip_number_seq`, `ride_number_seq`, `station_suggestion_number_seq`), PostGIS `geom` sync triggers + GIST indexes, partial unique indexes, wallet `CHECK` constraints, and immutable `wallet_transactions` trigger (`trg_immutable_wallet_tx`).
- `src/lib/db/prisma.ts` — `prisma`, `withTx(fn)`, `TxClient`, `lockOrCreateWallet(tx, userId)` (`SELECT ... FOR UPDATE`).
- `src/lib/db/ids.ts` — `newEntityId()`, `isValidEntityId()`, `assertEntityId()`, `nextPublicNumber("user"|"trip"|"ride"|"station_suggestion", client?)`.
- `src/lib/db/money.ts` — `toMinor`, `fromMinor`, `toOptionalMinor`, `fromOptionalMinor`.
- `src/lib/db/spatial.ts` — `findNearestStations()`, `acquireTripSpacingLock(tx, userId, date)`.
- `src/lib/storage/mediaStorage.ts` — `putMediaObject()`, `getMediaObject()`.
- `src/lib/mappers/dto.ts` — `mapUserToDto`, `mapDriverToDto`, `mapWalletToDto`, `mapWalletTxToDto`, `mapPaymentToDto`, `mapRequestToDto`, `mapTripToDto`, `mapRideToDto`, `mapStationToDto`, `mapOperatingCityToDto`, `mapVehicleToDto`.
- `src/lib/repositories/user.repo.ts` — Phase C1 repo.
- `src/lib/repositories/catalog.repo.ts` — Phase C2 repo.
- `src/lib/repositories/ledger.repo.ts` — Phase C3 repo (`appendPaymentTimeline`, `findPaymentWithTimeline`, `mergeJsonRecord`, `addUniqueString`, `isPrismaUniqueViolation`, withdrawal/refund DTO mappers).
- `src/lib/repositories/growth.repo.ts` — Phase C3 repo (`claimPromoCodeSlot`, `decrementPromoCodeSlot`, promo/referral DTO mappers).
- `src/lib/repositories/booking.repo.ts` — Phase C4 repo (`tripInclude`, `rideInclude`, `findTripDto/Row/Dtos`, `findRideDto/Row/Dtos`, `findRequestDto`, `appendRideLog`, `setRideDriverOffer`, `withTxRetry`, `isTransientTxConflict`).
- `src/lib/repositories/ride.repo.ts` — Phase C4 repo (`mapAvailabilityToDto`, `findAvailabilityDto/Dtos`, `mapTripShareToDto`).
- `src/lib/repositories/comms.repo.ts` — Phase C5 repo (`Notification`, `NotificationTemplate`, `AdminActivityNotification`, `PushSubscription`, `TripMessage`, `ChatReadState`, `ChatReport`, `SupportConversation`, `SupportMessage`, `Rating`, `RideIncident`, `TripReport`, `AuditLog` DTO mappers).
- **ETL & Verification scripts** (`scripts/pg-migration/`, tracked in git):
  - `import-ejson-backup.ts` (includes `nestedJson()` fix for BSON `Int32`/`Double` and nested `JsonNull`)
  - `reconcile.ts`
  - `verify-invariants.ts`, `verify-phase-c1.ts`, `verify-phase-c2.ts`, `verify-phase-c3.ts`, `verify-phase-c4.ts`, `verify-phase-c5.ts`

---

## 5. Migration Rules & Conventions (Important for Next Agent)

- **Windows PowerShell 5.1:** Do NOT use `&&` or `||` in `run_command`; use `;` and check `$LASTEXITCODE`.
- **Running `tsx` verification scripts that import `server-only` files:** Always pass the repo hook:
  ```powershell
  node --import ./tests/register-next-server-hook.mjs --import tsx scripts/pg-migration/verify-phase-c5.ts
  ```
  (`tests/register-next-server-hook.mjs` already maps both `next/server` and `server-only`.)
- **JSONB updates:** Use `mergeJsonRecord(current, patch, unsetKeys)` from `src/lib/repositories/ledger.repo.ts` to emulate Mongo dotted `$set`/`$unset`. Write dates inside JSON as ISO strings.
- **Prisma `Json[]` / array typing:** When passing typed TS arrays to Prisma `Json` columns, cast `as unknown as Prisma.InputJsonValue`.
- **Sequences:** Always allocate `tripNumber` / `rideNumber` / `userNumber` / `requestNumber` explicitly via `nextPublicNumber(..., tx)` inside `withTx`.
- **TTL collections (`driver_locations`, `ride_location_samples`, `trip_shares`):** No automatic Mongo TTL in PG; filter `expiresAt > now` on reads and delete expired rows opportunistically.
- **Immutable ledger (`wallet_transactions`):** Never delete rows or mutate `user_id`, `type`, or `amount_minor`.
- **Do NOT touch:** `src/app/api/admin/backups/*` (MongoDB snapshot exporter, keep until after Supabase cutover) and `src/lib/walletPenalty.ts` (pure helpers imported by unit tests; keep exports intact).

---

## 6. Phase C5 — COMPLETED Summary

All 44 runtime files migrated to Prisma 6 + `src/lib/repositories/comms.repo.ts`:
- **Safety & Incidents (6/6):** `lib/notifications/rideIncident.ts`, `api/admin/incidents/**`, `api/actions/ride/[rideId]/incident/**`
- **Trip Chat, Read States & Reports (6/6):** `api/trips/[id]/chat/**`, `api/chat/unread`, `api/admin/chat-reports/**`
- **Notifications, Templates & Web Push (13/13):** `api/admin/notifications/**`, `lib/notifications/ensureDefaultTemplates.ts`, `api/admin/activity-notifications`, `api/push/subscriptions`, `api/notifications/**`, `admin/notifications/page.tsx`, `user/notifications/page.tsx`
- **Support Chat (9/9):** `lib/support/unread.ts`, `api/support/**`, `api/admin/support/**`
- **Ratings, Reports, Audit Logs & Dashboard Stats (10/10):** `api/trips/[id]/rating`, `api/trips/[id]/report`, `api/admin/stats`, `admin/dashboard/page.tsx`, `admin/trip-reports/page.tsx`, `api/logs/**`

### Intentionally Kept Until Cutover (3 files)
- `src/app/api/admin/backups/export/route.ts` — MongoDB snapshot exporter
- `src/app/api/admin/backups/route.ts` — MongoDB backup metadata endpoint
- `src/lib/walletPenalty.ts` — contains Mongoose `PipelineStage`/`Types` type imports for unit tests; pure helpers are reused

### Phase C5 Verification Results
- **Mongoose import scan:** 0 unintended imports in `src/` outside the intentionally kept files above.
- **TypeScript:** `npx tsc --noEmit -p .` → **0 errors**.
- **Live DB verification:** `scripts/pg-migration/verify-phase-c5.ts` → `PHASE_C5_COMMS_AND_LOGS_VERIFIED_OK` (notifications: 1110, templates: 14, push: 2, admin activity: 423, trip messages: 21, chat reports: 1, support conversations: 5, support messages: 20, ratings: 6, incidents: 1, audit logs: 40; rolled-back tx checks passed).
- **Unit tests (`npm test`):** 557 / 584 passed. The 27 failures are legacy tests asserting Mongo/Mongoose regex syntax or mocking `@/lib` with Mongoose stubs; they should be updated during final test cleanup.

---

## 7. Phase C6 — DONE (code): B2B live wiring

- `src/lib/repositories/b2b.repo.ts`: employee/trip DTOs shaped like `mockData.ts` types; `createEmployee`, `updateEmployee`, `listEmployees`, `listOrganizationTrips`, `resolveOrganization`.
- APIs (admin-only via `adminAuth`): `GET/POST /api/b2b/employees`, `PATCH /api/b2b/employees/[id]` (id or employeeCode), `GET /api/b2b/trips`; optional `?org=<slug|id>`.
- `src/app/b2b/page.tsx` loads live data for admins when an organization exists; otherwise the demo `mockData.ts` is used. `B2BExperience` takes `liveEmployees`/`liveTrips`; in live mode localStorage demo persistence is off and employee add/edit syncs to the API.
- Not wired (still demo data): fleet, drivers, coverage, wallet/PO/contracts tables in `B2BOperations`/`moduleTables`. No organizations exist in the DB yet — create one (and `b2b_packages`) before the page shows live data.

## 8. Supabase Migration Complete — Remaining Go-Live Steps

### Verified on Production Supabase (`aws-0-eu-west-1.pooler.supabase.com` — `vtrghuwgzttnyszigurl`)
- **Migration:** `20261227000100_init_commuter_postgis` applied cleanly over session pooler (`:5432`).
- **Import:** `commuter-all-2026-12-27T11-19-04-956Z.ejson.ndjson.gz` imported (exit 0; `users=278`, `drivers=149`, `wallets=140`, `stations=3688` [Cairo 2,372 + Abu Dhabi 1,316], `requests=77`, `trips=241`, `rides=5`, `payments=72`, `wallet_transactions=351`, `notifications=927`, `media_files=138`).
- **Importer fixes added during prod import:** Mapped legacy `EG-*` / `AE-*` / `SA-*` prefixes in `regionEnum()` + `cityOrLegacy()` helper, and deduplicated `map_settings`, `stationregionstates`, and `stations` (legacy `EG-CAIRO` vs modern `EGY/cairo`).
- **Reconciliation (`reconcile.ts`):** `financialsMatch: true` (`walletBalance=1458100`, `walletOwed=0`, `paymentsTotal=948900`, `walletTxTotal=2870300`), `postgisGeometriesPopulated: true`.
- **Pooler smoke test (`:6543?pgbouncer=true`):** `PROD_SUPABASE_POOLER_SMOKE_OK`, all 4 sequences seeded (`user=1000`, `trip=10000`, `ride=1000`, `station_suggestion=4`), PostGIS Cairo (`3`) and Abu Dhabi (`3`) queries OK.

### Verified on Test Supabase (`aws-1-eu-west-1.pooler.supabase.com`)
- **Migration:** `20261227000100_init_commuter_postgis` applied cleanly over session pooler (`:5432`).
- **Import:** Full snapshot `commuter-ae-all-2026-12-27T11-13-58-059Z.ejson.ndjson.gz` imported (exit 0; exact match to local DB: `users=163`, `drivers=99`, `wallets=68`, `stations=3687`, `requests=164`, `trips=274`, `rides=22`, `payments=165`, `wallet_transactions=239`, `notifications=1110`, `media_files=17`).
- **Reconciliation (`reconcile.ts`):** `financialsMatch: true` (`walletBalance=3657200`, `walletOwed=0`, `paymentsTotal=2670900`, `walletTxTotal=6605300`), `postgisGeometriesPopulated: true`.
- **Pooler smoke test (`:6543?pgbouncer=true`):** `SUPABASE_POOLER_SMOKE_OK`, all 4 sequences seeded (`user=1000`, `trip=10000`, `ride=1000`, `station_suggestion=14`), PostGIS `ST_DWithin` Cairo query returned 3 nearest stations.
- **Storage fix:** `src/lib/storage/mediaStorage.ts` now falls back to `NEXT_PUBLIC_SUPABASE_URL` when `SUPABASE_URL` is unset.

- **Media Storage (`uploads` bucket):** `upload-local-media.mjs test` → `uploaded=17, missing=0, failed=0`; `upload-local-media.mjs prod` → `uploaded=138, missing=0, failed=0`. Local Docker dev automatically uses `.local-uploads/` fallback via `src/lib/storage/mediaStorage.ts`.
- **Unit tests (`npm test`):** Improved from `557/584` to **`575/584` passing** after updating 12 static-regex guard test files for Prisma. Only 9 legacy failures remain (6 Mongoose module-mock/enum test files, 1 Mongoose `Request.pre("save")` hook test, 1 `liveShareConfig` log assertion, and 1 `phase8bGuards` ordering regex).

### Remaining Manual Steps Before Switching Production Traffic
1. **Set env vars on your hosting (Vercel/VPS):**
   - `DATABASE_URL` (`:6543/postgres?pgbouncer=true`) & `DIRECT_URL` (`:5432/postgres`)
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
2. **Deploy** and run the 5-minute manual smoke test (auth, `/create`, `/api/trips`, Kashier checkout/webhook, `/my-trips`, `/my-requests`, `/admin/*`, `/api/upload/[filename]`).
3. **(Optional)** Seed a B2B `Organization` + `B2bPackage` row to switch `/b2b` from demo data to live data (`npm run b2b:seed-pilot`).

---

## 9. B2B 3-Party Platform Roadmap & Status

### Approved 3-Party Domain Architecture
1. **Milestone 1 — Client Organization (`tenantType = "client_org"`):** Roles `org_admin`, `hr`, `accountant`, `auditor`, `operations`, `manager`, `employee`.
2. **Milestone 2 — Fleet / Vehicle Provider (`tenantType = "fleet_provider"`, dedicated `fleet_providers` table):** Roles `provider_admin`, `hr`, `accountant`, `auditor`, `operations`, `manager`, `driver`.
3. **Milestone 3 — Commuter Platform (`tenantType = "platform"`):** Roles `super_admin`, `ops`, `finance`, `auditor`, `support` + mobility matching, route optimization, pricing/margins, promos, cross-tenant oversight.
- **Multi-region & currency:** Default **`EGY` / `cairo` / `EGP`**, with first-class support for **`KSA` / `riyadh` / `SAR`** and **`UAE` / `abu-dhabi` / `AED`**.

### Milestone 1 — Phase 1A (DONE)
- **Prisma migration:** `prisma/migrations/20261230000100_b2b_phase_1a_foundation/migration.sql` (applied on local Docker DB; run `npm run db:migrate` on Test/Prod Supabase before deploying Phase 1A).
  - Added models: `FleetProvider`, `TenantMembership`, `TenantAuditLog`, `OrganizationWallet`, `OrganizationWalletTransaction`, `PurchaseOrder` (61 Prisma models total).
  - Added DB-level `CHECK` constraints (`org_wallets_non_negative_check`, `org_wallet_tx_positive_amount_check`, `purchase_orders_positive_amount_check`) and immutability triggers (`trg_immutable_org_wallet_tx`, `trg_immutable_tenant_audit_logs`).
- **Domain modules:**
  - `src/lib/b2b/rbac.ts` — 3-party permission matrix (`resolveEffectivePermissions`, `requireClientOrgPermission`, `B2B_REGION_PROFILES` for `EGY`/`EGP`, `KSA`/`SAR`, `UAE`/`AED`). Auditors hold strictly read/export permissions; Accountants (`po:create`) vs Managers (`po:approve`) separation of duties enforced.
  - `src/lib/b2b/audit.ts` — `appendTenantAuditLog(db, ...)` & `listTenantAuditLogs(...)`.
  - `src/lib/repositories/b2b-finance.repo.ts` — `lockOrCreateOrgWallet` (`SELECT ... FOR UPDATE`), `getOrgWalletSummary`, `listOrgWalletTransactions`, `createPurchaseOrder`, `approvePurchaseOrder`, `fundPurchaseOrder` (idempotent), `reserveOrgWalletMinor` (idempotent).
  - `src/lib/repositories/b2b.repo.ts` — updated with audit logging on employee create/update, `listOrgMembers`, `upsertOrgMember`, and `loadB2bPortalSnapshot` (wired into `/b2b`, `/b2b/[portal]`, and `/b2b/[portal]/[section]`).
- **API routes wired with `requireClientOrgPermission`:**
  - `GET/POST /api/b2b/employees`, `PATCH /api/b2b/employees/[id]`, `GET /api/b2b/trips`
  - `GET /api/b2b/wallet`
  - `GET/POST /api/b2b/purchase-orders`, `PATCH /api/b2b/purchase-orders/[id]` (`approve` | `fund`)
  - `GET/POST /api/b2b/members`
  - `GET /api/b2b/audit-logs`
- **Pilot seed & verification:**
  - `npm run b2b:seed-pilot` (`scripts/b2b/seed-pilot-org.ts`, supports `--region=EGY|KSA|UAE`; seeded `cairo-enterprise-pilot` in `EGP` with 3 packages, 5 employees, funded `250,000 EGP` wallet via `PO-2026-001`, and `nile-fleet-services` `FleetProvider`).
  - `scripts/pg-migration/verify-b2b-phase-1a.ts` → `B2B_PHASE_1A_FOUNDATION_VERIFIED_OK`.

### Milestone 1 — Phase 1B (DONE)
- **Client-safe types & multi-currency formatter:** `src/types/b2b.ts` (`B2bLivePortalPayload`, `formatB2bMoney` supporting `EGP` / `ج.م`, `SAR` / `ر.س`, `AED` / `د.إ`).
- **Repository additions (`src/lib/repositories/b2b.repo.ts`):** `listDepartments`, `upsertDepartment`, `listPackages`, `upsertPackage`, `normalizeOrgPolicyConfig`, `updateOrgSettings`, `listOrgComplaints`, `bulkImportEmployees` (insert, update, in-file duplicate dedupe, row validation errors, allowance period sync, audit log), and full `loadB2bPortalSnapshot` returning `livePortal`.
- **New API routes (all RBAC-guarded via `requireClientOrgPermission`):**
  - `GET/POST /api/b2b/departments`
  - `GET/POST /api/b2b/packages`
  - `GET/PATCH /api/b2b/settings`
  - `GET /api/b2b/complaints`
  - `POST /api/b2b/employees/import` (`.xlsx` via `ExcelJS`, `.csv`, or JSON rows)
  - `GET /api/b2b/reports/export` (`?type=mobility|department_spend|wallet_ledger|audit_logs&format=xlsx|csv`)
- **UI wiring:**
  - `src/components/b2b/CorporateLiveModules.tsx` (`CorporateLiveModulePage` for `wallet`, `purchaseOrders`, `permissions` + immutable audit viewer, `settings` + package editor, `complaints`, `reports`; `CorporateBulkImportModal` for `.xlsx`/`.csv` upload + template download).
  - `src/components/b2b/B2BExperience.tsx` + `/b2b`, `/b2b/[portal]`, `/b2b/[portal]/[section]` wired to live `Overview` KPIs, dynamic org header/currency, live export button, and `CorporateLiveModules`.
- **Verification:** `scripts/pg-migration/verify-b2b-phase-1b.ts` → `B2B_PHASE_1B_CORPORATE_PORTAL_VERIFIED_OK`.

### Milestone 1 — Phase 1C (DONE — Milestone 1 Complete)
- **Corporate wallet capture & release (`src/lib/repositories/b2b-finance.repo.ts`):** Added idempotent `captureOrgWalletReservationMinor` (`trip_capture` ledger entry, decrements `reservedMinor` & `balanceMinor`, increments `totalDebitedMinor`) and `releaseOrgWalletReservationMinor` (`trip_release` ledger entry, restores available balance).
- **Transactional Allowance & Booking Engine (`src/lib/services/b2b/allowanceEngine.ts`):**
  - `bookB2bAllowanceTrip`: server-computed `computeTripPriceEgp` & `computePickupTime`, effective package resolution (`overridePackage ?? role.defaultPackage`), eligibility/start-date, vehicle whitelist (exact keys + `Premium`/`Standard`/`Shared` aliases), scheduled booking flag, airport transfer policy + Executive leadership override, `dailyTripLimit`, remaining monthly **budget** AND **KM**, `FOR UPDATE` row locks on `employee_allowance_periods` & `organization_wallets`, PostGIS `Trip` creation (`billingSource = "B2B_ALLOWANCE"`, `paymentStatus = "paid"`, `status = "submitted"`), `employee_schedule_audits` + `tenant_audit_logs`.
  - `captureEmployeeTripAllowance` + `captureEmployeeTripAllowanceIfB2b` (hooked into `src/lib/services/tripEarnings.ts` `settleTripEarning` so every driver/ride completion path settles B2B allowances automatically & idempotently).
  - `cancelB2bAllowanceTrip` (releases both employee period reservation and corporate wallet reservation + audit trail).
  - `rescheduleEmployeeTrip` (enforces `allowScheduleEditMinutesBeforePickup` cutoff, `dailyTripLimit` on target day, atomic cross-month reservation transfer when moving across calendar months, and writes `employee_schedule_audits`).
  - `renewOrganizationAllowancePeriods` (idempotent monthly period provisioning; unused allowance expires when `unusedAllowanceRollover = false`, or carries over unspent remainder when `true`).
- **New RBAC-guarded APIs:**
  - `GET/POST /api/b2b/bookings`
  - `PATCH /api/b2b/bookings/[tripId]` (`action: "reschedule" | "cancel"`)
  - `POST /api/b2b/allowances/renew`
- **Verification:** `scripts/pg-migration/verify-b2b-phase-1c.ts` → `B2B_PHASE_1C_ALLOWANCE_ENGINE_VERIFIED_OK`.

### Milestone 2 — Phase 2A (DONE)
- **Prisma migration (`20261230000200_b2b_phase_2a_fleet_provider`):**
  - Added models: `FleetVehicle` (`fleet_vehicles`), `ProviderDriver` (`provider_drivers`), `ProviderShift` (`provider_shifts`), `ProviderContract` (`provider_contracts`), `ProviderWallet` (`provider_wallets`), `ProviderWalletTransaction` (`provider_wallet_transactions`), `ProviderPayoutRequest` (`provider_payout_requests`), plus optional `fleetProviderId` & `fleetVehicleId` links on `Trip` and `Ride` (68 Prisma models total).
  - Added DB-level `CHECK` constraints (`fleet_vehicles_capacity_check`, `provider_contracts_commission_bps_check`, `provider_wallets_non_negative_check`, `provider_wallet_tx_positive_amount_check`, `provider_payout_requests_positive_amount_check`) and immutability trigger `trg_immutable_provider_wallet_tx`.
- **Domain & finance repositories:**
  - `src/lib/b2b/rbac.ts` — added `requireFleetProviderPermission` supporting `fleet_provider` roles (`provider_admin`, `hr`, `accountant`, `auditor` [strictly read/export], `operations`, `manager`, `driver`) and Commuter platform overrides.
  - `src/lib/repositories/fleet.repo.ts` — UI-compatible DTOs & upserts for `FleetVehicle`, `ProviderDriver` (automatic document expiry compliance check), `ProviderShift`, `ProviderContract`, and `ProviderMember` with immutable `tenant_audit_logs`.
  - `src/lib/repositories/fleet-finance.repo.ts` — `lockOrCreateProviderWallet` (`SELECT ... FOR UPDATE`), idempotent `creditProviderTripEarning` (deducting Commuter `commissionBps` per active contract), `requestProviderPayout` (`payout_reserve`), and `reviewProviderPayout` (`approve` / `settle` [`payout_settled`] / `reject` [`payout_release`]).
  - Hooked `creditProviderTripEarning` into `src/lib/services/tripEarnings.ts` (`settleTripEarning`) so completed provider-operated trips automatically settle **both** sides of the double-sided ledger (Client Org debit + Fleet Provider net credit).
- **RBAC-guarded Provider APIs:**
  - `GET/POST /api/provider/vehicles`
  - `GET/POST /api/provider/drivers`
  - `GET/POST /api/provider/shifts`
  - `GET/POST /api/provider/contracts`
  - `GET /api/provider/wallet`
  - `GET/POST /api/provider/payouts`, `PATCH /api/provider/payouts/[id]`
  - `GET/POST /api/provider/members`
  - `GET /api/provider/audit-logs`
- **Pilot seed & verification:**
  - Extended `scripts/b2b/seed-pilot-org.ts` (`npm run b2b:seed-pilot`) to seed `nile-fleet-services` (`EGY`/`EGP`, plus `KSA`/`SAR` & `UAE`/`AED`) with 3 shifts, 5 drivers, 5 vehicles, active `CTR-2026-001` contract (`15%` commission), and active `ProviderWallet`.
  - `scripts/pg-migration/verify-b2b-phase-2a.ts` → `B2B_PHASE_2A_FLEET_PROVIDER_VERIFIED_OK`.

### Milestone 2 — Phase 2B (DONE)
- **Live Fleet / Operations Portal Snapshot & Types:**
  - Extended `src/types/b2b.ts` with `B2bProviderSummary`, `B2bProviderCapabilities`, `B2bFleetVehicleDto`, `B2bFleetDriverDto`, `B2bProviderShiftDto`, `B2bProviderContractDto`, `B2bProviderWalletSummaryDto`, `B2bProviderWalletTxDto`, `B2bProviderPayoutDto`, `B2bProviderMemberDto`, and `B2bProviderLivePortalPayload`.
  - Added `listProviderTrips` & `loadProviderPortalSnapshot` in `src/lib/repositories/fleet.repo.ts` (gracefully returning `{}` for unauthenticated visitors so demo mode remains intact).
  - Wired `/b2b`, `/b2b/[portal]`, and `/b2b/[portal]/[section]` server components to load both `loadB2bPortalSnapshot` and `loadProviderPortalSnapshot` in `Promise.all`.
- **Operations Portal Live UI & Provider Export API:**
  - Created `src/app/api/provider/reports/export/route.ts` — RBAC-guarded `.xlsx` (`ExcelJS`) and UTF-8 BOM `.csv` exports for `fleet_inventory`, `driver_compliance`, `shifts`, `payout_ledger`, and `audit_logs`.
  - Created `src/components/b2b/ProviderLiveModules.tsx` — live PostgreSQL views & forms for `/b2b/operations/shifts`, `/b2b/operations/contracts`, `/b2b/operations/pricing` (including Provider Wallet summary, Payout Request submission, Platform Approve/Settle/Reject actions, and immutable `provider_wallet_transactions` ledger), and `/b2b/operations/settings` (Provider RBAC team members, 5-report XLSX/CSV export hub, and immutable `tenant_audit_logs` stream).
  - Wired `FleetManagement` (`src/components/b2b/B2BOperations.tsx`) and `Overview` / `LiveDispatch` (`src/components/b2b/B2BExperience.tsx`) to live `FleetProvider` data (`POST /api/provider/vehicles`, `POST /api/provider/drivers`, driver document compliance badges, live currency & tenant badges).
- **Verification:**
  - `scripts/pg-migration/verify-b2b-phase-2b.ts` → `B2B_PHASE_2B_OPERATIONS_PORTAL_VERIFIED_OK`; `npx next typegen` & `npx tsc --noEmit -p .` → 0 errors.

### Next — Milestone 3 — Phase 3A (Commuter Platform Orchestrator: Mobility Algorithms & Margin Pricing Engine)
1. Build `src/lib/services/mobility/pricing.ts` (Client Org tariff / package fare vs Fleet Provider payout vs Commuter platform margin, `service_contracts` bridging Client Orgs ↔ Fleet Providers across `EGP`/`SAR`/`AED`), `src/lib/services/mobility/matcher.ts` (trip-to-fleet matching across capacity, `vehicleTypeKey`, active `ProviderShift` window, PostGIS proximity/coverage zone, driver rating & document compliance), and `src/lib/services/mobility/optimizer.ts` (shared-ride clustering & stop ordering across co-directional employee trips).
2. Followed by **Milestone 3 — Phase 3B** (Corporate promos/discounts, cross-tenant Commuter Admin B2B Control Center APIs & UI `/api/admin/b2b/*`, and unified cross-tenant SLA/margin/utilization XLSX/CSV exports).
