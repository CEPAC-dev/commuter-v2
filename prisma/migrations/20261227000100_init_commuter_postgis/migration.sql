-- Baseline PostgreSQL + PostGIS migration for Commuter (B2C + B2B)
CREATE SCHEMA IF NOT EXISTS extensions;
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";

-- CreateExtension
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
SET search_path TO public, extensions;

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('passenger', 'driver', 'admin');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('male', 'female');

-- CreateEnum
CREATE TYPE "RegionCode" AS ENUM ('EGY', 'KSA', 'UAE');

-- CreateEnum
CREATE TYPE "CurrencyCode" AS ENUM ('EGP', 'SAR', 'AED');

-- CreateEnum
CREATE TYPE "ReferralClaimType" AS ENUM ('user', 'admin_campaign');

-- CreateEnum
CREATE TYPE "DriverVerificationStatus" AS ENUM ('incomplete', 'pending', 'verified');

-- CreateEnum
CREATE TYPE "PayoutMethod" AS ENUM ('mobile_wallet', 'bank');

-- CreateEnum
CREATE TYPE "RideType" AS ENUM ('private', 'shared');

-- CreateEnum
CREATE TYPE "BillingSource" AS ENUM ('B2C', 'B2B_ALLOWANCE');

-- CreateEnum
CREATE TYPE "WalletStatus" AS ENUM ('active', 'frozen');

-- CreateEnum
CREATE TYPE "WalletTxType" AS ENUM ('topup', 'payment', 'refund', 'earning', 'referral_bonus', 'withdrawal', 'payment_reserved', 'payment_released', 'payment_captured', 'payment_refund_partial', 'compensation', 'kashier_payment', 'cancellation_penalty', 'debt_repayment');

