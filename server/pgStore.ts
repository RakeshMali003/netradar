import { Pool } from 'pg';

export interface PgStatus {
  enabled: boolean;
  engine: 'postgis' | 'postgres' | 'sqlite';
  error?: string;
}

let pool: Pool | null = null;
let status: PgStatus = { enabled: false, engine: 'sqlite' };

export async function initPgStore(): Promise<PgStatus> {
  const connStr = process.env.DATABASE_URL?.trim();
  if (!connStr) {
    status = { enabled: false, engine: 'sqlite' };
    return status;
  }

  try {
    pool = new Pool({ connectionString: connStr, max: 10 });
    await pool.query('SELECT 1');

    let hasPostgis = false;
    try {
      await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
      const extRes = await pool.query(
        "SELECT 1 FROM pg_extension WHERE extname = 'postgis' LIMIT 1",
      );
      hasPostgis = (extRes.rowCount ?? 0) > 0;
    } catch {
      hasPostgis = false;
    }

    await pool.query(`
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
    `);

    if (hasPostgis) {
      await pool.query(`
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
      `);
    } else {
      await pool.query(`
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
        CREATE INDEX IF NOT EXISTS idx_observations_lat_lng ON observations (lat, lng);
      `);
    }

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_observations_observed_at ON observations (observed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_observations_dedup_key ON observations (dedup_key);
    `);

    status = { enabled: true, engine: hasPostgis ? 'postgis' : 'postgres' };
    return status;
  } catch (err) {
    pool = null;
    status = {
      enabled: false,
      engine: 'sqlite',
      error: err instanceof Error ? err.message : 'PostgreSQL connection failed',
    };
    return status;
  }
}

export function getPgStatus(): PgStatus {
  return status;
}

export function getPgPool(): Pool | null {
  return pool;
}
