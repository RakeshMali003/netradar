import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import { db, getDbStats, getSetting, setSetting, safeJsonParse } from './db.ts';
import type { StoredObservationRow, StoredScanRow } from './db.ts';
import {
  fetchOpenCellIdArea,
  fetchOsmOverpassTowers,
  fetchOsmWifiHotspots,
  fetchWigleWifiArea,
  lookupSingleCellOpenCellId,
} from './towers.ts';
import { getPgPool, getPgStatus, initPgStore } from './pgStore.ts';
import { channelToFrequencyMhz, frequencyMhzToBand, runHostWifiScan } from './hostScanner.ts';

const PORT = Number(process.env.PORT || 3001);

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload: unknown) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

function getEffectiveOpenCellIdKey(): string | null {
  return process.env.OPENCELLID_API_KEY?.trim() || getSetting('opencellid_api_key');
}

function getEffectiveWigleToken(): string | null {
  return process.env.WIGLE_API_TOKEN?.trim() || getSetting('wigle_api_token');
}

function getLanUrls(): string[] {
  const ifaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function estimateCoverageRadius(
  type: string,
  signalDbm: number | null,
  frequencyMhz?: number,
  towerRange?: number,
): number {
  if (towerRange && towerRange > 0) return Math.round(towerRange);
  if (type === 'bluetooth') {
    if (signalDbm == null) return 10;
    // Typical BLE class 2 range
    const ratio = Math.max(0, Math.min(1, (signalDbm + 95) / 50));
    return Math.round(4 + ratio * 16);
  }
  if (type === 'cellular') {
    return 800;
  }
  // Wi-Fi / Hotspot: log-distance path loss estimate from measured RSSI
  if (signalDbm == null) return 45;
  const freqPenalty = frequencyMhz && frequencyMhz > 4900 ? 0.72 : 1.0;
  // Stronger RSSI near router -> smaller estimated cell radius around observer; weaker -> wider uncertainty/reach
  // Actually coverage radius represents effective AP footprint (~25m..120m)
  const clamped = Math.max(-95, Math.min(-35, signalDbm));
  const normalized = (clamped + 95) / 60; // 0..1
  return Math.round((30 + normalized * 75) * freqPenalty);
}

function rowToObservation(r: StoredObservationRow) {
  return {
    id: r.id,
    scanId: r.scan_id,
    name: r.name,
    type: r.type,
    operator: r.operator ?? undefined,
    bssid: r.bssid ?? undefined,
    bluetoothAddress: r.bluetooth_address ?? undefined,
    cellId: r.cell_id ?? undefined,
    mcc: r.mcc ?? undefined,
    mnc: r.mnc ?? undefined,
    lac: r.lac ?? undefined,
    generation: r.generation ?? undefined,
    signalDbm: r.signal_dbm,
    signalMeasured: r.signal_measured === 1,
    frequency: r.frequency ?? undefined,
    frequencyMhz: r.frequency_mhz ?? undefined,
    band: r.band ?? undefined,
    channel: r.channel ?? undefined,
    security: r.security ?? undefined,
    lat: r.lat,
    lng: r.lng,
    locationEstimated: r.location_estimated === 1,
    coverageRadius: r.coverage_radius,
    confidence: r.confidence,
    source: r.source,
    directDetection: r.direct_detection === 1,
    measurementKind: r.measurement_kind as 'measured' | 'estimated',
    sector: safeJsonParse(r.sector_json, undefined),
    observedAt: r.observed_at,
  };
}

// Health & server diagnostics
app.get('/api/health', (_req, res) => {
  const stats = getDbStats();
  const pgStatus = getPgStatus();
  res.json({
    ok: true,
    service: 'NetRadar Backend',
    port: PORT,
    wsClients: wss.clients.size,
    openCellIdConfigured: Boolean(getEffectiveOpenCellIdKey()),
    wigleConfigured: Boolean(getEffectiveWigleToken()),
    databaseEngine: pgStatus.engine,
    databaseError: pgStatus.error,
    lanUrls: getLanUrls(),
    ...stats,
  });
});

// Settings (OpenCellID & WiGLE API keys)
app.post('/api/settings', (req, res) => {
  const { openCellIdApiKey, wigleApiToken } = req.body as {
    openCellIdApiKey?: string | null;
    wigleApiToken?: string | null;
  };
  if (openCellIdApiKey !== undefined) {
    setSetting('opencellid_api_key', openCellIdApiKey);
  }
  if (wigleApiToken !== undefined) {
    setSetting('wigle_api_token', wigleApiToken);
  }
  res.json({
    ok: true,
    openCellIdConfigured: Boolean(getEffectiveOpenCellIdKey()),
    wigleConfigured: Boolean(getEffectiveWigleToken()),
  });
});

// Ingest real scan data from Android Companion App
interface AndroidIngestPayload {
  deviceId?: string;
  deviceName?: string;
  scannedAt?: number;
  location?: { lat: number; lng: number; accuracy?: number } | null;
  permissions?: Record<string, boolean | string>;
  errors?: string[];
  wifi?: Array<{
    ssid?: string;
    bssid: string;
    rssi: number;
    frequencyMhz?: number;
    channel?: number;
    security?: string;
    isHotspot?: boolean;
  }>;
  cellular?: Array<{
    operator?: string;
    mcc?: number;
    mnc?: number;
    lac?: number;
    cellId?: number | string;
    generation?: string;
    networkType?: string;
    signalDbm?: number;
    rsrp?: number;
    rsrq?: number;
    band?: string;
    registered?: boolean;
    radio?: string;
  }>;
  bluetooth?: Array<{
    name?: string;
    address: string;
    rssi: number;
    deviceType?: string;
  }>;
}

app.post('/api/scans/ingest', async (req, res) => {
  const body = req.body as AndroidIngestPayload;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ ok: false, error: 'Invalid JSON payload' });
    return;
  }

  const deviceId = (body.deviceId || 'android-device').slice(0, 80);
  const deviceName = (body.deviceName || 'Android Companion').slice(0, 120);
  const scannedAt = typeof body.scannedAt === 'number' ? body.scannedAt : Date.now();
  const lat = body.location?.lat;
  const lng = body.location?.lng;
  const accuracy = body.location?.accuracy ?? null;

  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({
      ok: false,
      error: 'Valid GPS location { lat, lng } is required to map real scan observations.',
    });
    return;
  }

  const scanId = `scan-${crypto.randomUUID()}`;
  const permissions = body.permissions ?? {};
  const errors = Array.isArray(body.errors) ? body.errors : [];

  db.prepare(
    `INSERT INTO scans (id, device_id, device_name, source, lat, lng, accuracy, scanned_at, permissions_json, errors_json)
     VALUES (?, ?, ?, 'android-companion', ?, ?, ?, ?, ?, ?)`,
  ).run(
    scanId,
    deviceId,
    deviceName,
    lat,
    lng,
    accuracy,
    scannedAt,
    JSON.stringify(permissions),
    JSON.stringify(errors),
  );

  const insertObs = db.prepare(
    `INSERT INTO observations (
      id, scan_id, dedup_key, type, name, operator, bssid, bluetooth_address,
      cell_id, mcc, mnc, lac, generation, signal_dbm, signal_measured,
      frequency, frequency_mhz, band, channel, security,
      lat, lng, location_estimated, coverage_radius, confidence,
      source, direct_detection, measurement_kind, sector_json, observed_at, raw_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  let insertedCount = 0;

  // Wi-Fi observations
  if (Array.isArray(body.wifi)) {
    for (const w of body.wifi) {
      if (!w || !w.bssid || typeof w.rssi !== 'number') continue;
      const bssid = w.bssid.toUpperCase();
      const freqMhz = w.frequencyMhz ?? channelToFrequencyMhz(w.channel);
      const band = frequencyMhzToBand(freqMhz);
      const obsType = w.isHotspot ? 'hotspot' : 'wifi';
      const covRadius = estimateCoverageRadius(obsType, w.rssi, freqMhz);
      const dedupKey = `${obsType}:${bssid}`;
      insertObs.run(
        `obs-${crypto.randomUUID()}`,
        scanId,
        dedupKey,
        obsType,
        w.ssid?.trim() || '<Hidden SSID>',
        null,
        bssid,
        null,
        null,
        null,
        null,
        null,
        null,
        Math.round(w.rssi),
        1,
        freqMhz ? `${freqMhz} MHz` : null,
        freqMhz ?? null,
        band ?? null,
        w.channel ?? null,
        w.security ?? null,
        lat,
        lng,
        1, // AP location isn't broadcast in 802.11; mapped at observer GPS
        covRadius,
        0.9,
        'android-wifi',
        1,
        'measured',
        null,
        scannedAt,
        JSON.stringify(w),
      );
      insertedCount++;
    }
  }

  // Cellular observations (with optional OpenCellID tower coordinate resolution)
  const ocidKey = getEffectiveOpenCellIdKey();
  if (Array.isArray(body.cellular)) {
    for (const c of body.cellular) {
      if (!c) continue;
      const sig = typeof c.rsrp === 'number' ? c.rsrp : typeof c.signalDbm === 'number' ? c.signalDbm : null;
      const cidStr = c.cellId != null ? String(c.cellId) : undefined;
      let cellLat = lat;
      let cellLng = lng;
      let towerRange: number | undefined;
      let locationEstimated = 1;

      if (
        ocidKey &&
        typeof c.mcc === 'number' &&
        typeof c.mnc === 'number' &&
        typeof c.lac === 'number' &&
        typeof c.cellId === 'number' &&
        c.cellId > 0
      ) {
        const resolved = await lookupSingleCellOpenCellId(ocidKey, {
          mcc: c.mcc,
          mnc: c.mnc,
          lac: c.lac,
          cellId: c.cellId,
          radio: c.radio,
        });
        if (resolved) {
          cellLat = resolved.lat;
          cellLng = resolved.lng;
          towerRange = resolved.range;
          locationEstimated = 0; // Resolved to tower coordinates
        }
      }

      const covRadius = estimateCoverageRadius('cellular', sig, undefined, towerRange);
      const dedupKey = `cell:${c.mcc ?? 'x'}-${c.mnc ?? 'x'}-${c.lac ?? 'x'}-${cidStr ?? c.operator ?? 'serving'}`;
      const gen = c.generation || c.networkType || 'Cellular';
      const label = c.operator ? `${c.operator} (${gen})` : `Cellular (${gen})`;

      insertObs.run(
        `obs-${crypto.randomUUID()}`,
        scanId,
        dedupKey,
        'cellular',
        label,
        c.operator ?? null,
        null,
        null,
        cidStr ?? null,
        c.mcc ?? null,
        c.mnc ?? null,
        c.lac ?? null,
        gen,
        sig !== null ? Math.round(sig) : null,
        sig !== null ? 1 : 0,
        c.band ?? null,
        null,
        c.band ?? null,
        null,
        null,
        cellLat,
        cellLng,
        locationEstimated,
        covRadius,
        c.registered ? 0.95 : 0.8,
        'android-cellular',
        1,
        'measured',
        null,
        scannedAt,
        JSON.stringify(c),
      );
      insertedCount++;
    }
  }

  // Bluetooth observations
  if (Array.isArray(body.bluetooth)) {
    for (const b of body.bluetooth) {
      if (!b || !b.address || typeof b.rssi !== 'number') continue;
      const addr = b.address.toUpperCase();
      const covRadius = estimateCoverageRadius('bluetooth', b.rssi);
      insertObs.run(
        `obs-${crypto.randomUUID()}`,
        scanId,
        `bt:${addr}`,
        'bluetooth',
        b.name?.trim() || `BT ${addr.slice(-5)}`,
        null,
        null,
        addr,
        null,
        null,
        null,
        null,
        b.deviceType ?? 'BLE',
        Math.round(b.rssi),
        1,
        '2.4 GHz BLE',
        2402,
        'BLE',
        null,
        null,
        lat,
        lng,
        1,
        covRadius,
        0.85,
        'android-bluetooth',
        1,
        'measured',
        null,
        scannedAt,
        JSON.stringify(b),
      );
      insertedCount++;
    }
  }

  const latestPayload = getLatestObservationsResponse();
  broadcast({ type: 'scan_ingested', scanId, insertedCount, ...latestPayload });

  res.json({
    ok: true,
    scanId,
    insertedCount,
    scannedAt,
  });
});

// Trigger real local host Wi-Fi scan (Windows netsh)
app.post('/api/scans/host-scan', async (req, res) => {
  let { lat, lng, accuracy } = (req.body || {}) as {
    lat?: number;
    lng?: number;
    accuracy?: number;
  };
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    const lastLoc = db
      .prepare(
        `SELECT lat, lng, accuracy FROM scans WHERE lat IS NOT NULL AND lng IS NOT NULL ORDER BY scanned_at DESC LIMIT 1`,
      )
      .get() as { lat: number; lng: number; accuracy: number | null } | undefined;
    if (lastLoc && typeof lastLoc.lat === 'number' && typeof lastLoc.lng === 'number') {
      lat = lastLoc.lat;
      lng = lastLoc.lng;
      accuracy = lastLoc.accuracy ?? undefined;
    } else {
      res.status(400).json({ ok: false, error: 'Observer coordinates { lat, lng } required.' });
      return;
    }
  }

  const hostResult = await runHostWifiScan();
  if (!hostResult.supported || hostResult.networks.length === 0) {
    res.json({
      ok: hostResult.supported,
      insertedCount: 0,
      error: hostResult.error || 'No host Wi-Fi networks detected.',
      scannedAt: hostResult.scannedAt,
      observations: [],
      recentScans: [],
    });
    return;
  }

  const scanId = `scan-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO scans (id, device_id, device_name, source, lat, lng, accuracy, scanned_at, permissions_json, errors_json)
     VALUES (?, 'host-adapter', ?, 'local-wifi', ?, ?, ?, ?, ?, ?)`,
  ).run(
    scanId,
    `${os.hostname()} (${process.platform})`,
    lat,
    lng,
    accuracy ?? null,
    hostResult.scannedAt,
    JSON.stringify({ hostWifiAdapter: true }),
    JSON.stringify(hostResult.error ? [hostResult.error] : []),
  );

  const insertObs = db.prepare(
    `INSERT INTO observations (
      id, scan_id, dedup_key, type, name, operator, bssid, bluetooth_address,
      cell_id, mcc, mnc, lac, generation, signal_dbm, signal_measured,
      frequency, frequency_mhz, band, channel, security,
      lat, lng, location_estimated, coverage_radius, confidence,
      source, direct_detection, measurement_kind, sector_json, observed_at, raw_json
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0.85, 'local-wifi', 1, 'measured', NULL, ?, ?)`,
  );

  for (const net of hostResult.networks) {
    const cov = estimateCoverageRadius('wifi', net.signalDbm, net.frequencyMhz);
    insertObs.run(
      `obs-${crypto.randomUUID()}`,
      scanId,
      `wifi:${net.bssid}`,
      'wifi',
      net.ssid,
      net.bssid,
      net.signalDbm,
      net.frequencyMhz ? `${net.frequencyMhz} MHz` : null,
      net.frequencyMhz ?? null,
      net.band ?? null,
      net.channel ?? null,
      net.security ?? null,
      lat,
      lng,
      cov,
      hostResult.scannedAt,
      JSON.stringify(net),
    );
  }

  const latestPayload = getLatestObservationsResponse();
  broadcast({ type: 'scan_ingested', scanId, ...latestPayload });

  res.json({
    ok: true,
    scanId,
    insertedCount: hostResult.networks.length,
    scannedAt: hostResult.scannedAt,
    observations: latestPayload.observations,
    recentScans: latestPayload.recentScans,
  });
});

// Store real browser-discovered observations (e.g. Web Bluetooth)
app.post('/api/scans/browser', (req, res) => {
  const { lat, lng, accuracy, bluetooth } = (req.body || {}) as {
    lat?: number;
    lng?: number;
    accuracy?: number;
    bluetooth?: Array<{ id: string; name?: string; rssi?: number }>;
  };
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    res.status(400).json({ ok: false, error: 'Coordinates { lat, lng } required.' });
    return;
  }

  const now = Date.now();
  const scanId = `scan-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO scans (id, device_id, device_name, source, lat, lng, accuracy, scanned_at, permissions_json, errors_json)
     VALUES (?, 'web-browser', 'Browser Web APIs', 'browser', ?, ?, ?, ?, ?, '[]')`,
  ).run(scanId, lat, lng, accuracy ?? null, now, JSON.stringify({ webBluetooth: true }));

  let insertedCount = 0;
  if (Array.isArray(bluetooth)) {
    const insertObs = db.prepare(
      `INSERT INTO observations (
        id, scan_id, dedup_key, type, name, operator, bssid, bluetooth_address,
        cell_id, mcc, mnc, lac, generation, signal_dbm, signal_measured,
        frequency, frequency_mhz, band, channel, security,
        lat, lng, location_estimated, coverage_radius, confidence,
        source, direct_detection, measurement_kind, sector_json, observed_at, raw_json
      ) VALUES (?, ?, ?, 'bluetooth', ?, NULL, NULL, ?, NULL, NULL, NULL, NULL, 'BLE', ?, ?, '2.4 GHz BLE', 2402, 'BLE', NULL, NULL, ?, ?, 1, ?, 0.8, 'web-bluetooth', 1, 'measured', NULL, ?, ?)`,
    );
    for (const dev of bluetooth) {
      if (!dev?.id) continue;
      const hasRssi = typeof dev.rssi === 'number';
      insertObs.run(
        `obs-${crypto.randomUUID()}`,
        scanId,
        `bt-web:${dev.id}`,
        dev.name?.trim() || `BLE Device ${dev.id.slice(0, 8)}`,
        dev.id,
        hasRssi ? Math.round(dev.rssi!) : null,
        hasRssi ? 1 : 0,
        lat,
        lng,
        estimateCoverageRadius('bluetooth', hasRssi ? dev.rssi! : null),
        now,
        JSON.stringify(dev),
      );
      insertedCount++;
    }
  }

  const latestPayload = getLatestObservationsResponse();
  broadcast({ type: 'scan_ingested', scanId, ...latestPayload });
  res.json({ ok: true, scanId, insertedCount, scannedAt: now });
});

function getLatestObservationsResponse(maxAgeMs = 30 * 60 * 1000) {
  const cutoff = Date.now() - maxAgeMs;
  const rows = db
    .prepare(
      `SELECT o.* FROM observations o
       INNER JOIN (
         SELECT dedup_key, MAX(observed_at) AS max_ts
         FROM observations
         WHERE observed_at >= ?
         GROUP BY dedup_key
       ) latest ON o.dedup_key = latest.dedup_key AND o.observed_at = latest.max_ts
       ORDER BY o.observed_at DESC`,
    )
    .all(cutoff) as unknown as StoredObservationRow[];

  const recentScans = db
    .prepare('SELECT * FROM scans ORDER BY scanned_at DESC LIMIT 10')
    .all() as unknown as StoredScanRow[];

  return {
    observations: rows.map(rowToObservation),
    recentScans: recentScans.map((s) => ({
      id: s.id,
      deviceId: s.device_id,
      deviceName: s.device_name,
      source: s.source,
      lat: s.lat,
      lng: s.lng,
      accuracy: s.accuracy,
      scannedAt: s.scanned_at,
      permissions: safeJsonParse(s.permissions_json, {}),
      errors: safeJsonParse(s.errors_json, []),
    })),
  };
}

app.get('/api/scans/latest', (req, res) => {
  const maxAgeMin = Number(req.query.maxAgeMinutes || 30);
  const maxAgeMs = Math.max(1, Math.min(1440, maxAgeMin)) * 60 * 1000;
  res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=15');
  res.json(getLatestObservationsResponse(maxAgeMs));
});

app.get('/api/scans/history', (_req, res) => {
  const scans = db
    .prepare('SELECT * FROM scans ORDER BY scanned_at DESC LIMIT 50')
    .all() as unknown as StoredScanRow[];
  res.json({
    scans: scans.map((s) => ({
      id: s.id,
      deviceId: s.device_id,
      deviceName: s.device_name,
      source: s.source,
      lat: s.lat,
      lng: s.lng,
      accuracy: s.accuracy,
      scannedAt: s.scanned_at,
      permissions: safeJsonParse(s.permissions_json, {}),
      errors: safeJsonParse(s.errors_json, []),
    })),
  });
});

app.delete('/api/scans/history', (_req, res) => {
  db.exec('DELETE FROM observations; DELETE FROM scans;');
  broadcast({ type: 'history_cleared' });
  res.json({ ok: true });
});

// India-wide geocoding (states, cities, localities, 6-digit PIN codes, addresses, or lat,lng)
app.get('/api/geocode', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const country = String(req.query.country || 'in').trim();
  if (!q) {
    res.status(400).json({ ok: false, error: 'Query parameter q is required.' });
    return;
  }

  const coordMatch = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    res.json({
      ok: true,
      results: [{ displayName: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, type: 'coordinates' }],
    });
    return;
  }

  const cacheKey = `geocode:${country}:${q.toLowerCase()}`;
  const cachedRow = db
    .prepare('SELECT payload_json, fetched_at FROM tower_cache WHERE cache_key = ?')
    .get(cacheKey) as { payload_json: string; fetched_at: number } | undefined;
  if (cachedRow && Date.now() - cachedRow.fetched_at < 24 * 60 * 60 * 1000) {
    res.json({ ok: true, cached: true, results: safeJsonParse(cachedRow.payload_json, []) });
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '6');
    url.searchParams.set('q', q);
    if (country) {
      url.searchParams.set('countrycodes', country);
    }

    const nomRes = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'NetRadar/1.0 (India Wireless Coverage Analyzer)',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!nomRes.ok) {
      res.status(502).json({ ok: false, error: `Geocoder HTTP ${nomRes.status}` });
      return;
    }

    const data = (await nomRes.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
      type?: string;
      address?: { state?: string; postcode?: string; city?: string; town?: string; village?: string };
    }>;

    const results = data.map((item) => ({
      displayName: item.display_name,
      lat: parseFloat(item.lat),
      lng: parseFloat(item.lon),
      type: item.type || 'place',
      state: item.address?.state,
      postcode: item.address?.postcode,
    }));

    db.prepare(
      `INSERT INTO tower_cache (cache_key, provider, payload_json, fetched_at)
       VALUES (?, 'nominatim', ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at`,
    ).run(cacheKey, JSON.stringify(results), Date.now());

    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.json({ ok: true, results });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Geocoding failed',
    });
  }
});

// Spatial radius query for stored/crowdsourced geotagged observations
app.get('/api/observations/area', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radius = Math.min(Math.max(Number(req.query.radius || 1000), 100), 10000);
  const maxAgeHours = Math.min(Math.max(Number(req.query.maxAgeHours || 720), 1), 8760);
  const cutoff = Date.now() - maxAgeHours * 60 * 60 * 1000;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ ok: false, error: 'Valid lat and lng are required.' });
    return;
  }

  const pgPool = getPgPool();
  const pgStatus = getPgStatus();
  if (pgPool && pgStatus.engine === 'postgis') {
    const pgRes = await pgPool.query(
      `SELECT DISTINCT ON (dedup_key) *
       FROM observations
       WHERE observed_at >= $1
         AND ST_DWithin(geog, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4)
       ORDER BY dedup_key, observed_at DESC`,
      [cutoff, lng, lat, radius],
    );
    res.json({
      ok: true,
      engine: 'postgis',
      observations: pgRes.rows.map((r) =>
        rowToObservation({
          ...r,
          signal_measured: r.signal_measured ? 1 : 0,
          location_estimated: r.location_estimated ? 1 : 0,
          direct_detection: r.direct_detection ? 1 : 0,
          sector_json: r.sector_json ? JSON.stringify(r.sector_json) : null,
          raw_json: r.raw_json ? JSON.stringify(r.raw_json) : null,
        } as StoredObservationRow),
      ),
    });
    return;
  }

  const latDelta = radius / 111320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const lngDelta = radius / (111320 * cosLat);

  const rows = db
    .prepare(
      `SELECT o.* FROM observations o
       INNER JOIN (
         SELECT dedup_key, MAX(observed_at) AS max_ts
         FROM observations
         WHERE observed_at >= ?
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?
         GROUP BY dedup_key
       ) latest ON o.dedup_key = latest.dedup_key AND o.observed_at = latest.max_ts
       ORDER BY o.observed_at DESC
       LIMIT 400`,
    )
    .all(cutoff, lat - latDelta, lat + latDelta, lng - lngDelta, lng + lngDelta) as unknown as StoredObservationRow[];

  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
  res.json({
    ok: true,
    engine: pgStatus.engine,
    observations: rows.map(rowToObservation),
  });
});

// Cellular towers & public Wi-Fi DBs from OpenCellID + OSM Overpass + optional WiGLE
app.get('/api/towers/nearby', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radius = Number(req.query.radius || 1000);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ ok: false, error: 'Valid lat and lng query parameters are required.' });
    return;
  }

  const ocidKey = getEffectiveOpenCellIdKey();
  const wigleToken = getEffectiveWigleToken();
  const [ocidRes, osmRes, osmWifiRes, wigleRes] = await Promise.all([
    fetchOpenCellIdArea(ocidKey, lat, lng, radius),
    fetchOsmOverpassTowers(lat, lng, radius),
    fetchOsmWifiHotspots(lat, lng, radius),
    fetchWigleWifiArea(wigleToken, lat, lng, radius),
  ]);

  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json({
    ok: true,
    towers: [...ocidRes.towers, ...osmRes.towers],
    wifiHotspots: [...osmWifiRes.wifiHotspots, ...wigleRes.wifiHotspots],
    diagnostics: [ocidRes.status, osmRes.status, osmWifiRes.status, wigleRes.status],
    fetchedAt: Date.now(),
  });
});

initPgStore().then((pg) => {
  console.log(`NetRadar DB engine: ${pg.engine}${pg.error ? ` (fallback reason: ${pg.error})` : ''}`);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NetRadar backend listening on http://0.0.0.0:${PORT}`);
    const lans = getLanUrls();
    if (lans.length > 0) {
      console.log(`LAN endpoints for Android Companion: ${lans.join(', ')}`);
    }
  });
});