-- CreateEnum
CREATE TYPE "WalletTxStatus" AS ENUM ('pending', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "PaymentOverallStatus" AS ENUM ('created', 'wallet_reserved', 'kashier_pending', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded');

-- CreateEnum
CREATE TYPE "PaymentWalletLegStatus" AS ENUM ('none', 'reserved', 'captured', 'released', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentGatewayLegStatus" AS ENUM ('none', 'pending', 'success', 'failed', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('percentage', 'fixed');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "user_number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'passenger',
    "phone" TEXT NOT NULL,
    "phone_verified_at" TIMESTAMP(3),
    "gender" "Gender",
    "password_hash" TEXT NOT NULL,
    "reset_password" BOOLEAN NOT NULL DEFAULT false,
    "security_question_id" TEXT,
    "security_answer_hash" TEXT,
    "email" TEXT,
    "profile_pic" TEXT,
    "region" "RegionCode",
    "default_region_code" "RegionCode",
    "default_city_code" TEXT,
    "allowed_region_codes" "RegionCode"[] DEFAULT ARRAY[]::"RegionCode"[],
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "referral_code" TEXT,
    "referred_by_id" TEXT,
    "referral_claimed_at" TIMESTAMP(3),
    "referral_claim_type" "ReferralClaimType",
    "referral_unlimited" BOOLEAN NOT NULL DEFAULT false,
    "referral_lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_saved_addresses" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_saved_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "gender" "Gender" NOT NULL,
    "car_type" TEXT,
    "car_brand" TEXT,
    "car_model" TEXT,
    "model_year" INTEGER,
    "vehicle_color" TEXT,
    "plate_char1" TEXT,
    "plate_char2" TEXT,
    "plate_char3" TEXT,
    "plate_digits" TEXT,
    "license_expiry" TEXT,
    "car_capacity" INTEGER,
    "verification_status" "DriverVerificationStatus" NOT NULL DEFAULT 'incomplete',
    "doc_national_id_front" TEXT,
    "doc_national_id_back" TEXT,
    "doc_driving_license" TEXT,
    "doc_car_license_front" TEXT,
    "doc_car_license_back" TEXT,
    "doc_criminal_record" TEXT,
    "doc_profile_pic" TEXT,
    "doc_car_image" TEXT,
    "payout_method" "PayoutMethod",
    "payout_mobile" TEXT,
    "payout_bank_name" TEXT,
    "payout_account_number" TEXT,
    "payout_account_holder" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_otps" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "user_id" TEXT,
    "phone" TEXT NOT NULL,
    "role" "UserRole",
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_otps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_rate_limits" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "security_rate_limits_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL DEFAULT '',
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL,
    "currency_code" "CurrencyCode" NOT NULL DEFAULT 'SAR',
    "sso_provider" TEXT,
    "sso_domain" TEXT,
    "sso_config" JSONB,
    "policy_config" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_departments" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organization_departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_roles" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL DEFAULT '',
    "default_package_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organization_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "b2b_packages" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL DEFAULT '',
    "monthly_budget_minor" BIGINT NOT NULL DEFAULT 0,
    "monthly_km_limit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "daily_trip_limit" INTEGER,
    "allowed_vehicle_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allow_scheduled" BOOLEAN NOT NULL DEFAULT true,
    "allow_airport" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "b2b_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_profiles" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT,
    "employee_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "phone" TEXT NOT NULL,
    "department_id" TEXT,
    "role_id" TEXT,
    "override_package_id" TEXT,
    "eligible" BOOLEAN NOT NULL DEFAULT true,
    "eligibility_start_date" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_allowance_periods" (
    "id" TEXT NOT NULL,
    "employee_profile_id" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "budget_limit_minor" BIGINT NOT NULL,
    "budget_reserved_minor" BIGINT NOT NULL DEFAULT 0,
    "budget_spent_minor" BIGINT NOT NULL DEFAULT 0,
    "km_limit" DOUBLE PRECISION NOT NULL,
    "km_reserved" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "km_spent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_allowance_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_schedule_audits" (
    "id" TEXT NOT NULL,
    "employee_profile_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "trip_id" TEXT,
    "action" TEXT NOT NULL,
    "before_state" JSONB,
    "after_state" JSONB,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_schedule_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "employee_profile_id" TEXT,
    "billing_source" "BillingSource" NOT NULL DEFAULT 'B2C',
    "region_code" "RegionCode",
    "city_code" TEXT,
    "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
    "dates" TEXT[],
    "amount_minor" BIGINT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "payment_status" TEXT NOT NULL DEFAULT 'pending',
    "kashier_session_id" TEXT,
    "kashier_order_id" TEXT,
    "kashier_transaction_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paid_at" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending_payment',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trips" (
    "id" TEXT NOT NULL,
    "trip_number" INTEGER NOT NULL,
    "request_id" TEXT,
    "batch_id" TEXT,
    "organization_id" TEXT,
    "employee_profile_id" TEXT,
    "billing_source" "BillingSource" NOT NULL DEFAULT 'B2C',
    "region_code" "RegionCode",
    "city_code" TEXT,
    "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
    "user_id" TEXT NOT NULL,
    "driver_id" TEXT,
    "assigned_driver" JSONB,
    "date" TEXT NOT NULL,
    "cycle_index" INTEGER NOT NULL,
    "pickup_address" TEXT NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "pickup_geom" extensions.geography(Point, 4326),
    "dropoff_address" TEXT NOT NULL,
    "dropoff_lat" DOUBLE PRECISION NOT NULL,
    "dropoff_lng" DOUBLE PRECISION NOT NULL,
    "dropoff_geom" extensions.geography(Point, 4326),
    "vehicle_type" TEXT NOT NULL,
    "retry_allowed" BOOLEAN NOT NULL DEFAULT false,
    "ride_type" "RideType" NOT NULL,
    "arrival_time" TEXT NOT NULL,
    "pickup_time" TEXT NOT NULL,
    "distance_km" DOUBLE PRECISION NOT NULL,
    "duration_minutes" DOUBLE PRECISION NOT NULL,
    "route_coordinates" JSONB,
    "price_minor" BIGINT NOT NULL,
    "base_price_minor" BIGINT,
    "applied_promo_code_id" TEXT,
    "promo_discount_type" "DiscountType",
    "promo_discount_value" DOUBLE PRECISION,
    "promo_discount_minor" BIGINT,
    "note" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "private_ride_offer" JSONB,
    "kashier_session_id" TEXT,
    "kashier_order_id" TEXT,
    "kashier_transaction_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paid_at" TIMESTAMP(3),
    "settlement_payment_id" TEXT,
    "extra_passengers" INTEGER NOT NULL DEFAULT 0,
    "prefered_gender" "Gender",
    "number_of_passengers" INTEGER NOT NULL DEFAULT 1,
    "pickup_station" JSONB,
    "dropoff_station" JSONB,
    "seat_numbers" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "pickup_station_options" JSONB,
    "dropoff_station_options" JSONB,
    "walking_min_to_station" DOUBLE PRECISION,
    "walking_min_from_station" DOUBLE PRECISION,
    "payment_status" TEXT NOT NULL DEFAULT 'pending',
    "status" TEXT NOT NULL DEFAULT 'pending_payment',
    "cancelled_by" TEXT,
    "cancel_reason" TEXT,
    "ride_id" TEXT,
    "pin_version" INTEGER NOT NULL DEFAULT 0,
    "pin_failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "pin_locked_until" TIMESTAMP(3),
    "pickup_eta_notified_ride_id" TEXT,
    "pickup_eta_notified_at" TIMESTAMP(3),
    "no_show_at" TIMESTAMP(3),
    "no_show_review_requested_at" TIMESTAMP(3),
    "summary" JSONB,
    "details" JSONB,
    "cancellation" JSONB,
    "admin_refund" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_passengers" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "same_as_main" BOOLEAN NOT NULL DEFAULT true,
    "pickup" JSONB,
    "dropoff" JSONB,

    CONSTRAINT "trip_passengers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_stops" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "point_address" TEXT NOT NULL,
    "point_lat" DOUBLE PRECISION NOT NULL,
    "point_lng" DOUBLE PRECISION NOT NULL,
    "alighting" INTEGER NOT NULL,
    "boarding" INTEGER NOT NULL,
    "waiting_minutes" DOUBLE PRECISION NOT NULL,
    "departure" TEXT,
    "arrival" TEXT,
    "boarding_point" JSONB,
    "alighting_point" JSONB,
    "seat_number" INTEGER,
    "passenger_number" INTEGER,
    "ride_type" TEXT,
    "trip_number" INTEGER,

    CONSTRAINT "trip_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availabilities" (
    "id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "region_code" "RegionCode",
    "city_code" TEXT,
    "day_of_week" TEXT NOT NULL,
    "origin_address" TEXT NOT NULL,
    "origin_lat" DOUBLE PRECISION NOT NULL,
    "origin_lng" DOUBLE PRECISION NOT NULL,
    "origin_geom" extensions.geography(Point, 4326),
    "destination_address" TEXT,
    "destination_lat" DOUBLE PRECISION,
    "destination_lng" DOUBLE PRECISION,
    "destination_geom" extensions.geography(Point, 4326),
    "start_nearest_station" JSONB,
    "destination_nearest_station" JSONB,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "availabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rides" (
    "id" TEXT NOT NULL,
    "ride_number" INTEGER NOT NULL,
    "region_code" "RegionCode",
    "city_code" TEXT,
    "availability_id" TEXT,
    "driver_id" TEXT,
    "assigned_driver" JSONB,
    "date" TEXT NOT NULL,
    "ride_type" "RideType" NOT NULL,
    "vehicle_type" TEXT NOT NULL,
    "route_coordinates" JSONB,
    "pickup_station" JSONB,
    "dropoff_station" JSONB,
    "driver_origin" JSONB,
    "driver_destination" JSONB,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "passengers_count" INTEGER,
    "passenger_number_sequence" INTEGER NOT NULL DEFAULT 0,
    "total_cost_minor" BIGINT NOT NULL DEFAULT 0,
    "additional_fees_minor" BIGINT NOT NULL DEFAULT 0,
    "km_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "hr_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cancellation" JSONB,
    "status" TEXT NOT NULL DEFAULT 'matched',
    "completed_at" TIMESTAMP(3),
    "needs_manual_assignment" BOOLEAN NOT NULL DEFAULT false,
    "has_open_incident" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_passengers" (
    "id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "trip_number" INTEGER,
    "user_id" TEXT NOT NULL,
    "passenger_number" INTEGER,
    "pickup_address" TEXT NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "dropoff_address" TEXT NOT NULL,
    "dropoff_lat" DOUBLE PRECISION NOT NULL,
    "dropoff_lng" DOUBLE PRECISION NOT NULL,
    "pickup_order" INTEGER NOT NULL,
    "dropoff_order" INTEGER NOT NULL,
    "number_of_passengers" INTEGER NOT NULL DEFAULT 1,
    "trip_cost_minor" BIGINT NOT NULL DEFAULT 0,
    "pickup_station" JSONB,
    "dropoff_station" JSONB,
    "seat_numbers" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "arrived_at" TIMESTAMP(3),
    "no_show_at" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'waiting',

    CONSTRAINT "ride_passengers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_stops" (
    "id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "point_address" TEXT NOT NULL,
    "point_lat" DOUBLE PRECISION NOT NULL,
    "point_lng" DOUBLE PRECISION NOT NULL,
    "arrival" TEXT,
    "departure" TEXT,
    "waiting_minutes" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "boarding_number" INTEGER NOT NULL DEFAULT 0,
    "alighting_number" INTEGER NOT NULL DEFAULT 0,
    "boarding" JSONB,
    "alighting" JSONB,

    CONSTRAINT "ride_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_logs" (
    "id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "trip_id" TEXT,
    "user_id" TEXT,
    "station_index" INTEGER,
    "station_name" TEXT,
    "previous_status" TEXT,
    "new_status" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ride_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_driver_offers" (
    "ride_id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ride_driver_offers_pkey" PRIMARY KEY ("ride_id","driver_id")
);

-- CreateTable
CREATE TABLE "driver_locations" (
    "id" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "speed" DOUBLE PRECISION,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "pickup_eta_checked_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "driver_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_location_samples" (
    "id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "speed" DOUBLE PRECISION,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ride_location_samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_shares" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "ride_id" TEXT,
    "user_id" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "consent_version" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "last_location" JSONB,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "last_viewed_at" TIMESTAMP(3),
    "delete_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trip_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "balance_minor" BIGINT NOT NULL DEFAULT 0,
    "owed_minor" BIGINT NOT NULL DEFAULT 0,
    "reserve_minor" BIGINT,
    "withdrawal_limit_minor" BIGINT,
    "pending_withdrawal_minor" BIGINT NOT NULL DEFAULT 0,
    "reserved_minor" BIGINT NOT NULL DEFAULT 0,
    "total_credited_minor" BIGINT NOT NULL DEFAULT 0,
    "total_debited_minor" BIGINT NOT NULL DEFAULT 0,
    "status" "WalletStatus" NOT NULL DEFAULT 'active',
    "last_transaction_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_transactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "WalletTxType" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "status" "WalletTxStatus" NOT NULL DEFAULT 'completed',
    "description" TEXT NOT NULL,
    "balance_after_minor" BIGINT,
    "booking_id" TEXT,
    "ride_id" TEXT,
    "payment_id" TEXT,
    "refund_operation_id" TEXT,
    "trip_id" TEXT,
    "referral_usage_id" TEXT,
    "admin_referral_usage_id" TEXT,
    "kashier_session_id" TEXT,
    "kashier_session_url" TEXT,
    "kashier_session_expires_at" TIMESTAMP(3),
    "kashier_order_id" TEXT,
    "kashier_transaction_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "kashier_refund_id" TEXT,
    "kashier_payout_id" TEXT,
    "payout_method" "PayoutMethod",
    "payout_destination" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "currency_code" "CurrencyCode" NOT NULL DEFAULT 'EGP',
    "total_minor" BIGINT NOT NULL,
    "wallet_amount_minor" BIGINT NOT NULL DEFAULT 0,
    "gateway_amount_minor" BIGINT NOT NULL DEFAULT 0,
    "wallet_status" "PaymentWalletLegStatus" NOT NULL DEFAULT 'none',
    "gateway_status" "PaymentGatewayLegStatus" NOT NULL DEFAULT 'none',
    "overall_status" "PaymentOverallStatus" NOT NULL DEFAULT 'created',
    "kashier_session_id" TEXT,
    "kashier_order_id" TEXT,
    "kashier_transaction_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "kashier_refund_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "wallet_reservation_tx_id" TEXT,
    "wallet_capture_tx_id" TEXT,
    "wallet_release_tx_id" TEXT,
    "wallet_refund_tx_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "idempotency_key" TEXT,
    "paid_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "refunded_minor" BIGINT NOT NULL DEFAULT 0,
    "compensated_minor" BIGINT NOT NULL DEFAULT 0,
    "last_refund_attempt_at" TIMESTAMP(3),
    "refund_lock_token" TEXT,
    "refund_lock_acquired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_timeline_events" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event" TEXT NOT NULL,
    "detail" TEXT,
    "actor" TEXT NOT NULL DEFAULT 'system',
    "meta" JSONB,

    CONSTRAINT "payment_timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withdrawal_requests" (
    "id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payout_method" "PayoutMethod" NOT NULL,
    "payout_destination" TEXT NOT NULL,
    "rejection_reason" TEXT,
    "resolved_by_id" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "withdrawal_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund_requests" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "passenger_id" TEXT NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "refund_minor" BIGINT NOT NULL,
    "retained_minor" BIGINT NOT NULL,
    "tier" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_at" TIMESTAMP(3),
    "reviewed_by_id" TEXT,
    "rejection_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_codes" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "discount_type" "DiscountType" NOT NULL DEFAULT 'percentage',
    "discount_value" DOUBLE PRECISION NOT NULL,
    "max_uses" INTEGER,
    "expires_at" TIMESTAMP(3),
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_code_usages" (
    "id" TEXT NOT NULL,
    "promo_code_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "discount_type" "DiscountType" NOT NULL DEFAULT 'percentage',
    "discount_value" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promo_code_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_settings" (
    "id" TEXT NOT NULL,
    "singleton_key" TEXT NOT NULL DEFAULT 'passenger',
    "referrer_bonus_minor" BIGINT NOT NULL DEFAULT 5000,
    "referee_bonus_minor" BIGINT NOT NULL DEFAULT 10000,
    "max_users_per_code" INTEGER NOT NULL DEFAULT 5,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_usages" (
    "id" TEXT NOT NULL,
    "referrer_id" TEXT NOT NULL,
    "referred_user_id" TEXT NOT NULL,
    "referrer_bonus_minor" BIGINT NOT NULL,
    "referee_bonus_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "credited_at" TIMESTAMP(3),
    "first_trip_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_audit_logs" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "target_user_id" TEXT NOT NULL,
    "actor_snapshot" JSONB NOT NULL,
    "target_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_referral_campaigns" (
    "id" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "token" TEXT NOT NULL,
    "reward_amount_minor" BIGINT NOT NULL,
    "max_uses" INTEGER,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_referral_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_referral_usages" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "recipient_user_id" TEXT NOT NULL,
    "reward_amount_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'credited',
    "credited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_referral_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_referral_audit_logs" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "recipient_user_id" TEXT,
    "actor_snapshot" JSONB NOT NULL,
    "recipient_snapshot" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_referral_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stations" (
    "id" TEXT NOT NULL,
    "object_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "direction" TEXT NOT NULL DEFAULT '',
    "zones" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "landmark" TEXT NOT NULL DEFAULT '',
    "station_type" TEXT NOT NULL DEFAULT '',
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "geom" extensions.geography(Point, 4326),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "region_code" "RegionCode",
    "city_code" TEXT NOT NULL,
    "dataset_version_id" TEXT,
    "source_object_id" INTEGER,
    "source_kind" TEXT NOT NULL DEFAULT 'dataset',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_datasets" (
    "id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UPLOADED',
    "file_original_name" TEXT NOT NULL,
    "file_content_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "file_checksum_sha256" TEXT NOT NULL,
    "file_storage_key" TEXT NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validated_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "published_by_id" TEXT,
    "station_count" INTEGER NOT NULL DEFAULT 0,
    "valid_count" INTEGER NOT NULL DEFAULT 0,
    "invalid_count" INTEGER NOT NULL DEFAULT 0,
    "new_count" INTEGER NOT NULL DEFAULT 0,
    "updated_count" INTEGER NOT NULL DEFAULT 0,
    "removed_count" INTEGER NOT NULL DEFAULT 0,
    "unchanged_count" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "normalized_stations" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_datasets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_overrides" (
    "id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL,
    "station_id" TEXT NOT NULL,
    "object_id" INTEGER NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "actor_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "source_removed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_region_states" (
    "id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL,
    "active_dataset_version_id" TEXT,
    "publishing_dataset_version_id" TEXT,
    "lock_acquired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_region_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_suggestions" (
    "id" TEXT NOT NULL,
    "request_number" INTEGER NOT NULL,
    "requester_id" TEXT NOT NULL,
    "requester_snapshot" JSONB NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT,
    "location_type" TEXT NOT NULL,
    "target_location" JSONB NOT NULL,
    "suggested_point" JSONB NOT NULL,
    "zone_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "rejection_reason" TEXT NOT NULL DEFAULT '',
    "station_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_audit_logs" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT,
    "dataset_version_id" TEXT,
    "station_id" TEXT,
    "actor_id" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "station_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "additional_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ride" "RideType" NOT NULL,
    "buffer" INTEGER NOT NULL,
    "window" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "occupancy" INTEGER NOT NULL DEFAULT 0,
    "min_occupancy" INTEGER NOT NULL,
    "minimum_charge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vehicle_type_num" INTEGER NOT NULL DEFAULT 0,
    "trip_type_num" INTEGER NOT NULL DEFAULT 0,
    "region_codes" "RegionCode"[] DEFAULT ARRAY[]::"RegionCode"[],
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_region_configs" (
    "id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL DEFAULT '',
    "currency_code" "CurrencyCode" NOT NULL,
    "pricing_configured" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "rate" DOUBLE PRECISION NOT NULL,
    "additional_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "buffer" INTEGER NOT NULL,
    "window" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "occupancy" INTEGER NOT NULL,
    "min_occupancy" INTEGER NOT NULL,
    "minimum_charge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vehicle_type_num" INTEGER NOT NULL DEFAULT 0,
    "trip_type_num" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "vehicle_region_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_catalog_states" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_catalog_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operating_cities" (
    "id" TEXT NOT NULL,
    "city_code" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "is_capital" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "timezone" TEXT NOT NULL,
    "map_center_lat" DOUBLE PRECISION NOT NULL,
    "map_center_lng" DOUBLE PRECISION NOT NULL,
    "map_zoom" INTEGER NOT NULL DEFAULT 11,
    "bounds_min_lat" DOUBLE PRECISION,
    "bounds_max_lat" DOUBLE PRECISION,
    "bounds_min_lng" DOUBLE PRECISION,
    "bounds_max_lng" DOUBLE PRECISION,
    "zone_features" JSONB NOT NULL DEFAULT '[]',
    "zone_source_name" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operating_cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "map_settings" (
    "id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "city_code" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "canvas_style" TEXT NOT NULL DEFAULT 'roadmap',
    "osm_theme" TEXT NOT NULL DEFAULT 'app',
    "show_stations" BOOLEAN NOT NULL DEFAULT true,
    "station_assignment_mode" TEXT NOT NULL DEFAULT 'shared-vehicles',
    "direct_point_zone_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "station_zone_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "show_zones" BOOLEAN NOT NULL DEFAULT false,
    "show_zone_labels" BOOLEAN NOT NULL DEFAULT false,
    "mask_outside_zones" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "map_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zone_datasets" (
    "id" TEXT NOT NULL,
    "region_code" "RegionCode" NOT NULL,
    "source_name" TEXT NOT NULL,
    "features" JSONB NOT NULL DEFAULT '[]',
    "feature_count" INTEGER NOT NULL,
    "updated_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zone_datasets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_settings" (
    "id" TEXT NOT NULL,
    "wallet_reserve_minor" BIGINT NOT NULL DEFAULT 20000,
    "default_withdrawal_limit_minor" BIGINT,
    "availability_lock_time" TEXT NOT NULL DEFAULT '17:00',
    "nomatch_cutoff_time" TEXT NOT NULL DEFAULT '23:00',
    "shared_ride_waiting_list_enabled" BOOLEAN NOT NULL DEFAULT true,
    "shared_ride_waiting_list_updated_by" TEXT,
    "shared_ride_waiting_list_updated_at" TIMESTAMP(3),
    "verification_method" TEXT NOT NULL DEFAULT 'sms_otp',
    "cancellation_tiers" JSONB NOT NULL DEFAULT '[]',
    "passenger_cancellation_tiers" JSONB NOT NULL DEFAULT '[]',
    "broadcast_origin_filter" JSONB NOT NULL DEFAULT '{"enabled":true,"radiusKm":7}',
    "broadcast_destination_filter" JSONB NOT NULL DEFAULT '{"enabled":true,"radiusKm":7}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ratings" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "driver_rating" INTEGER NOT NULL,
    "car_rating" INTEGER NOT NULL,
    "feedback" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_incidents" (
    "id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "ride_status_at_report" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "resolution" TEXT,
    "admin_note" TEXT,
    "resolved_by_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ride_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_incident_trips" (
    "incident_id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "needs_follow_up" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ride_incident_trips_pkey" PRIMARY KEY ("incident_id","trip_id")
);

-- CreateTable
CREATE TABLE "trip_reports" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "driver_id" TEXT,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "admin_note" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trip_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_messages" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "sender_role" TEXT NOT NULL DEFAULT 'user',
    "kind" TEXT NOT NULL DEFAULT 'text',
    "preset_key" TEXT,
    "text" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trip_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_read_states" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_read_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_read_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_reports" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "ride_id" TEXT NOT NULL,
    "reporter_id" TEXT NOT NULL,
    "reporter_role" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "admin_note" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_conversations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "contact_name" TEXT NOT NULL,
    "contact_email" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "last_message" TEXT NOT NULL,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "customer_last_read_at" TIMESTAMP(3),
    "admin_last_read_at" TIMESTAMP(3),
    "guest_access_token_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "sender_id" TEXT,
    "sender_role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "event_type" TEXT,
    "status" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "title_ar" TEXT NOT NULL DEFAULT '',
    "body_ar" TEXT NOT NULL DEFAULT '',
    "data" JSONB NOT NULL DEFAULT '{}',
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivery_status" TEXT NOT NULL DEFAULT 'pending',
    "delivered_at" TIMESTAMP(3),
    "seen_at" TIMESTAMP(3),
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "title_ar" TEXT NOT NULL DEFAULT '',
    "message_ar" TEXT NOT NULL DEFAULT '',
    "icon" TEXT NOT NULL DEFAULT 'bell',
    "style" TEXT NOT NULL DEFAULT 'info',
    "link_url" TEXT NOT NULL DEFAULT '',
    "link_label" TEXT NOT NULL DEFAULT '',
    "link_label_ar" TEXT NOT NULL DEFAULT '',
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "expiration_time" DOUBLE PRECISION,
    "key_p256dh" TEXT NOT NULL,
    "key_auth" TEXT NOT NULL,
    "user_agent" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_activity_notifications" (
    "id" TEXT NOT NULL,
    "admin_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_activity_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "trip_id" TEXT,
    "ride_id" TEXT,
    "user_id" TEXT NOT NULL,
    "driver_id" TEXT,
    "status" TEXT NOT NULL,
    "previous_status" TEXT,
    "action" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "station_index" INTEGER,
    "station_name" TEXT,
    "boarding_count" INTEGER,
    "alighting_count" INTEGER,
    "action_timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "actor_type" TEXT NOT NULL DEFAULT 'system',
    "actor_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_files" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "original_name" TEXT,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" TEXT NOT NULL,
    "bucket" TEXT NOT NULL DEFAULT 'uploads',
    "storage_path" TEXT NOT NULL,
    "uploaded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_user_number_key" ON "users"("user_number");

-- CreateIndex
CREATE UNIQUE INDEX "users_referral_code_key" ON "users"("referral_code");

-- CreateIndex
CREATE INDEX "users_region_idx" ON "users"("region");

-- CreateIndex
CREATE INDEX "users_default_region_code_default_city_code_idx" ON "users"("default_region_code", "default_city_code");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_role_key" ON "users"("phone", "role");

-- CreateIndex
CREATE INDEX "user_saved_addresses_user_id_sort_order_idx" ON "user_saved_addresses"("user_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");

-- CreateIndex
CREATE INDEX "drivers_verification_status_idx" ON "drivers"("verification_status");

-- CreateIndex
CREATE INDEX "sms_otps_purpose_user_id_phone_created_at_idx" ON "sms_otps"("purpose", "user_id", "phone", "created_at" DESC);

-- CreateIndex
CREATE INDEX "sms_otps_expires_at_idx" ON "sms_otps"("expires_at");

-- CreateIndex
CREATE INDEX "security_rate_limits_expires_at_idx" ON "security_rate_limits"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organizations_region_code_city_code_active_idx" ON "organizations"("region_code", "city_code", "active");

-- CreateIndex
CREATE UNIQUE INDEX "organization_departments_organization_id_name_key" ON "organization_departments"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "organization_roles_organization_id_name_key" ON "organization_roles"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "b2b_packages_organization_id_name_key" ON "b2b_packages"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "employee_profiles_user_id_key" ON "employee_profiles"("user_id");

-- CreateIndex
CREATE INDEX "employee_profiles_organization_id_eligible_idx" ON "employee_profiles"("organization_id", "eligible");

-- CreateIndex
CREATE UNIQUE INDEX "employee_profiles_organization_id_employee_code_key" ON "employee_profiles"("organization_id", "employee_code");

-- CreateIndex
CREATE INDEX "employee_allowance_periods_period_start_period_end_idx" ON "employee_allowance_periods"("period_start", "period_end");

-- CreateIndex
CREATE UNIQUE INDEX "employee_allowance_periods_employee_profile_id_period_start_key" ON "employee_allowance_periods"("employee_profile_id", "period_start");

-- CreateIndex
CREATE INDEX "employee_schedule_audits_employee_profile_id_created_at_idx" ON "employee_schedule_audits"("employee_profile_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "requests_user_id_status_payment_status_created_at_idx" ON "requests"("user_id", "status", "payment_status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "requests_region_code_city_code_created_at_idx" ON "requests"("region_code", "city_code", "created_at" DESC);

-- CreateIndex
CREATE INDEX "requests_organization_id_created_at_idx" ON "requests"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "trips_trip_number_key" ON "trips"("trip_number");

-- CreateIndex
CREATE INDEX "trips_user_id_date_cycle_index_idx" ON "trips"("user_id", "date" DESC, "cycle_index");

-- CreateIndex
CREATE INDEX "trips_user_id_status_date_idx" ON "trips"("user_id", "status", "date" DESC);

-- CreateIndex
CREATE INDEX "trips_user_id_created_at_idx" ON "trips"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "trips_driver_id_date_cycle_index_idx" ON "trips"("driver_id", "date" DESC, "cycle_index");

-- CreateIndex
CREATE INDEX "trips_request_id_date_idx" ON "trips"("request_id", "date");

-- CreateIndex
CREATE INDEX "trips_ride_id_idx" ON "trips"("ride_id");

-- CreateIndex
CREATE INDEX "trips_region_code_city_code_date_pickup_time_idx" ON "trips"("region_code", "city_code", "date" DESC, "pickup_time" DESC);

-- CreateIndex
CREATE INDEX "trips_organization_id_date_idx" ON "trips"("organization_id", "date" DESC);

-- CreateIndex
CREATE INDEX "trips_kashier_order_id_idx" ON "trips"("kashier_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "trip_passengers_trip_id_idx_key" ON "trip_passengers"("trip_id", "idx");

-- CreateIndex
CREATE UNIQUE INDEX "trip_stops_trip_id_idx_key" ON "trip_stops"("trip_id", "idx");

-- CreateIndex
CREATE INDEX "availabilities_driver_id_region_code_city_code_day_of_week_idx" ON "availabilities"("driver_id", "region_code", "city_code", "day_of_week");

-- CreateIndex
CREATE INDEX "availabilities_region_code_city_code_day_of_week_active_idx" ON "availabilities"("region_code", "city_code", "day_of_week", "active");

-- CreateIndex
CREATE UNIQUE INDEX "rides_ride_number_key" ON "rides"("ride_number");

-- CreateIndex
CREATE INDEX "rides_driver_id_date_idx" ON "rides"("driver_id", "date" DESC);

-- CreateIndex
CREATE INDEX "rides_availability_id_idx" ON "rides"("availability_id");

-- CreateIndex
CREATE INDEX "rides_region_code_city_code_date_start_time_idx" ON "rides"("region_code", "city_code", "date" DESC, "start_time" DESC);

-- CreateIndex
CREATE INDEX "ride_passengers_trip_id_idx" ON "ride_passengers"("trip_id");

-- CreateIndex
CREATE INDEX "ride_passengers_user_id_idx" ON "ride_passengers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ride_passengers_ride_id_trip_id_key" ON "ride_passengers"("ride_id", "trip_id");

-- CreateIndex
CREATE UNIQUE INDEX "ride_stops_ride_id_idx_key" ON "ride_stops"("ride_id", "idx");

-- CreateIndex
CREATE INDEX "ride_logs_ride_id_idx_idx" ON "ride_logs"("ride_id", "idx");

-- CreateIndex
CREATE INDEX "ride_driver_offers_driver_id_state_idx" ON "ride_driver_offers"("driver_id", "state");

-- CreateIndex
CREATE INDEX "driver_locations_expires_at_idx" ON "driver_locations"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "driver_locations_subject_type_subject_id_key" ON "driver_locations"("subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "ride_location_samples_ride_id_recorded_at_idx" ON "ride_location_samples"("ride_id", "recorded_at");

-- CreateIndex
CREATE INDEX "ride_location_samples_expires_at_idx" ON "ride_location_samples"("expires_at");

-- CreateIndex
CREATE INDEX "trip_shares_trip_id_active_idx" ON "trip_shares"("trip_id", "active");

-- CreateIndex
CREATE INDEX "trip_shares_delete_at_idx" ON "trip_shares"("delete_at");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_user_id_key" ON "wallets"("user_id");

-- CreateIndex
CREATE INDEX "wallet_transactions_user_id_created_at_idx" ON "wallet_transactions"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "wallet_transactions_type_status_created_at_idx" ON "wallet_transactions"("type", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "wallet_transactions_created_at_idx" ON "wallet_transactions"("created_at" DESC);

-- CreateIndex
CREATE INDEX "wallet_transactions_payment_id_idx" ON "wallet_transactions"("payment_id");

-- CreateIndex
CREATE INDEX "wallet_transactions_kashier_order_id_idx" ON "wallet_transactions"("kashier_order_id");

-- CreateIndex
CREATE INDEX "wallet_transactions_referral_usage_id_idx" ON "wallet_transactions"("referral_usage_id");

-- CreateIndex
CREATE INDEX "wallet_transactions_admin_referral_usage_id_idx" ON "wallet_transactions"("admin_referral_usage_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_user_id_created_at_idx" ON "payments"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_overall_status_created_at_idx" ON "payments"("overall_status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_booking_id_idx" ON "payments"("booking_id");

-- CreateIndex
CREATE INDEX "payments_kashier_session_id_idx" ON "payments"("kashier_session_id");

-- CreateIndex
CREATE INDEX "payments_kashier_order_id_idx" ON "payments"("kashier_order_id");

-- CreateIndex
CREATE INDEX "payment_timeline_events_payment_id_idx_idx" ON "payment_timeline_events"("payment_id", "idx");

-- CreateIndex
CREATE INDEX "withdrawal_requests_driver_id_status_created_at_idx" ON "withdrawal_requests"("driver_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "withdrawal_requests_status_created_at_idx" ON "withdrawal_requests"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "refund_requests_status_requested_at_idx" ON "refund_requests"("status", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "refund_requests_passenger_id_requested_at_idx" ON "refund_requests"("passenger_id", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "refund_requests_trip_id_idx" ON "refund_requests"("trip_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");

-- CreateIndex
CREATE INDEX "promo_codes_expires_at_idx" ON "promo_codes"("expires_at");

-- CreateIndex
CREATE INDEX "promo_code_usages_promo_code_id_created_at_idx" ON "promo_code_usages"("promo_code_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "promo_code_usages_user_id_idx" ON "promo_code_usages"("user_id");

-- CreateIndex
CREATE INDEX "promo_code_usages_trip_id_idx" ON "promo_code_usages"("trip_id");

-- CreateIndex
CREATE UNIQUE INDEX "referral_settings_singleton_key_key" ON "referral_settings"("singleton_key");

-- CreateIndex
CREATE UNIQUE INDEX "referral_usages_referred_user_id_key" ON "referral_usages"("referred_user_id");

-- CreateIndex
CREATE INDEX "referral_usages_referrer_id_status_created_at_idx" ON "referral_usages"("referrer_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "referral_usages_first_trip_id_idx" ON "referral_usages"("first_trip_id");

-- CreateIndex
CREATE INDEX "referral_audit_logs_event_type_created_at_idx" ON "referral_audit_logs"("event_type", "created_at" DESC);

-- CreateIndex
CREATE INDEX "referral_audit_logs_target_user_id_idx" ON "referral_audit_logs"("target_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "admin_referral_campaigns_role_key" ON "admin_referral_campaigns"("role");

-- CreateIndex
CREATE UNIQUE INDEX "admin_referral_campaigns_token_key" ON "admin_referral_campaigns"("token");

-- CreateIndex
CREATE UNIQUE INDEX "admin_referral_usages_recipient_user_id_key" ON "admin_referral_usages"("recipient_user_id");

-- CreateIndex
CREATE INDEX "admin_referral_usages_campaign_id_created_at_idx" ON "admin_referral_usages"("campaign_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_referral_audit_logs_campaign_id_created_at_idx" ON "admin_referral_audit_logs"("campaign_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "stations_region_code_city_code_active_idx" ON "stations"("region_code", "city_code", "active");

-- CreateIndex
CREATE UNIQUE INDEX "stations_region_code_city_code_object_id_key" ON "stations"("region_code", "city_code", "object_id");

-- CreateIndex
CREATE INDEX "station_datasets_region_code_city_code_created_at_idx" ON "station_datasets"("region_code", "city_code", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "station_datasets_region_code_city_code_version_key" ON "station_datasets"("region_code", "city_code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "station_overrides_region_code_city_code_object_id_key" ON "station_overrides"("region_code", "city_code", "object_id");

-- CreateIndex
CREATE UNIQUE INDEX "station_overrides_region_code_city_code_station_id_key" ON "station_overrides"("region_code", "city_code", "station_id");

-- CreateIndex
CREATE UNIQUE INDEX "station_region_states_region_code_city_code_key" ON "station_region_states"("region_code", "city_code");

-- CreateIndex
CREATE UNIQUE INDEX "station_suggestions_request_number_key" ON "station_suggestions"("request_number");

-- CreateIndex
CREATE INDEX "station_suggestions_status_created_at_idx" ON "station_suggestions"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "station_suggestions_region_code_city_code_created_at_idx" ON "station_suggestions"("region_code", "city_code", "created_at" DESC);

-- CreateIndex
CREATE INDEX "station_audit_logs_region_code_city_code_created_at_idx" ON "station_audit_logs"("region_code", "city_code", "created_at" DESC);

-- CreateIndex
CREATE INDEX "station_audit_logs_actor_id_idx" ON "station_audit_logs"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_key_key" ON "vehicles"("key");

-- CreateIndex
CREATE INDEX "vehicle_region_configs_region_code_city_code_active_idx" ON "vehicle_region_configs"("region_code", "city_code", "active");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_region_configs_vehicle_id_region_code_city_code_key" ON "vehicle_region_configs"("vehicle_id", "region_code", "city_code");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_catalog_states_key_key" ON "vehicle_catalog_states"("key");

-- CreateIndex
CREATE INDEX "operating_cities_region_code_active_is_capital_name_idx" ON "operating_cities"("region_code", "active", "is_capital" DESC, "name");

-- CreateIndex
CREATE UNIQUE INDEX "operating_cities_region_code_city_code_key" ON "operating_cities"("region_code", "city_code");

-- CreateIndex
CREATE UNIQUE INDEX "map_settings_region_code_city_code_key" ON "map_settings"("region_code", "city_code");

-- CreateIndex
CREATE UNIQUE INDEX "zone_datasets_region_code_key" ON "zone_datasets"("region_code");

-- CreateIndex
CREATE UNIQUE INDEX "ratings_trip_id_key" ON "ratings"("trip_id");

-- CreateIndex
CREATE INDEX "ratings_user_id_idx" ON "ratings"("user_id");

-- CreateIndex
CREATE INDEX "ride_incidents_status_created_at_idx" ON "ride_incidents"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ride_incidents_driver_id_idx" ON "ride_incidents"("driver_id");

-- CreateIndex
CREATE INDEX "ride_incident_trips_trip_id_idx" ON "ride_incident_trips"("trip_id");

-- CreateIndex
CREATE INDEX "trip_reports_trip_id_user_id_idx" ON "trip_reports"("trip_id", "user_id");

-- CreateIndex
CREATE INDEX "trip_reports_status_created_at_idx" ON "trip_reports"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "trip_messages_trip_id_created_at_idx" ON "trip_messages"("trip_id", "created_at");

-- CreateIndex
CREATE INDEX "chat_read_states_updated_at_idx" ON "chat_read_states"("updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "chat_read_states_trip_id_user_id_key" ON "chat_read_states"("trip_id", "user_id");

-- CreateIndex
CREATE INDEX "chat_reports_status_created_at_idx" ON "chat_reports"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "chat_reports_trip_id_idx" ON "chat_reports"("trip_id");

-- CreateIndex
CREATE INDEX "support_conversations_status_last_message_at_idx" ON "support_conversations"("status", "last_message_at" DESC);

-- CreateIndex
CREATE INDEX "support_conversations_user_id_last_message_at_idx" ON "support_conversations"("user_id", "last_message_at" DESC);

-- CreateIndex
CREATE INDEX "support_messages_conversation_id_created_at_idx" ON "support_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "support_messages_conversation_id_sender_role_created_at_idx" ON "support_messages"("conversation_id", "sender_role", "created_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_id_idx" ON "notifications"("user_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "notifications_user_id_is_read_created_at_idx" ON "notifications"("user_id", "is_read", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_created_by_id_name_key" ON "notification_templates"("created_by_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_updated_at_idx" ON "push_subscriptions"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "admin_activity_notifications_admin_id_created_at_idx" ON "admin_activity_notifications"("admin_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "admin_activity_notifications_admin_id_dedupe_key_key" ON "admin_activity_notifications"("admin_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "audit_logs_trip_id_created_at_idx" ON "audit_logs"("trip_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_user_id_created_at_idx" ON "audit_logs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_driver_id_created_at_idx" ON "audit_logs"("driver_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "media_files_filename_key" ON "media_files"("filename");

-- CreateIndex
CREATE INDEX "media_files_created_at_idx" ON "media_files"("created_at" DESC);

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_referred_by_id_fkey" FOREIGN KEY ("referred_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_saved_addresses" ADD CONSTRAINT "user_saved_addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_departments" ADD CONSTRAINT "organization_departments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_roles" ADD CONSTRAINT "organization_roles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_roles" ADD CONSTRAINT "organization_roles_default_package_id_fkey" FOREIGN KEY ("default_package_id") REFERENCES "b2b_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "b2b_packages" ADD CONSTRAINT "b2b_packages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "organization_departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "organization_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_override_package_id_fkey" FOREIGN KEY ("override_package_id") REFERENCES "b2b_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_allowance_periods" ADD CONSTRAINT "employee_allowance_periods_employee_profile_id_fkey" FOREIGN KEY ("employee_profile_id") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_schedule_audits" ADD CONSTRAINT "employee_schedule_audits_employee_profile_id_fkey" FOREIGN KEY ("employee_profile_id") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_employee_profile_id_fkey" FOREIGN KEY ("employee_profile_id") REFERENCES "employee_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_employee_profile_id_fkey" FOREIGN KEY ("employee_profile_id") REFERENCES "employee_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_applied_promo_code_id_fkey" FOREIGN KEY ("applied_promo_code_id") REFERENCES "promo_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_passengers" ADD CONSTRAINT "trip_passengers_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_stops" ADD CONSTRAINT "trip_stops_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "availabilities" ADD CONSTRAINT "availabilities_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_availability_id_fkey" FOREIGN KEY ("availability_id") REFERENCES "availabilities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_passengers" ADD CONSTRAINT "ride_passengers_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_passengers" ADD CONSTRAINT "ride_passengers_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_stops" ADD CONSTRAINT "ride_stops_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_logs" ADD CONSTRAINT "ride_logs_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_driver_offers" ADD CONSTRAINT "ride_driver_offers_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_timeline_events" ADD CONSTRAINT "payment_timeline_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_code_usages" ADD CONSTRAINT "promo_code_usages_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_referral_usages" ADD CONSTRAINT "admin_referral_usages_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "admin_referral_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_referral_audit_logs" ADD CONSTRAINT "admin_referral_audit_logs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "admin_referral_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_region_configs" ADD CONSTRAINT "vehicle_region_configs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_incidents" ADD CONSTRAINT "ride_incidents_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_incident_trips" ADD CONSTRAINT "ride_incident_trips_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "ride_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_messages" ADD CONSTRAINT "trip_messages_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================
-- Companion SQL invariants for Commuter PostgreSQL + PostGIS (Supabase & Docker)
-- Enforces: native public sequences, PostGIS triggers & GIST indexes, partial
-- unique indexes, financial ledger CHECKs, and immutable wallet ledger rules.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;

-- 1. Public monotonic sequences (replaces Mongo `counters` single-doc contention)
CREATE SEQUENCE IF NOT EXISTS public.user_number_seq START WITH 1001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.trip_number_seq START WITH 10001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.ride_number_seq START WITH 1001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.station_suggestion_number_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE public.users ALTER COLUMN user_number SET DEFAULT nextval('public.user_number_seq');
ALTER TABLE public.trips ALTER COLUMN trip_number SET DEFAULT nextval('public.trip_number_seq');
ALTER TABLE public.rides ALTER COLUMN ride_number SET DEFAULT nextval('public.ride_number_seq');
ALTER TABLE public.station_suggestions ALTER COLUMN request_number SET DEFAULT nextval('public.station_suggestion_number_seq');

-- 2. Automatic PostGIS extensions.geography(Point, 4326) sync triggers + GIST indexes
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

