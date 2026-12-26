# Commuter B2B PostgreSQL Migration — Agent Handoff

**Status:** Assessment and migration preparation only. No application code, database configuration, Supabase project, or production data has been changed.

## Current decisions

- **Database:** PostgreSQL + PostGIS. Use Supabase for interim production and a separate Supabase account/project for shared testing. Use local Docker PostgreSQL/PostGIS for developer machines and disposable CI databases.
- **Backend:** Keep the existing Next.js App Router application as both frontend and backend for the initial launch. After the complete MongoDB data copy has been validated, migrate the existing Next.js services/Route Handlers to PostgreSQL. **Do not introduce NestJS for this initial launch.** A future NestJS extraction is a separate, deferred decision requiring explicit approval.
- **PostgreSQL ORM:** Use Prisma as the recommended ORM for ordinary typed application queries and schema migrations, subject to isolated validation of transactions, connection pooling, and PostGIS usage. Maintain reviewed SQL migrations for PostGIS extensions, spatial columns/indexes, and other database-specific features; use parameterized SQL for spatial operations Prisma does not express well. The MongoDB copy and reconciliation remain a separate controlled migration/ETL process—Prisma alone is not a data migration strategy.
- **Repository/deployment:** Keep the current GitHub repository. Maintain a protected current-version branch and an isolated B2B branch/deployment, with separate environment secrets, Supabase projects/accounts, storage and integrations. A new repository is not currently recommended.
- **Migration safety:** Copy, reconcile, and cut over; never empty, delete, or overwrite the MongoDB source. Preserve existing users, drivers, trips, rides, payments/transactions and all references/history.
- **Organization model:** Design for multiple authorities, with one authority able to launch first. HR/SSO is intended to be the employee eligibility source; provider and contract remain unknown.
- **Employee packages:** Authority pays for monthly KM + monetary packages assignable to roles or individual employees. An employee-specific package overrides the role package. Unused allowances expire at renewal. Employees may change schedules within authority policy, with an audit trail.

## Repository findings

- Next.js 16 App Router / React 19 / TypeScript application.
- Initial inventory found 50 Mongoose model files and 208 API Route Handler files.
- Mongoose sessions/transactions are used in payment, wallet, trip and related workflows; replacing Mongoose is a persistence/transaction rewrite, not a connection-string change.
- Initial package audit found Mongoose and Ably, but no PostgreSQL driver/ORM, NestJS or Redis client dependency. Prisma is the recommended target ORM, not yet installed or validated.
- Core models include `User`, `Driver`, `Vehicle`, `Availability`, `Trip`, `Ride`, `Request`, `Payment`, `Wallet`, `WalletTransaction`, `Rating`, `RideIncident`, `TripReport`, `RefundRequest`, `Station`, `Notification` and supporting configuration/audit models.
- `/b2b` UI is currently mock-backed (`src/components/b2b/mockData.ts`), not a production employee/fleet/trips backend.
- `src/app/api/upload/route.ts` stores file objects in MongoDB GridFS bucket `uploads`. GridFS files are not ordinary documents and need a separate object-storage transfer with metadata/path and checksum validation.
- Mongo TTL/ephemeral behavior exists in security rate limits, driver/ride location samples, chat read state, live-share records and trip-spacing locks. Inventory and disposition each before migration.
- Existing scripts cover Mongo audits/backfills/indexes; no PostgreSQL migration/transfer pipeline was identified.

## MongoDB snapshot evidence

Atlas `dbStats` supplied by the owner:

- 53 collections, 0 views
- 9,939 documents
- 158,236,139 bytes logical data (about 151 MiB)
- 172,572,672 bytes allocated (about 165 MiB)
- 8,863,744 bytes index size (about 8.45 MiB)

This is one point-in-time aggregate, not a growth or workload estimate. The supplied `collStats` result was one unnamed collection with 5 documents, not a complete collection breakdown.

Still unknown: Atlas tier, named stats for all collections, database growth/load, backup/PITR configuration and retention, restore-test evidence, RPO/RTO, and data-residency obligations.

## Infrastructure notes

