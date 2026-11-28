import type { DataSource, NetworkType, SignalQuality, SourceClassification } from '@/types';

export function qualityFromDbm(dbm: number | null | undefined): SignalQuality {
  if (dbm == null || !Number.isFinite(dbm)) return 'unknown';
  if (dbm >= -55) return 'excellent';
  if (dbm >= -67) return 'good';
  if (dbm >= -78) return 'fair';
  if (dbm >= -95) return 'weak';
  return 'unknown';
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export const NETWORK_TYPE_COLORS: Record<NetworkType, string> = {
  wifi: '#22d3ee',
  hotspot: '#f59e0b',
  bluetooth: '#a78bfa',
  cellular: '#34d399',
};

export const NETWORK_TYPE_META: Record<
  NetworkType,
  { label: string; color: string; icon: string }
> = {
  wifi: { label: 'Wi-Fi', color: '#22d3ee', icon: 'Wifi' },
  hotspot: { label: 'Mobile Hotspot', color: '#f59e0b', icon: 'Router' },
  bluetooth: { label: 'Bluetooth', color: '#a78bfa', icon: 'Bluetooth' },
  cellular: { label: 'Cellular', color: '#34d399', icon: 'RadioTower' },
};

export const SOURCE_META: Record<
  DataSource,
  { label: string; note: string; kind: 'measured' | 'estimated' }
> = {
  'android-wifi': {
    label: 'Android WifiManager',
    note: 'Real 802.11 scan (measured RSSI, SSID, BSSID, frequency, channel). Coverage radius is estimated.',
    kind: 'measured',
  },
  'android-cellular': {
    label: 'Android TelephonyManager',
    note: 'Real cellular modem signal & cell IDs from Android device.',
    kind: 'measured',
  },
  'android-bluetooth': {
    label: 'Android Bluetooth Scanner',
    note: 'Real nearby BLE/Bluetooth discovery & RSSI from Android device.',
    kind: 'measured',
  },
  'local-wifi': {
    label: 'Host Wi-Fi Adapter (netsh)',
    note: 'Real Wi-Fi scan from local PC wireless adapter; mapped at observer coordinates.',
    kind: 'measured',
  },
  'web-bluetooth': {
    label: 'Web Bluetooth API',
    note: 'Real Bluetooth device selected via browser Web Bluetooth permission prompt.',
    kind: 'measured',
  },
  'browser-connection': {
    label: 'Browser Network Info',
    note: 'Real downlink/RTT telemetry from navigator.connection (no RF scan).',
    kind: 'measured',
  },
  opencellid: {
    label: 'OpenCellID Tower DB',
    note: 'Real crowd-sourced tower coordinates & estimated cell range (coverage is estimated).',
    kind: 'estimated',
  },
  'osm-overpass': {
    label: 'OpenStreetMap Telecom Masts',
    note: 'Physical telecom tower locations mapped in OpenStreetMap (coverage & signal not measured).',
    kind: 'estimated',
  },
  'osm-wifi': {
    label: 'OpenStreetMap Public Wi-Fi',
    note: 'Real public Wi-Fi access points mapped in OpenStreetMap (signal strength not measured).',
    kind: 'estimated',
  },
  wigle: {
    label: 'WiGLE Wi-Fi Database',
    note: 'Crowdsourced geotagged Wi-Fi access point records from WiGLE (historical DB record).',
    kind: 'estimated',
  },
};

export const SOURCE_CLASSIFICATION_META: Record<
  SourceClassification,
  { label: SourceClassification; bg: string; text: string; border: string; description: string }
> = {
  LIVE_DEVICE_SCAN: {
    label: 'LIVE_DEVICE_SCAN',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-400',
    border: 'border-emerald-500/30',
    description: 'Direct live hardware scan from local device or Android companion',
  },
  DATABASE: {
    label: 'DATABASE',
    bg: 'bg-cyan-500/15',
    text: 'text-cyan-400',
    border: 'border-cyan-500/30',
    description: 'Historical verified database observation (WiGLE / OpenCellID / stored records)',
  },
  ESTIMATED: {
    label: 'ESTIMATED',
    bg: 'bg-amber-500/15',
    text: 'text-amber-400',
    border: 'border-amber-500/30',
    description: 'Inferred antenna sector, OSM telecom tag, or mathematical propagation model',
  },
};

export const INDIA_QUICK_CITIES: Array<{ name: string; state: string; lat: number; lng: number }> = [
  { name: 'New Delhi (Connaught Place)', state: 'Delhi', lat: 28.6315, lng: 77.2167 },
  { name: 'Mumbai (BKC)', state: 'Maharashtra', lat: 19.0653, lng: 72.8682 },
  { name: 'Bengaluru (MG Road)', state: 'Karnataka', lat: 12.9756, lng: 77.6066 },
  { name: 'Hyderabad (HITEC City)', state: 'Telangana', lat: 17.4435, lng: 78.3772 },
  { name: 'Chennai (T. Nagar)', state: 'Tamil Nadu', lat: 13.0418, lng: 80.2341 },
  { name: 'Kolkata (Park Street)', state: 'West Bengal', lat: 22.5535, lng: 88.3521 },
  { name: 'Pune (Shivajinagar)', state: 'Maharashtra', lat: 18.5308, lng: 73.8475 },
  { name: 'Ahmedabad (SG Highway)', state: 'Gujarat', lat: 23.0225, lng: 72.5714 },
];
