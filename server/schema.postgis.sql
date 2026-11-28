-- NetRadar PostgreSQL + PostGIS Spatial Schema
-- Run against a PostgreSQL database with PostGIS enabled:
--   CREATE EXTENSION IF NOT EXISTS postgis;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  source TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  accuracy DOUBLE PRECISION,
  scanned_at BIGINT NOT NULL,
  permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS observations (
  id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  dedup_key TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  operator TEXT,
  bssid TEXT,
  bluetooth_address TEXT,
  cell_id TEXT,
  mcc INTEGER,
  mnc INTEGER,
  lac INTEGER,
  generation TEXT,
  signal_dbm INTEGER,
  signal_measured BOOLEAN NOT NULL DEFAULT TRUE,
  frequency TEXT,
  frequency_mhz DOUBLE PRECISION,
  band TEXT,
  channel INTEGER,
  security TEXT,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  geog GEOGRAPHY(Point, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
  ) STORED,
  location_estimated BOOLEAN NOT NULL DEFAULT FALSE,
  coverage_radius DOUBLE PRECISION NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  source TEXT NOT NULL,
  direct_detection BOOLEAN NOT NULL,
  measurement_kind TEXT NOT NULL,
  sector_json JSONB,
  observed_at BIGINT NOT NULL,
  raw_json JSONB
);

CREATE INDEX IF NOT EXISTS idx_observations_geog ON observations USING GIST (geog);
CREATE INDEX IF NOT EXISTS idx_observations_observed_at ON observations (observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_observations_dedup_key ON observations (dedup_key);

CREATE TABLE IF NOT EXISTS tower_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  fetched_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
