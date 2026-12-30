-- B2B Milestone 3 — Phase 3A: Service Contracts bridging Client Organizations <-> Fleet Providers

CREATE TABLE "public"."service_contracts" (
    "id" TEXT NOT NULL,
    "contract_number" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "provider_id" TEXT,
    "region_code" "public"."RegionCode" NOT NULL DEFAULT 'EGY',
    "city_code" TEXT NOT NULL DEFAULT 'cairo',
    "currency_code" "public"."CurrencyCode" NOT NULL DEFAULT 'EGP',
    "status" "public"."ProviderContractStatus" NOT NULL DEFAULT 'active',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "client_base_fare_minor" BIGINT NOT NULL DEFAULT 0,
    "client_per_km_minor" BIGINT NOT NULL DEFAULT 0,
    "client_min_charge_minor" BIGINT NOT NULL DEFAULT 0,
    "shared_discount_bps" INTEGER NOT NULL DEFAULT 2000,
    "provider_base_fare_minor" BIGINT NOT NULL DEFAULT 0,
    "provider_per_km_minor" BIGINT NOT NULL DEFAULT 0,
    "platform_margin_bps" INTEGER NOT NULL DEFAULT 1500,
    "vehicle_rates_json" JSONB,
    "sla_on_time_target_pct" DOUBLE PRECISION NOT NULL DEFAULT 95.0,
    "notes" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_contracts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_contracts_non_negative_rates_check" CHECK (
        "client_base_fare_minor" >= 0
        AND "client_per_km_minor" >= 0
        AND "client_min_charge_minor" >= 0
        AND "provider_base_fare_minor" >= 0
        AND "provider_per_km_minor" >= 0
    ),
    CONSTRAINT "service_contracts_bps_bounds_check" CHECK (
        "shared_discount_bps" >= 0 AND "shared_discount_bps" <= 10000
        AND "platform_margin_bps" >= 0 AND "platform_margin_bps" <= 10000
    ),
    CONSTRAINT "service_contracts_date_order_check" CHECK (
        "end_date" >= "start_date"
    )
);

CREATE UNIQUE INDEX "service_contracts_contract_number_key"
    ON "public"."service_contracts"("contract_number");

CREATE INDEX "service_contracts_organization_id_status_priority_idx"
    ON "public"."service_contracts"("organization_id", "status", "priority");

CREATE INDEX "service_contracts_provider_id_status_idx"
    ON "public"."service_contracts"("provider_id", "status");

CREATE INDEX "service_contracts_region_code_city_code_status_idx"
    ON "public"."service_contracts"("region_code", "city_code", "status");

ALTER TABLE "public"."service_contracts"
    ADD CONSTRAINT "service_contracts_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."service_contracts"
    ADD CONSTRAINT "service_contracts_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "public"."fleet_providers"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
