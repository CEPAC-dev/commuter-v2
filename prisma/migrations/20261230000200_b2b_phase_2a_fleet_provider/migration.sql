-- =============================================================================
-- B2B Milestone 2 — Phase 2A Fleet / Vehicle Provider Foundation Migration
-- Fleet vehicles, provider drivers, shifts, contracts, provider wallets &
-- immutable earnings/settlement ledger, payout requests, and Trip/Ride links.
-- =============================================================================

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE "FleetVehicleStatus" AS ENUM ('available', 'on_trip', 'maintenance', 'inactive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderDriverStatus" AS ENUM ('online', 'on_trip', 'offline', 'suspended');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderShiftStatus" AS ENUM ('planned', 'live', 'completed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderContractStatus" AS ENUM ('draft', 'active', 'renewal', 'expired', 'terminated');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderWalletTxType" AS ENUM (
    'trip_earning_credit',
    'commission_deduction',
    'sla_bonus_credit',
    'sla_penalty_debit',
    'payout_reserve',
    'payout_release',
    'payout_settled',
    'admin_adjustment_credit',
    'admin_adjustment_debit'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProviderPayoutStatus" AS ENUM ('pending', 'approved', 'paid', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Provider Shifts
CREATE TABLE IF NOT EXISTS "public"."provider_shifts" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_ar" TEXT NOT NULL DEFAULT '',
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "coverage_zone" TEXT NOT NULL DEFAULT '',
  "target_drivers" INTEGER NOT NULL DEFAULT 1,
  "status" "ProviderShiftStatus" NOT NULL DEFAULT 'planned',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "provider_shifts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_shifts_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_shifts_provider_id_name_key"
  ON "public"."provider_shifts"("provider_id", "name");
CREATE INDEX IF NOT EXISTS "provider_shifts_provider_id_status_idx"
  ON "public"."provider_shifts"("provider_id", "status");

-- 3. Provider Drivers
CREATE TABLE IF NOT EXISTS "public"."provider_drivers" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "user_id" TEXT,
  "driver_code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_ar" TEXT NOT NULL DEFAULT '',
  "phone" TEXT NOT NULL,
  "email" TEXT,
  "license_number" TEXT NOT NULL,
  "license_expiry" TIMESTAMP(3),
  "national_id_expiry" TIMESTAMP(3),
  "status" "ProviderDriverStatus" NOT NULL DEFAULT 'offline',
  "shift_id" TEXT,
  "rating" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
  "completed_trips" INTEGER NOT NULL DEFAULT 0,
  "compliant" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "provider_drivers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_drivers_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "provider_drivers_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "provider_drivers_shift_id_fkey"
    FOREIGN KEY ("shift_id") REFERENCES "public"."provider_shifts"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_drivers_user_id_key"
  ON "public"."provider_drivers"("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "provider_drivers_provider_id_driver_code_key"
  ON "public"."provider_drivers"("provider_id", "driver_code");
CREATE UNIQUE INDEX IF NOT EXISTS "provider_drivers_provider_id_phone_key"
  ON "public"."provider_drivers"("provider_id", "phone");
CREATE INDEX IF NOT EXISTS "provider_drivers_provider_id_status_idx"
  ON "public"."provider_drivers"("provider_id", "status");

-- 4. Fleet Vehicles
CREATE TABLE IF NOT EXISTS "public"."fleet_vehicles" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "vehicle_code" TEXT NOT NULL,
  "plate" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'Sedan',
  "vehicle_type_key" TEXT NOT NULL DEFAULT 'private_car',
  "manufacturer" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '',
  "year" INTEGER NOT NULL,
  "capacity" INTEGER NOT NULL DEFAULT 4,
  "fuel" TEXT NOT NULL DEFAULT 'Petrol',
  "transmission" TEXT NOT NULL DEFAULT 'Automatic',
  "status" "FleetVehicleStatus" NOT NULL DEFAULT 'available',
  "assigned_driver_id" TEXT,
  "registration_expiry" TIMESTAMP(3),
  "insurance_expiry" TIMESTAMP(3),
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "fleet_vehicles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fleet_vehicles_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fleet_vehicles_assigned_driver_id_fkey"
    FOREIGN KEY ("assigned_driver_id") REFERENCES "public"."provider_drivers"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "fleet_vehicles_capacity_check" CHECK ("capacity" >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "fleet_vehicles_provider_id_plate_key"
  ON "public"."fleet_vehicles"("provider_id", "plate");
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_vehicles_provider_id_vehicle_code_key"
  ON "public"."fleet_vehicles"("provider_id", "vehicle_code");
CREATE INDEX IF NOT EXISTS "fleet_vehicles_provider_id_status_idx"
  ON "public"."fleet_vehicles"("provider_id", "status");

-- 5. Provider Contracts
CREATE TABLE IF NOT EXISTS "public"."provider_contracts" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "contract_number" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "status" "ProviderContractStatus" NOT NULL DEFAULT 'active',
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "contract_value_minor" BIGINT NOT NULL DEFAULT 0,
  "commission_bps" INTEGER NOT NULL DEFAULT 1500,
  "per_km_rate_minor" BIGINT NOT NULL DEFAULT 0,
  "base_fare_minor" BIGINT NOT NULL DEFAULT 0,
  "sla_on_time_target_pct" DOUBLE PRECISION NOT NULL DEFAULT 95.0,
  "terms" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "provider_contracts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_contracts_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "provider_contracts_commission_bps_check"
    CHECK ("commission_bps" >= 0 AND "commission_bps" <= 10000)
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_contracts_provider_id_contract_number_key"
  ON "public"."provider_contracts"("provider_id", "contract_number");
CREATE INDEX IF NOT EXISTS "provider_contracts_provider_id_status_idx"
  ON "public"."provider_contracts"("provider_id", "status");

-- 6. Provider Wallets & Immutable Transactions Ledger
CREATE TABLE IF NOT EXISTS "public"."provider_wallets" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "balance_minor" BIGINT NOT NULL DEFAULT 0,
  "pending_payout_minor" BIGINT NOT NULL DEFAULT 0,
  "total_earned_minor" BIGINT NOT NULL DEFAULT 0,
  "total_settled_minor" BIGINT NOT NULL DEFAULT 0,
  "total_penalties_minor" BIGINT NOT NULL DEFAULT 0,
  "status" "WalletStatus" NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "provider_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_wallets_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "provider_wallets_non_negative_check" CHECK (
    "balance_minor" >= 0
    AND "pending_payout_minor" >= 0
    AND "pending_payout_minor" <= "balance_minor"
    AND "total_earned_minor" >= 0
    AND "total_settled_minor" >= 0
    AND "total_penalties_minor" >= 0
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_wallets_provider_id_key"
  ON "public"."provider_wallets"("provider_id");

CREATE TABLE IF NOT EXISTS "public"."provider_wallet_transactions" (
  "id" TEXT NOT NULL,
  "wallet_id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "type" "ProviderWalletTxType" NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "balance_after_minor" BIGINT NOT NULL,
  "pending_payout_after_minor" BIGINT NOT NULL,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "actor_user_id" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "provider_wallet_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_wallet_transactions_wallet_id_fkey"
    FOREIGN KEY ("wallet_id") REFERENCES "public"."provider_wallets"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "provider_wallet_transactions_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "provider_wallet_tx_positive_amount_check" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_wallet_transactions_idempotency_key_key"
  ON "public"."provider_wallet_transactions"("idempotency_key");
CREATE INDEX IF NOT EXISTS "provider_wallet_transactions_provider_id_created_at_idx"
  ON "public"."provider_wallet_transactions"("provider_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "provider_wallet_transactions_reference_type_reference_id_idx"
  ON "public"."provider_wallet_transactions"("reference_type", "reference_id");

-- 7. Provider Payout Requests
CREATE TABLE IF NOT EXISTS "public"."provider_payout_requests" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "payout_number" TEXT NOT NULL,
  "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
  "amount_minor" BIGINT NOT NULL,
  "status" "ProviderPayoutStatus" NOT NULL DEFAULT 'pending',
  "bank_reference" TEXT,
  "note" TEXT NOT NULL DEFAULT '',
  "requested_by_user_id" TEXT,
  "reviewed_by_user_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "settled_at" TIMESTAMP(3),
  "rejection_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "provider_payout_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_payout_requests_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "provider_payout_requests_positive_amount_check" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_payout_requests_provider_id_payout_number_key"
  ON "public"."provider_payout_requests"("provider_id", "payout_number");
CREATE INDEX IF NOT EXISTS "provider_payout_requests_provider_id_status_created_at_idx"
  ON "public"."provider_payout_requests"("provider_id", "status", "created_at" DESC);

-- 8. Optional Trip & Ride Links to FleetProvider & FleetVehicle
ALTER TABLE "public"."trips"
  ADD COLUMN IF NOT EXISTS "fleet_provider_id" TEXT,
  ADD COLUMN IF NOT EXISTS "fleet_vehicle_id" TEXT;

DO $$ BEGIN
  ALTER TABLE "public"."trips"
    ADD CONSTRAINT "trips_fleet_provider_id_fkey"
      FOREIGN KEY ("fleet_provider_id") REFERENCES "public"."fleet_providers"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "public"."trips"
    ADD CONSTRAINT "trips_fleet_vehicle_id_fkey"
      FOREIGN KEY ("fleet_vehicle_id") REFERENCES "public"."fleet_vehicles"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "trips_fleet_provider_id_date_idx"
  ON "public"."trips"("fleet_provider_id", "date" DESC);

ALTER TABLE "public"."rides"
  ADD COLUMN IF NOT EXISTS "fleet_provider_id" TEXT,
  ADD COLUMN IF NOT EXISTS "fleet_vehicle_id" TEXT;

DO $$ BEGIN
  ALTER TABLE "public"."rides"
    ADD CONSTRAINT "rides_fleet_provider_id_fkey"
      FOREIGN KEY ("fleet_provider_id") REFERENCES "public"."fleet_providers"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "public"."rides"
    ADD CONSTRAINT "rides_fleet_vehicle_id_fkey"
      FOREIGN KEY ("fleet_vehicle_id") REFERENCES "public"."fleet_vehicles"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "rides_fleet_provider_id_date_idx"
  ON "public"."rides"("fleet_provider_id", "date" DESC);

-- 9. Immutability Trigger on `provider_wallet_transactions`
CREATE OR REPLACE FUNCTION public.prevent_provider_wallet_tx_tamper()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Provider wallet ledger entries are immutable and cannot be deleted.';
  END IF;
  IF NEW.wallet_id <> OLD.wallet_id
     OR NEW.provider_id <> OLD.provider_id
     OR NEW.currency_code <> OLD.currency_code
     OR NEW.type <> OLD.type
     OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.balance_after_minor <> OLD.balance_after_minor
     OR NEW.pending_payout_after_minor <> OLD.pending_payout_after_minor
     OR NEW.idempotency_key <> OLD.idempotency_key THEN
    RAISE EXCEPTION 'Cannot mutate immutable financial columns on provider_wallet_transactions.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_provider_wallet_tx ON public.provider_wallet_transactions;
CREATE TRIGGER trg_immutable_provider_wallet_tx
BEFORE UPDATE OR DELETE ON public.provider_wallet_transactions
FOR EACH ROW EXECUTE FUNCTION public.prevent_provider_wallet_tx_tamper();
