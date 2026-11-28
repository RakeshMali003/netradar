import {
  haversineDistanceMeters,
  NETWORK_TYPE_COLORS,
  qualityFromDbm,
} from '@/lib/constants';
import type {
  BackendHealth,
  BrowserNetworkTelemetry,
  DataSource,
  MeasurementKind,
  NetworkObservation,
  NetworkType,
  PermissionStateValue,
  RecentScanRecord,
  SourceClassification,
  SourceDiagnostic,
  UserLocation,
} from '@/types';

interface ApiObservation {
  id: string;
  scanId?: string;
  name: string;
  type: NetworkType;
  operator?: string;
  bssid?: string;
  bluetoothAddress?: string;
  cellId?: string;
  mcc?: number;
  mnc?: number;
  lac?: number;
  generation?: string;
  signalDbm: number | null;
  signalMeasured: boolean;
  frequency?: string;
  frequencyMhz?: number;
  band?: string;
  channel?: number;
  security?: string;
  lat: number;
  lng: number;
  locationEstimated: boolean;
  coverageRadius: number;
  confidence: number;
  source: DataSource;
  directDetection: boolean;
  measurementKind: 'measured' | 'estimated';
  sector?: { azimuth: number; beamwidth: number };
  observedAt: number;
  samples?: number;
}

export function determineSourceCategory(
  source: DataSource,
  directDetection: boolean,
  measurementKind: MeasurementKind,
): SourceClassification {
  if (directDetection && measurementKind === 'measured') {
    return 'LIVE_DEVICE_SCAN';
  }
  if (source === 'wigle' || source === 'opencellid') {
    return 'DATABASE';
  }
  if (source === 'osm-overpass' || source === 'osm-wifi' || measurementKind === 'estimated') {
    return 'ESTIMATED';
  }
  return 'DATABASE';
}

export function hydrateObservation(
  raw: ApiObservation,
  refLocation: UserLocation,
  overrideSourceCategory?: SourceClassification,
): NetworkObservation {
  const sourceCat = overrideSourceCategory ?? determineSourceCategory(raw.source, raw.directDetection, raw.measurementKind);
  return {
    ...raw,
    sourceCategory: sourceCat,
    signalQuality: qualityFromDbm(raw.signalDbm),
    distance: haversineDistanceMeters(refLocation.lat, refLocation.lng, raw.lat, raw.lng),
    color: NETWORK_TYPE_COLORS[raw.type] ?? '#22d3ee',
  };
}

export async function fetchBackendHealth(): Promise<BackendHealth | null> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return null;
    return (await res.json()) as BackendHealth;
  } catch {
    return null;
  }
}

export async function saveOpenCellIdKey(openCellIdApiKey: string): Promise<{
  ok: boolean;
  openCellIdConfigured: boolean;
  wigleConfigured?: boolean;
}> {
  return saveApiSettings({ openCellIdApiKey });
}

export async function saveApiSettings(payload: {
  openCellIdApiKey?: string;
  wigleApiToken?: string;
}): Promise<{
  ok: boolean;
  openCellIdConfigured: boolean;
  wigleConfigured?: boolean;
}> {
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as {
    ok: boolean;
    openCellIdConfigured: boolean;
    wigleConfigured?: boolean;
  };
}

export interface GeocodeCandidate {
  displayName: string;
  lat: number;
  lng: number;
  type: string;
  state?: string;
  postcode?: string;
}

