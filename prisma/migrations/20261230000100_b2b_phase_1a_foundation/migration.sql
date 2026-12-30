-- =============================================================================
-- B2B Milestone 1 — Phase 1A Foundation Migration
-- Multi-tenant RBAC (Client Orgs, Fleet Providers, Commuter Platform),
-- immutable tenant audit logs, corporate wallets & immutable ledger, and POs.
-- Default region/currency: EGY / EGP (supports KSA / SAR and UAE / AED).
-- =============================================================================

-- 1. New Enums
DO $$ BEGIN
  CREATE TYPE "TenantType" AS ENUM ('client_org', 'fleet_provider', 'platform');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "TenantMembershipStatus" AS ENUM ('active', 'invited', 'suspended');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "OrgWalletTxType" AS ENUM (
    'allocation_credit',
    'trip_reserve',
    'trip_release',
    'trip_capture',
    'trip_refund',
    'admin_adjustment_credit',
    'admin_adjustment_debit'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PurchaseOrderStatus" AS ENUM (
    'draft',
    'pending_approval',
    'approved',
    'rejected',
    'funded',
    'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Align organizations defaults to EGY / cairo / EGP
ALTER TABLE "public"."organizations"
  ALTER COLUMN "region_code" SET DEFAULT 'EGY',
  ALTER COLUMN "city_code" SET DEFAULT 'cairo',
  ALTER COLUMN "currency_code" SET DEFAULT 'EGP';

-- 3. Dedicated Fleet Providers table (Milestone 2 supplier entity, stubbed for clean FKs/RBAC)
CREATE TABLE IF NOT EXISTS "public"."fleet_providers" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_ar" TEXT NOT NULL DEFAULT '',
  "region_code" "RegionCode" NOT NULL DEFAULT 'EGY',
  "city_code" TEXT NOT NULL DEFAULT 'cairo',
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "contact_email" TEXT,
  "contact_phone" TEXT,
  "tax_registration_no" TEXT,
  "commercial_reg_no" TEXT,
  "compliance_config" JSONB,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "fleet_providers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "fleet_providers_slug_key"
  ON "public"."fleet_providers"("slug");
CREATE INDEX IF NOT EXISTS "fleet_providers_region_code_city_code_active_idx"
  ON "public"."fleet_providers"("region_code", "city_code", "active");

-- 4. Tenant Memberships (3-party RBAC: client_org | fleet_provider | platform)
CREATE TABLE IF NOT EXISTS "public"."tenant_memberships" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "tenant_type" "TenantType" NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "denied_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "TenantMembershipStatus" NOT NULL DEFAULT 'active',
  "invited_by_user_id" TEXT,
  "last_accessed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tenant_memberships_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenant_memberships_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tenant_memberships_user_id_tenant_type_tenant_id_key"
  ON "public"."tenant_memberships"("user_id", "tenant_type", "tenant_id");
CREATE INDEX IF NOT EXISTS "tenant_memberships_tenant_type_tenant_id_status_idx"
  ON "public"."tenant_memberships"("tenant_type", "tenant_id", "status");
CREATE INDEX IF NOT EXISTS "tenant_memberships_user_id_status_idx"
  ON "public"."tenant_memberships"("user_id", "status");

-- 5. Immutable Tenant Audit Logs
CREATE TABLE IF NOT EXISTS "public"."tenant_audit_logs" (
  "id" TEXT NOT NULL,
  "tenant_type" "TenantType" NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "actor_user_id" TEXT,
  "actor_role" TEXT,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT,
  "before_json" JSONB,
  "after_json" JSONB,
  "reason" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "tenant_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tenant_audit_logs_tenant_type_tenant_id_created_at_idx"
  ON "public"."tenant_audit_logs"("tenant_type", "tenant_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "tenant_audit_logs_entity_type_entity_id_created_at_idx"
  ON "public"."tenant_audit_logs"("entity_type", "entity_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "tenant_audit_logs_actor_user_id_created_at_idx"
  ON "public"."tenant_audit_logs"("actor_user_id", "created_at" DESC);

-- 6. Organization Wallets & Immutable Transactions Ledger
CREATE TABLE IF NOT EXISTS "public"."organization_wallets" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "balance_minor" BIGINT NOT NULL DEFAULT 0,
  "reserved_minor" BIGINT NOT NULL DEFAULT 0,
  "total_credited_minor" BIGINT NOT NULL DEFAULT 0,
  "total_debited_minor" BIGINT NOT NULL DEFAULT 0,
  "status" "WalletStatus" NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "organization_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_wallets_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "org_wallets_non_negative_check" CHECK (
    "balance_minor" >= 0
    AND "reserved_minor" >= 0
    AND "reserved_minor" <= "balance_minor"
    AND "total_credited_minor" >= 0
    AND "total_debited_minor" >= 0
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_wallets_organization_id_key"
  ON "public"."organization_wallets"("organization_id");

CREATE TABLE IF NOT EXISTS "public"."organization_wallet_transactions" (
  "id" TEXT NOT NULL,
  "wallet_id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "type" "OrgWalletTxType" NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "balance_after_minor" BIGINT NOT NULL,
  "reserved_after_minor" BIGINT NOT NULL,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "actor_user_id" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "organization_wallet_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_wallet_transactions_wallet_id_fkey"
    FOREIGN KEY ("wallet_id") REFERENCES "public"."organization_wallets"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_wallet_transactions_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "org_wallet_tx_positive_amount_check" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_wallet_transactions_idempotency_key_key"
  ON "public"."organization_wallet_transactions"("idempotency_key");
CREATE INDEX IF NOT EXISTS "organization_wallet_transactions_organization_id_created_at_idx"
  ON "public"."organization_wallet_transactions"("organization_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "organization_wallet_transactions_reference_type_reference_i_idx"
  ON "public"."organization_wallet_transactions"("reference_type", "reference_id");

-- 7. Corporate Purchase Orders
CREATE TABLE IF NOT EXISTS "public"."purchase_orders" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "po_number" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "amount_minor" BIGINT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "billing_reference" TEXT,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'draft',
  "requested_by_user_id" TEXT,
  "approved_by_user_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "rejected_by_user_id" TEXT,
  "rejected_at" TIMESTAMP(3),
  "rejection_reason" TEXT,
  "funded_by_user_id" TEXT,
  "funded_at" TIMESTAMP(3),
  "wallet_transaction_id" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "purchase_orders_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "purchase_orders_positive_amount_check" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "purchase_orders_organization_id_po_number_key"
  ON "public"."purchase_orders"("organization_id", "po_number");
CREATE UNIQUE INDEX IF NOT EXISTS "purchase_orders_wallet_transaction_id_key"
  ON "public"."purchase_orders"("wallet_transaction_id");
CREATE INDEX IF NOT EXISTS "purchase_orders_organization_id_status_created_at_idx"
  ON "public"."purchase_orders"("organization_id", "status", "created_at" DESC);

-- 8. Immutability Triggers (Financial Ledger & Audit Logs)
CREATE OR REPLACE FUNCTION public.prevent_org_wallet_tx_tamper()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Organization wallet ledger entries are immutable and cannot be deleted.';
  END IF;
  IF NEW.wallet_id <> OLD.wallet_id
     OR NEW.organization_id <> OLD.organization_id
     OR NEW.currency_code <> OLD.currency_code
     OR NEW.type <> OLD.type
     OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.balance_after_minor <> OLD.balance_after_minor
     OR NEW.reserved_after_minor <> OLD.reserved_after_minor
     OR NEW.idempotency_key <> OLD.idempotency_key THEN
    RAISE EXCEPTION 'Cannot mutate immutable financial columns on organization_wallet_transactions.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_org_wallet_tx ON public.organization_wallet_transactions;
CREATE TRIGGER trg_immutable_org_wallet_tx
BEFORE UPDATE OR DELETE ON public.organization_wallet_transactions
FOR EACH ROW EXECUTE FUNCTION public.prevent_org_wallet_tx_tamper();

CREATE OR REPLACE FUNCTION public.prevent_tenant_audit_log_tamper()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Tenant audit log entries are append-only and cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_tenant_audit_logs ON public.tenant_audit_logs;
CREATE TRIGGER trg_immutable_tenant_audit_logs
BEFORE UPDATE OR DELETE ON public.tenant_audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_tenant_audit_log_tamper();
