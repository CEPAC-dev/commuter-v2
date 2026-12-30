-- Mirrors Supabase's dedicated extensions schema so migrations run identically locally and on Supabase.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;
ALTER DATABASE commuter_pg SET search_path TO public, extensions;