export async function geocodeIndiaPlace(
  query: string,
  country = 'in',
  signal?: AbortSignal,
): Promise<GeocodeCandidate[]> {
  const res = await fetch(
    `/api/geocode?q=${encodeURIComponent(query)}&country=${encodeURIComponent(country)}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Geocoder HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; results?: GeocodeCandidate[]; error?: string };
  if (!data.ok) throw new Error(data.error || 'Geocode failed');
  return data.results ?? [];
}

export async function fetchObservationsInArea(
  loc: UserLocation,
  radius: number,
  signal?: AbortSignal,
): Promise<{ observations: NetworkObservation[]; engine: string }> {
  const res = await fetch(
    `/api/observations/area?lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}&radius=${encodeURIComponent(radius)}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Spatial query failed (HTTP ${res.status})`);
  const data = (await res.json()) as {
    observations: ApiObservation[];
    engine?: string;
  };
  return {
    observations: data.observations.map((o) => hydrateObservation(o, loc, 'DATABASE')),
    engine: data.engine || 'sqlite',
  };
}

export async function fetchStoredScans(
  refLocation: UserLocation,
  signal?: AbortSignal,
): Promise<{
  observations: NetworkObservation[];
  recentScans: RecentScanRecord[];
}> {
  const res = await fetch('/api/scans/latest?maxAgeMinutes=60', { signal });
  if (!res.ok) throw new Error(`Backend scan fetch failed (HTTP ${res.status})`);
  const data = (await res.json()) as {
    observations: ApiObservation[];
    recentScans: RecentScanRecord[];
  };
  return {
    observations: data.observations.map((o) => hydrateObservation(o, refLocation)),
    recentScans: data.recentScans,
  };
}

export async function triggerHostWifiScan(
  loc?: UserLocation | null,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  insertedCount: number;
  error?: string;
  scannedAt: number;
  observations?: ApiObservation[];
  recentScans?: RecentScanRecord[];
}> {
  const res = await fetch('/api/scans/host-scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(loc ? { lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy } : {}),
    signal,
  });
  if (!res.ok) throw new Error(`Host Wi-Fi scan HTTP ${res.status}`);
  return (await res.json()) as {
    ok: boolean;
    insertedCount: number;
    error?: string;
    scannedAt: number;
    observations?: ApiObservation[];
    recentScans?: RecentScanRecord[];
  };
}

export async function fetchNearbyTowers(
  loc: UserLocation,
  radius: number,
  signal?: AbortSignal,
): Promise<{
  towers: NetworkObservation[];
  diagnostics: SourceDiagnostic[];
  fetchedAt: number;
}> {
  const res = await fetch(
    `/api/towers/nearby?lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}&radius=${encodeURIComponent(radius)}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Tower DB lookup failed (HTTP ${res.status})`);
  const data = (await res.json()) as {
    towers: ApiObservation[];
    wifiHotspots?: ApiObservation[];
    diagnostics: Array<{
      provider: 'opencellid' | 'osm-overpass' | 'osm-wifi' | 'wigle';
      status: 'ok' | 'unconfigured' | 'empty' | 'error';
      message: string;
      count: number;
    }>;
    fetchedAt: number;
  };

  const labelMap: Record<string, string> = {
    opencellid: 'OpenCellID Tower DB',
    'osm-overpass': 'OpenStreetMap Masts',
    'osm-wifi': 'OpenStreetMap Public Wi-Fi',
    wigle: 'WiGLE Wi-Fi DB',
  };

  const combined = [...data.towers, ...(data.wifiHotspots ?? [])];

  return {
    towers: combined.map((t) => hydrateObservation(t, loc)),
    diagnostics: data.diagnostics.map((d) => ({
      id: d.provider,
      label: labelMap[d.provider] ?? d.provider,
      status: d.status,
      message: d.message,
      count: d.count,
      timestamp: data.fetchedAt,
      kind: 'estimated',
    })),
    fetchedAt: data.fetchedAt,
  };
}

export async function clearAllScanHistory(): Promise<void> {
  const res = await fetch('/api/scans/history', { method: 'DELETE' });
  if (!res.ok) throw new Error(`Failed to clear history (HTTP ${res.status})`);
}

export async function queryBrowserGeolocationPermission(): Promise<PermissionStateValue> {
  if (!('geolocation' in navigator)) return 'unsupported';
  if (!('permissions' in navigator)) return 'unknown';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state as PermissionStateValue;
  } catch {
    return 'unknown';
  }
}

export function getBrowserConnectionTelemetry(): BrowserNetworkTelemetry {
  const nav = navigator as Navigator & {
    connection?: {
      effectiveType?: string;
      downlink?: number;
      rtt?: number;
      saveData?: boolean;
      type?: string;
    };
  };
  if (!nav.connection) return { supported: false };
  return {
    supported: true,
    effectiveType: nav.connection.effectiveType,
    downlinkMbps: nav.connection.downlink,
    rttMs: nav.connection.rtt,
    saveData: nav.connection.saveData,
    type: nav.connection.type,
  };
}

export async function scanWebBluetoothDevice(loc: UserLocation): Promise<{
  ok: boolean;
  deviceName?: string;
  error?: string;
}> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ id: string; name?: string }>;
    };
  };
  if (!nav.bluetooth) {
    return {
      ok: false,
      error:
        'Web Bluetooth API is unavailable in this browser/context (requires Chrome/Edge over HTTPS or localhost). Use the Android Companion App for full BLE RSSI scanning.',
    };
  }
  try {
    const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
    const res = await fetch('/api/scans/browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: loc.lat,
        lng: loc.lng,
        accuracy: loc.accuracy,
        bluetooth: [{ id: device.id, name: device.name }],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { ok: true, deviceName: device.name || device.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Bluetooth scan cancelled or failed',
    };
  }
}
