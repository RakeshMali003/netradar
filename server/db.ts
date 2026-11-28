import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.NETRADAR_DB_PATH || path.join(__dirname, 'netradar.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    source TEXT NOT NULL,
    lat REAL,
    lng REAL,
    accuracy REAL,
    scanned_at INTEGER NOT NULL,
    permissions_json TEXT NOT NULL,
    errors_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS observations (
    id TEXT PRIMARY KEY,
    scan_id TEXT NOT NULL,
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
    signal_measured INTEGER NOT NULL DEFAULT 1,
    frequency TEXT,
    frequency_mhz REAL,
    band TEXT,
    channel INTEGER,
    security TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    location_estimated INTEGER NOT NULL DEFAULT 0,
    coverage_radius REAL NOT NULL,
    confidence REAL NOT NULL,
    source TEXT NOT NULL,
    direct_detection INTEGER NOT NULL,
    measurement_kind TEXT NOT NULL,
    sector_json TEXT,
    observed_at INTEGER NOT NULL,
    raw_json TEXT,
    FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_obs_observed_at ON observations(observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_obs_dedup_key ON observations(dedup_key);
  CREATE INDEX IF NOT EXISTS idx_obs_lat_lng ON observations(lat, lng);
  CREATE INDEX IF NOT EXISTS idx_obs_dedup_observed ON observations(dedup_key, observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_obs_spatial_time ON observations(lat, lng, observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_scans_scanned_at ON scans(scanned_at DESC);

  CREATE TABLE IF NOT EXISTS tower_cache (
    cache_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export interface StoredScanRow {
  id: string;
  device_id: string;
  device_name: string;
  source: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  scanned_at: number;
  permissions_json: string;
  errors_json: string;
}

export interface StoredObservationRow {
  id: string;
  scan_id: string;
  dedup_key: string;
  type: string;
  name: string;
  operator: string | null;
  bssid: string | null;
  bluetooth_address: string | null;
  cell_id: string | null;
  mcc: number | null;
  mnc: number | null;
  lac: number | null;
  generation: string | null;
  signal_dbm: number | null;
  signal_measured: number;
  frequency: string | null;
  frequency_mhz: number | null;
  band: string | null;
  channel: number | null;
  security: string | null;
  lat: number;
  lng: number;
  location_estimated: number;
  coverage_radius: number;
  confidence: number;
  source: string;
  direct_detection: number;
  measurement_kind: string;
  sector_json: string | null;
  observed_at: number;
  raw_json: string | null;
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string | null): void {
  if (value === null || value.trim() === '') {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
  } else {
    db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, value.trim());
  }
}

export function getDbStats() {
  const scanCount = (db.prepare('SELECT COUNT(*) AS c FROM scans').get() as { c: number }).c;
  const obsCount = (db.prepare('SELECT COUNT(*) AS c FROM observations').get() as { c: number }).c;
  const latestAndroid = db
    .prepare(
      `SELECT device_id, device_name, scanned_at, lat, lng, accuracy, permissions_json, errors_json
       FROM scans WHERE source = 'android-companion' ORDER BY scanned_at DESC LIMIT 1`,
    )
    .get() as
    | {
        device_id: string;
        device_name: string;
        scanned_at: number;
        lat: number | null;
        lng: number | null;
        accuracy: number | null;
        permissions_json: string;
        errors_json: string;
      }
    | undefined;

  const lastLoc = db
    .prepare(
      `SELECT lat, lng, accuracy
       FROM scans
       WHERE lat IS NOT NULL AND lng IS NOT NULL
       ORDER BY scanned_at DESC LIMIT 1`,
    )
    .get() as
    | {
        lat: number;
        lng: number;
        accuracy: number | null;
      }
    | undefined;

  return {
    dbPath: DB_PATH,
    scanCount,
    observationCount: obsCount,
    lastKnownLocation: lastLoc && typeof lastLoc.lat === 'number' && typeof lastLoc.lng === 'number'
      ? {
          lat: lastLoc.lat,
          lng: lastLoc.lng,
          accuracy: lastLoc.accuracy ?? null,
        }
      : null,
    latestAndroid: latestAndroid
      ? {
          deviceId: latestAndroid.device_id,
          deviceName: latestAndroid.device_name,
          scannedAt: latestAndroid.scanned_at,
          lat: latestAndroid.lat,
          lng: latestAndroid.lng,
          accuracy: latestAndroid.accuracy,
          permissions: safeJsonParse(latestAndroid.permissions_json, {}),
          errors: safeJsonParse(latestAndroid.errors_json, []),
        }
      : null,
  };
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