- Owner reports Hostinger KVM 1. Current public listing showed 1 vCPU, 4 GB RAM, 50 GB NVMe, 4 TB bandwidth and weekly VPS backups. Provisioned region/resources and restore behavior are unverified. It is not the selected PostgreSQL production host.
- Supabase supports PostGIS. Enable it in the dedicated `extensions` schema and use GIST indexes.
- Supabase daily backups, retention, and PITR depend on plan/configuration. Verify current terms, cost, recovery window and restore procedure; restore into a separate project, not over production.
- Supabase database backups do not include Storage API files. GridFS uploads need their own backup and transfer.
- Supabase's published region list checked during planning did not include Saudi Arabia. Region selection is not itself compliance approval. **Do not load authority/employee production data until the authority/legal owner approves the data location and contract.**
- Persistent Next.js backend connectivity must use a supported server-side connection mode: direct connection when the host can use IPv6 (or approved IPv4 access), otherwise an appropriate session pooler. Use a bounded connection pool. Keep credentials server-side only.
- Do not use Supabase Auth/Data API/Edge Functions as product dependencies by assumption; application auth and authorization remain in the existing application unless separately decided.

## Next actions for the next agent

1. Read this handoff and `AGENTS.md`; confirm the user has authorized the specific work before editing code or accessing any production system.
2. Finish the **read-only** Atlas baseline: cluster tier, one named `collStats` summary for every collection, storage growth/usage metrics, backup/PITR policy and retention. Never request credentials, connection strings or raw PII in chat.
3. Before any migration rehearsal, verify an Atlas backup by restoring it to a separate isolated Atlas cluster. Do not restore over production. Record measured restore results/RPO/RTO.
4. Confirm Saudi data-residency/privacy requirements and Supabase region/plan/account owners. Test environment must use synthetic or explicitly sanitized data. No production data until compliance and backup gates are approved.
5. Finish the full collection + GridFS mapping and target ERD, including legacy ID strategy, password-hash continuity, financial ledger invariants, tenant isolation, TTL records, and rollback/cutover procedure.
6. Only after design approval, build PostgreSQL/PostGIS schema and a repeatable, non-destructive copy/validation tool. Copy all in-scope MongoDB data and GridFS files; keep MongoDB unchanged. Reconcile collection/document/object counts, IDs/references, balances/transactions, payment IDs, and user-visible histories. Treat this as a dedicated migration/ETL process, not an ORM-only operation.
7. **After the complete copy passes reconciliation**, update the current Next.js service/persistence layer to PostgreSQL, using Prisma for ordinary application queries and reviewed SQL for PostGIS/database-specific features. Keep Next.js as the initial backend. Test Prisma transaction and connection-pool behavior, spatial queries, auth/session continuity, APIs, payments/webhooks, uploads, trip/ride history, background work, performance and rollback in the isolated environment before production cutover.
8. Keep MongoDB intact and read-only after cutover for the agreed retention/verification period. Do not dual-write wallets/payments. Define how rollback handles writes committed only in PostgreSQL.

## Design and operational guardrails

- Modular monolith; Next.js is the sole backend for initial launch. No NestJS implementation in this scope.
- Use tenant-scoped constraints and authorization; preserve stable IDs and existing user identity/history.
- Use PostGIS for durable spatial queries; keep high-frequency/current operational state ephemeral only when justified.
- Use transaction-safe reservations/assignments and an immutable financial journal with idempotency; never trust client prices or balances.
- Index from real query patterns; validate composite/spatial indexes with `EXPLAIN (ANALYZE, BUFFERS)`.
- Use connection pooling, keyset/cursor pagination, least-data response shaping, and avoid N+1 queries.
- Queue heavy/retryable work; apply external API timeouts and bounded exponential backoff with jitter.
- Add OpenTelemetry and measure P95/P99 latency. Plan for peak loads; Redis is optional and only for justified ephemeral/cache use.
- Keep secrets out of source control and chat. Do not expose Supabase database/service-role credentials to browsers.
- Preserve the uploaded `System Design.txt` constraints: PostgreSQL/indexing, compression and HTTP caching, lazy loading/code splitting, debounced/abortable search, virtualization for long lists, WebP/AVIF image policy, safe availability checks, and backup/restore validation.

## Explicit non-goals until separately approved

- No application feature implementation before the data inventory, target design and migration gates are accepted.
- No production Supabase provisioning or production data transfer before region/compliance and backup/restore approval.
- No deletion/emptying/decommissioning of MongoDB.
- No NestJS backend for this initial launch.
- No new GitHub repository at this stage.
