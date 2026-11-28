export type AppMode = 'india-map' | 'local-scan';

export type NetworkType = 'wifi' | 'hotspot' | 'bluetooth' | 'cellular';

export type SignalQuality = 'excellent' | 'good' | 'fair' | 'weak' | 'unknown';

export type DataSource =
  | 'android-wifi'
  | 'android-cellular'
  | 'android-bluetooth'
  | 'local-wifi'
  | 'web-bluetooth'
  | 'browser-connection'
  | 'opencellid'
  | 'osm-overpass'
  | 'osm-wifi'
  | 'wigle';

export type MeasurementKind = 'measured' | 'estimated';

export type SourceClassification = 'LIVE_DEVICE_SCAN' | 'DATABASE' | 'ESTIMATED';

export interface NetworkObservation {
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
  signalQuality: SignalQuality;
  frequency?: string;
  frequencyMhz?: number;
  band?: string;
  channel?: number;
  security?: string;
  lat: number;
  lng: number;
  locationEstimated: boolean;
  distance: number; // meters from current reference point
  coverageRadius: number; // estimated coverage radius in meters
  confidence: number; // 0-1
  source: DataSource;
  sourceCategory: SourceClassification;
  directDetection: boolean;
  measurementKind: MeasurementKind;
  sector?: { azimuth: number; beamwidth: number };
  observedAt: number;
  samples?: number;
  color: string;
}

export interface OverlapZone {
  id: string;
  networks: string[];
  area: number; // m²
  centroid: { lat: number; lng: number };
  rings: [number, number][][]; // array of [lat, lng] rings
  type: 'coverage' | 'interference';
}

export interface ScanState {
  status: 'idle' | 'scanning' | 'complete' | 'error';
  lastUpdated: number | null;
  message: string;
}

export type RadiusOption = 500 | 1000 | number;

export interface UserLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  source: 'gps' | 'manual' | 'android';
  timestamp?: number;
}

export type PermissionStateValue = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'unknown';

export interface SourceDiagnostic {
  id: string;
  label: string;
  status: 'ok' | 'unconfigured' | 'empty' | 'error' | 'unavailable';
  message: string;
  count: number;
  timestamp?: number;
  kind: MeasurementKind;
}

export interface RecentScanRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  source: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  scannedAt: number;
  permissions: Record<string, boolean | string>;
  errors: string[];
}

export interface BackendHealth {
  ok: boolean;
  service: string;
  port: number;
  wsClients: number;
  openCellIdConfigured: boolean;
  wigleConfigured?: boolean;
  databaseEngine?: 'postgis' | 'postgres' | 'sqlite';
  databaseError?: string;
  lanUrls: string[];
  scanCount: number;
  observationCount: number;
  lastKnownLocation?: {
    lat: number;
    lng: number;
    accuracy?: number | null;
  } | null;
  latestAndroid: {
    deviceId: string;
    deviceName: string;
    scannedAt: number;
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    permissions: Record<string, boolean | string>;
    errors: string[];
  } | null;
}

export interface BrowserNetworkTelemetry {
  supported: boolean;
  effectiveType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  saveData?: boolean;
  type?: string;
}
