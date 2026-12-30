-- =============================================================================
-- Companion SQL invariants for Commuter PostgreSQL + PostGIS (Supabase & Docker)
-- Enforces: native public sequences, PostGIS triggers & GIST indexes, partial
-- unique indexes, financial ledger CHECKs, and immutable wallet ledger rules.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;

DO $$
DECLARE
  ext_ver text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    SELECT COALESCE(
      (SELECT default_version FROM pg_available_extensions WHERE name = 'postgis' AND default_version IS NOT NULL AND default_version <> ''),
      (SELECT version FROM pg_available_extension_versions WHERE name = 'postgis' AND version ~ '^[0-9]' ORDER BY version DESC LIMIT 1)
    ) INTO ext_ver;
    EXECUTE format('CREATE EXTENSION postgis WITH SCHEMA extensions VERSION %L', ext_ver);
  END IF;
END
$$;

-- 1. Public monotonic sequences (replaces Mongo `counters` single-doc contention)
CREATE SEQUENCE IF NOT EXISTS public.user_number_seq START WITH 1001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.trip_number_seq START WITH 10001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.ride_number_seq START WITH 1001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.station_suggestion_number_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE public.users ALTER COLUMN user_number SET DEFAULT nextval('public.user_number_seq');
ALTER TABLE public.trips ALTER COLUMN trip_number SET DEFAULT nextval('public.trip_number_seq');
ALTER TABLE public.rides ALTER COLUMN ride_number SET DEFAULT nextval('public.ride_number_seq');
ALTER TABLE public.station_suggestions ALTER COLUMN request_number SET DEFAULT nextval('public.station_suggestion_number_seq');

-- 2. Automatic PostGIS geography(Point, 4326) sync triggers + GIST indexes
CREATE OR REPLACE FUNCTION public.sync_station_geom() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.geom := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.lng, NEW.lat), 4326)::extensions.geography;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_station_geom ON public.stations;
CREATE TRIGGER trg_sync_station_geom
BEFORE INSERT OR UPDATE OF lat, lng ON public.stations
FOR EACH ROW EXECUTE FUNCTION public.sync_station_geom();

CREATE OR REPLACE FUNCTION public.sync_trip_geoms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.pickup_geom := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.pickup_lng, NEW.pickup_lat), 4326)::extensions.geography;
  NEW.dropoff_geom := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.dropoff_lng, NEW.dropoff_lat), 4326)::extensions.geography;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_trip_geoms ON public.trips;
CREATE TRIGGER trg_sync_trip_geoms
BEFORE INSERT OR UPDATE OF pickup_lat, pickup_lng, dropoff_lat, dropoff_lng ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.sync_trip_geoms();

CREATE OR REPLACE FUNCTION public.sync_availability_geoms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.origin_geom := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.origin_lng, NEW.origin_lat), 4326)::extensions.geography;
  IF NEW.destination_lat IS NOT NULL AND NEW.destination_lng IS NOT NULL THEN
    NEW.destination_geom := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.destination_lng, NEW.destination_lat), 4326)::extensions.geography;
  ELSE
    NEW.destination_geom := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_availability_geoms ON public.availabilities;
CREATE TRIGGER trg_sync_availability_geoms
BEFORE INSERT OR UPDATE OF origin_lat, origin_lng, destination_lat, destination_lng ON public.availabilities
FOR EACH ROW EXECUTE FUNCTION public.sync_availability_geoms();

CREATE INDEX IF NOT EXISTS stations_geom_gist_idx ON public.stations USING GIST (geom);
CREATE INDEX IF NOT EXISTS trips_pickup_geom_gist_idx ON public.trips USING GIST (pickup_geom);
CREATE INDEX IF NOT EXISTS trips_dropoff_geom_gist_idx ON public.trips USING GIST (dropoff_geom);
CREATE INDEX IF NOT EXISTS availabilities_origin_geom_gist_idx ON public.availabilities USING GIST (origin_geom);
CREATE INDEX IF NOT EXISTS availabilities_dest_geom_gist_idx ON public.availabilities USING GIST (destination_geom);

-- 3. Partial Unique Indexes (race-condition & domain invariants from Mongoose)
CREATE UNIQUE INDEX IF NOT EXISTS users_email_role_unique_idx
  ON public.users (LOWER(email), role)
  WHERE email IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payments_one_inflight_per_booking_idx
  ON public.payments (booking_id)
  WHERE overall_status IN ('created', 'wallet_reserved', 'kashier_pending');

CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_unique_trip_earning_idx
  ON public.wallet_transactions (user_id, type, trip_id)
  WHERE type = 'earning' AND trip_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_unique_kashier_trip_idx
  ON public.wallet_transactions (payment_id, trip_id, type)
  WHERE type = 'kashier_payment' AND trip_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_unique_refund_op_idx
  ON public.wallet_transactions (refund_operation_id, type)
  WHERE refund_operation_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_unique_kashier_refund_idx
  ON public.wallet_transactions (kashier_refund_id)
  WHERE kashier_refund_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ride_incidents_one_open_per_ride_idx
  ON public.ride_incidents (ride_id)
  WHERE status = 'open';

CREATE UNIQUE INDEX IF NOT EXISTS chat_reports_one_open_per_trip_reporter_idx
  ON public.chat_reports (trip_id, reporter_id)
  WHERE status = 'open';

CREATE UNIQUE INDEX IF NOT EXISTS operating_cities_one_capital_per_region_idx
  ON public.operating_cities (region_code)
  WHERE is_capital = true;

-- 4. Financial & Promo CHECK Constraints
ALTER TABLE public.wallets DROP CONSTRAINT IF EXISTS wallets_non_negative_check;
ALTER TABLE public.wallets ADD CONSTRAINT wallets_non_negative_check CHECK (
  balance_minor >= 0
  AND owed_minor >= 0
  AND pending_withdrawal_minor >= 0
  AND reserved_minor >= 0
  AND reserved_minor <= balance_minor
  AND total_credited_minor >= 0
  AND total_debited_minor >= 0
);

ALTER TABLE public.wallet_transactions DROP CONSTRAINT IF EXISTS wallet_tx_positive_amount_check;
ALTER TABLE public.wallet_transactions ADD CONSTRAINT wallet_tx_positive_amount_check CHECK (amount_minor > 0);

ALTER TABLE public.promo_codes DROP CONSTRAINT IF EXISTS promo_codes_limits_check;
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_limits_check CHECK (
  (max_uses IS NOT NULL OR expires_at IS NOT NULL)
  AND (
    (discount_type = 'percentage' AND discount_value >= 0 AND discount_value <= 100)
    OR (discount_type = 'fixed' AND discount_value > 0)
  )
);

-- 5. Immutable Wallet Ledger Trigger (prevents DELETE or mutating core financial columns)
CREATE OR REPLACE FUNCTION public.prevent_wallet_tx_tamper() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Wallet ledger entries are immutable and cannot be deleted.';
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.type <> OLD.type OR NEW.amount_minor <> OLD.amount_minor THEN
    RAISE EXCEPTION 'Cannot mutate user_id, type, or amount_minor on an existing wallet ledger entry.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_wallet_tx ON public.wallet_transactions;
CREATE TRIGGER trg_immutable_wallet_tx
BEFORE UPDATE OR DELETE ON public.wallet_transactions
FOR EACH ROW EXECUTE FUNCTION public.prevent_wallet_tx_tamper();
