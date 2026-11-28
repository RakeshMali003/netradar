import { db, safeJsonParse } from './db.ts';

export interface TowerRecord {
  id: string;
  name: string;
  type: 'cellular';
  operator?: string;
  cellId?: string;
  mcc?: number;
  mnc?: number;
  lac?: number;
  generation?: string;
  signalDbm: number | null;
  signalMeasured: boolean;
  frequency?: string;
  band?: string;
  lat: number;
  lng: number;
  coverageRadius: number;
  confidence: number;
  source: 'opencellid' | 'osm-overpass';
  directDetection: false;
  measurementKind: 'estimated';
  locationEstimated: boolean;
  observedAt: number;
  samples?: number;
}

export interface TowerProviderStatus {
  provider: 'opencellid' | 'osm-overpass' | 'osm-wifi' | 'wigle';
  status: 'ok' | 'unconfigured' | 'empty' | 'error';
  message: string;
  count: number;
  cached?: boolean;
}

export interface WifiDbRecord {
  id: string;
  name: string;
  type: 'wifi';
  bssid?: string;
  operator?: string;
  signalDbm: number | null;
  signalMeasured: boolean;
  frequency?: string;
  frequencyMhz?: number;
  band?: string;
  channel?: number;
  security?: string;
  lat: number;
  lng: number;
  coverageRadius: number;
  confidence: number;
  source: 'osm-wifi' | 'wigle';
  directDetection: false;
  measurementKind: 'estimated';
  locationEstimated: false;
  observedAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const memoryCache = new Map<string, { payload: unknown; fetchedAt: number }>();
const MAX_MEM_CACHE_SIZE = 500;

const RADIO_GENERATION_MAP: Record<string, string> = {
  GSM: '2G GSM',
  CDMA: '2G/3G CDMA',
  UMTS: '3G UMTS',
  LTE: '4G LTE',
  NR: '5G NR',
};

const INDIA_MNC_OPERATORS: Record<string, string> = {
  // Jio
  '405:840': 'Jio', '405:854': 'Jio', '405:855': 'Jio', '405:856': 'Jio',
  '405:857': 'Jio', '405:858': 'Jio', '405:859': 'Jio', '405:860': 'Jio',
  '405:861': 'Jio', '405:862': 'Jio', '405:863': 'Jio', '405:864': 'Jio',
  '405:865': 'Jio', '405:866': 'Jio', '405:867': 'Jio', '405:868': 'Jio',
  '405:869': 'Jio', '405:870': 'Jio', '405:871': 'Jio', '405:872': 'Jio',
  '405:873': 'Jio', '405:874': 'Jio',
  // Airtel
  '404:02': 'Airtel', '404:03': 'Airtel', '404:10': 'Airtel', '404:16': 'Airtel',
  '404:31': 'Airtel', '404:40': 'Airtel', '404:45': 'Airtel', '404:49': 'Airtel',
  '404:70': 'Airtel', '404:90': 'Airtel', '404:92': 'Airtel', '404:93': 'Airtel',
  '404:94': 'Airtel', '404:95': 'Airtel', '404:96': 'Airtel', '404:97': 'Airtel',
  '404:98': 'Airtel', '405:51': 'Airtel', '405:52': 'Airtel', '405:53': 'Airtel',
  '405:54': 'Airtel', '405:55': 'Airtel', '405:56': 'Airtel',
  // Vi (Vodafone Idea)
  '404:01': 'Vi', '404:04': 'Vi', '404:05': 'Vi', '404:07': 'Vi',
  '404:11': 'Vi', '404:12': 'Vi', '404:13': 'Vi', '404:14': 'Vi',
  '404:15': 'Vi', '404:19': 'Vi', '404:20': 'Vi', '404:22': 'Vi',
  '404:24': 'Vi', '404:27': 'Vi', '404:30': 'Vi', '404:43': 'Vi',
  '404:44': 'Vi', '404:46': 'Vi', '404:56': 'Vi', '404:78': 'Vi',
  '404:82': 'Vi', '404:84': 'Vi', '404:86': 'Vi', '404:88': 'Vi',
  '404:89': 'Vi', '405:70': 'Vi',
  // BSNL
  '404:34': 'BSNL', '404:38': 'BSNL', '404:51': 'BSNL', '404:53': 'BSNL',
  '404:54': 'BSNL', '404:55': 'BSNL', '404:57': 'BSNL', '404:58': 'BSNL',
  '404:59': 'BSNL', '404:62': 'BSNL', '404:64': 'BSNL', '404:66': 'BSNL',
  '404:71': 'BSNL', '404:72': 'BSNL', '404:73': 'BSNL', '404:74': 'BSNL',
  '404:75': 'BSNL', '404:76': 'BSNL', '404:77': 'BSNL', '404:80': 'BSNL',
  '404:81': 'BSNL',
};

function resolveOperator(mcc?: number, mnc?: number): string {
  if (mcc == null || mnc == null) return 'Unknown Operator';
  const padded = `${mcc}:${String(mnc).padStart(2, '0')}`;
  const raw = `${mcc}:${mnc}`;
  return INDIA_MNC_OPERATORS[padded] ?? INDIA_MNC_OPERATORS[raw] ?? `MCC ${mcc} / MNC ${mnc}`;
}

function getCached(cacheKey: string, allowStale = false): unknown | null {
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (allowStale || Date.now() - mem.fetchedAt <= CACHE_TTL_MS) {
      return mem.payload;
    }
  }

  const row = db
    .prepare('SELECT payload_json, fetched_at FROM tower_cache WHERE cache_key = ?')
    .get(cacheKey) as { payload_json: string; fetched_at: number } | undefined;
  if (!row) return null;
  if (!allowStale && Date.now() - row.fetched_at > CACHE_TTL_MS) return null;
  const parsed = safeJsonParse(row.payload_json, null);
  if (parsed != null) {
    if (memoryCache.size >= MAX_MEM_CACHE_SIZE) {
      const firstKey = memoryCache.keys().next().value;
      if (firstKey) memoryCache.delete(firstKey);
    }
    memoryCache.set(cacheKey, { payload: parsed, fetchedAt: row.fetched_at });
  }
  return parsed;
}

function setCache(cacheKey: string, provider: string, payload: unknown): void {
  const now = Date.now();
  if (memoryCache.size >= MAX_MEM_CACHE_SIZE) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(cacheKey, { payload, fetchedAt: now });

  db.prepare(
    `INSERT INTO tower_cache (cache_key, provider, payload_json, fetched_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at`,
  ).run(cacheKey, provider, JSON.stringify(payload), now);
}

export async function lookupSingleCellOpenCellId(
  apiKey: string,
  params: { mcc: number; mnc: number; lac: number; cellId: number; radio?: string },
): Promise<{ lat: number; lng: number; range: number; samples?: number } | null> {
  if (!apiKey) return null;
  const cacheKey = `ocid-cell:${params.mcc}:${params.mnc}:${params.lac}:${params.cellId}`;
  const cached = getCached(cacheKey) as { lat: number; lng: number; range: number; samples?: number } | null;
  if (cached) return cached;

  try {
    const url = new URL('https://opencellid.org/cell/get');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('mcc', String(params.mcc));
    url.searchParams.set('mnc', String(params.mnc));
    url.searchParams.set('lac', String(params.lac));
    url.searchParams.set('cellid', String(params.cellId));
    if (params.radio) url.searchParams.set('radio', params.radio);
    url.searchParams.set('format', 'json');

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      lat?: number;
      lon?: number;
      range?: number;
      samples?: number;
      error?: string;
    };
    if (typeof data.lat === 'number' && typeof data.lon === 'number' && !data.error) {
      const result = {
        lat: data.lat,
        lng: data.lon,
        range: typeof data.range === 'number' && data.range > 0 ? data.range : 1000,
        samples: data.samples,
      };
      setCache(cacheKey, 'opencellid', result);
      return result;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchOpenCellIdArea(
  apiKey: string | null,
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<{ towers: TowerRecord[]; status: TowerProviderStatus }> {
  if (!apiKey) {
    return {
      towers: [],
      status: {
        provider: 'opencellid',
        status: 'unconfigured',
        message:
          'OpenCellID API key not configured. Add your free key from opencellid.org in Settings or OPENCELLID_API_KEY in .env.',
        count: 0,
      },
    };
  }

  // OpenCellID free getInArea enforces max ~4 sq km bounding box (~0.018 deg span).
  const clampedMeters = Math.min(Math.max(radiusMeters, 300), 1000);
  const latDelta = clampedMeters / 111320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const lngDelta = clampedMeters / (111320 * cosLat);

  const minLat = (lat - latDelta).toFixed(5);
  const minLng = (lng - lngDelta).toFixed(5);
  const maxLat = (lat + latDelta).toFixed(5);
  const maxLng = (lng + lngDelta).toFixed(5);
  const bbox = `${minLat},${minLng},${maxLat},${maxLng}`;

  const cacheKey = `ocid-area:${lat.toFixed(3)}:${lng.toFixed(3)}:${clampedMeters}`;
  const cached = getCached(cacheKey) as TowerRecord[] | null;
  if (cached) {
    return {
      towers: cached,
      status: {
        provider: 'opencellid',
        status: cached.length > 0 ? 'ok' : 'empty',
        message:
          cached.length > 0
            ? `Loaded ${cached.length} OpenCellID towers (cached)`
            : 'No OpenCellID towers found in this area',
        count: cached.length,
        cached: true,
      },
    };
  }

  try {
    const url = new URL('https://opencellid.org/cell/getInArea');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('BBOX', bbox);
    url.searchParams.set('limit', '50');
    url.searchParams.set('format', 'json');

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
    const data = (await res.json()) as {
      cells?: Array<{
        lat: number;
        lon: number;
        mcc: number;
        mnc: number;
        lac: number;
        cellid: number;
        radio?: string;
        range?: number;
        samples?: number;
        averageSignalStrength?: number;
      }>;
      error?: string;
      code?: number;
    };

    if (!res.ok || data.error) {
      return {
        towers: [],
        status: {
          provider: 'opencellid',
          status: 'error',
          message: `OpenCellID API error: ${data.error || `HTTP ${res.status}`}`,
          count: 0,
        },
      };
    }

    const cells = Array.isArray(data.cells) ? data.cells : [];
    const now = Date.now();
    const towers: TowerRecord[] = cells.map((c) => {
      const radio = (c.radio || 'LTE').toUpperCase();
      const gen = RADIO_GENERATION_MAP[radio] || radio;
      const rangeM = typeof c.range === 'number' && c.range > 50 ? Math.min(c.range, 5000) : 800;
      const avgSig =
        typeof c.averageSignalStrength === 'number' && c.averageSignalStrength < 0 && c.averageSignalStrength > -140
          ? c.averageSignalStrength
          : null;
      return {
        id: `ocid-${c.mcc}-${c.mnc}-${c.lac}-${c.cellid}`,
        name: `Cell ${c.cellid} (${gen})`,
        type: 'cellular',
        operator: resolveOperator(c.mcc, c.mnc),
        cellId: String(c.cellid),
        mcc: c.mcc,
        mnc: c.mnc,
        lac: c.lac,
        generation: gen,
        signalDbm: avgSig,
        signalMeasured: false, // Historical crowd-sourced average, not live local RF measurement
        band: radio,
        lat: c.lat,
        lng: c.lon,
        coverageRadius: rangeM,
        confidence: Math.min(0.95, 0.4 + Math.min(20, c.samples ?? 1) * 0.025),
        source: 'opencellid',
        directDetection: false,
        measurementKind: 'estimated',
        locationEstimated: false, // Tower coordinates from OpenCellID DB
        observedAt: now,
        samples: c.samples,
      };
    });

    setCache(cacheKey, 'opencellid', towers);

    return {
      towers,
      status: {
        provider: 'opencellid',
        status: towers.length > 0 ? 'ok' : 'empty',
        message:
          towers.length > 0
            ? `Fetched ${towers.length} cellular towers from OpenCellID`
            : 'OpenCellID returned 0 towers in this bounding box',
        count: towers.length,
      },
    };
  } catch (err) {
    return {
      towers: [],
      status: {
        provider: 'opencellid',
        status: 'error',
        message: `OpenCellID request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
        count: 0,
      },
    };
  }
}

export async function fetchOsmOverpassTowers(
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<{ towers: TowerRecord[]; status: TowerProviderStatus }> {
  const clampedRadius = Math.min(Math.max(Math.round(radiusMeters), 300), 5000);
  const cacheKey = `osm-towers:${lat.toFixed(3)}:${lng.toFixed(3)}:${clampedRadius}`;
  const cached = getCached(cacheKey) as TowerRecord[] | null;
  if (cached) {
    return {
      towers: cached,
      status: {
        provider: 'osm-overpass',
        status: cached.length > 0 ? 'ok' : 'empty',
        message:
          cached.length > 0
            ? `Loaded ${cached.length} mapped telecom masts from OpenStreetMap (cached)`
            : 'No telecom masts mapped in OpenStreetMap within this radius',
        count: cached.length,
        cached: true,
      },
    };
  }

  const query = `
[out:json][timeout:12];
(
  node["man_made"="mast"]["tower:type"="communication"](around:${clampedRadius},${lat},${lng});
  node["man_made"="tower"]["tower:type"="communication"](around:${clampedRadius},${lat},${lng});
  node["communication:mobile_phone"="yes"](around:${clampedRadius},${lat},${lng});
  way["man_made"="mast"]["tower:type"="communication"](around:${clampedRadius},${lat},${lng});
  way["communication:mobile_phone"="yes"](around:${clampedRadius},${lat},${lng});
);
out center 40;
`;

  const endpoints = [
    { url: 'https://overpass.kumi.systems/api/interpreter', timeoutMs: 7000 },
    { url: 'https://overpass-api.de/api/interpreter', timeoutMs: 5000 },
  ];

  let lastError = 'Overpass API unavailable';

  for (const { url: endpoint, timeoutMs } of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'NetRadar/1.0 (Wireless Coverage Analyzer)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${new URL(endpoint).hostname}`;
        continue;
      }

      const data = (await res.json()) as {
        elements?: Array<{
          type: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };

      const elements = Array.isArray(data.elements) ? data.elements : [];
      const now = Date.now();
      const towers: TowerRecord[] = [];
      const seen = new Set<string>();

      for (const el of elements) {
        const elLat = el.lat ?? el.center?.lat;
        const elLng = el.lon ?? el.center?.lon;
        if (typeof elLat !== 'number' || typeof elLng !== 'number') continue;
        const id = `osm-${el.type}-${el.id}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const tags = el.tags ?? {};
        const operator = tags.operator || tags.brand || undefined;
        const name = tags.name || (operator ? `${operator} Telecom Mast` : `OSM Telecom Mast #${el.id}`);

        towers.push({
          id,
          name,
          type: 'cellular',
          operator,
          cellId: `OSM-${el.id}`,
          generation: tags['communication:mobile_phone'] === 'yes' ? 'Cellular Mast' : 'Comm Tower',
          signalDbm: null,
          signalMeasured: false,
          band: tags.frequency || tags['tower:construction'] || undefined,
          lat: elLat,
          lng: elLng,
          coverageRadius: 750, // Typical urban/suburban macrocell estimation
          confidence: 0.5,
          source: 'osm-overpass',
          directDetection: false,
          measurementKind: 'estimated',
          locationEstimated: false,
          observedAt: now,
        });
      }

      setCache(cacheKey, 'osm-overpass', towers);

      return {
        towers,
        status: {
          provider: 'osm-overpass',
          status: towers.length > 0 ? 'ok' : 'empty',
          message:
            towers.length > 0
              ? `Found ${towers.length} mapped telecom masts in OpenStreetMap`
              : 'No telecom masts mapped in OpenStreetMap within this radius',
          count: towers.length,
        },
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  const staleCached = getCached(cacheKey, true) as TowerRecord[] | null;
  if (staleCached && staleCached.length > 0) {
    return {
      towers: staleCached,
      status: {
        provider: 'osm-overpass',
        status: 'ok',
        message: `Using ${staleCached.length} previously cached OSM tower(s) (${lastError})`,
        count: staleCached.length,
        cached: true,
      },
    };
  }

  return {
    towers: [],
    status: {
      provider: 'osm-overpass',
      status: 'error',
      message: `OSM Overpass lookup failed: ${lastError}`,
      count: 0,
    },
  };
}

export async function fetchOsmWifiHotspots(
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<{ wifiHotspots: WifiDbRecord[]; status: TowerProviderStatus }> {
  const clampedRadius = Math.min(Math.max(Math.round(radiusMeters), 300), 3000);
  const cacheKey = `osm-wifi:${lat.toFixed(3)}:${lng.toFixed(3)}:${clampedRadius}`;
  const cached = getCached(cacheKey) as WifiDbRecord[] | null;
  if (cached) {
    return {
      wifiHotspots: cached,
      status: {
        provider: 'osm-wifi',
        status: cached.length > 0 ? 'ok' : 'empty',
        message:
          cached.length > 0
            ? `Loaded ${cached.length} public Wi-Fi hotspot(s) from OpenStreetMap (cached)`
            : 'No public Wi-Fi hotspots mapped in OpenStreetMap within this radius',
        count: cached.length,
        cached: true,
      },
    };
  }

  const query = `
[out:json][timeout:12];
(
  node["internet_access"="wlan"](around:${clampedRadius},${lat},${lng});
  node["internet_access"="yes"](around:${clampedRadius},${lat},${lng});
  node["amenity"="wifi"](around:${clampedRadius},${lat},${lng});
  way["internet_access"="wlan"](around:${clampedRadius},${lat},${lng});
);
out center 40;
`;

  const endpoints = [
    { url: 'https://overpass.kumi.systems/api/interpreter', timeoutMs: 7000 },
    { url: 'https://overpass-api.de/api/interpreter', timeoutMs: 5000 },
  ];

  let lastError = 'Overpass Wi-Fi query unavailable';

  for (const { url: endpoint, timeoutMs } of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'NetRadar/1.0 (Wireless Coverage Analyzer)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${new URL(endpoint).hostname}`;
        continue;
      }

      const data = (await res.json()) as {
        elements?: Array<{
          type: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };

      const elements = Array.isArray(data.elements) ? data.elements : [];
      const now = Date.now();
      const wifiHotspots: WifiDbRecord[] = [];
      const seen = new Set<string>();

      for (const el of elements) {
        const elLat = el.lat ?? el.center?.lat;
        const elLng = el.lon ?? el.center?.lon;
        if (typeof elLat !== 'number' || typeof elLng !== 'number') continue;
        const id = `osm-wifi-${el.type}-${el.id}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const tags = el.tags ?? {};
        const ssid = tags['internet_access:ssid'] || tags.name || tags.operator || `Public Wi-Fi #${el.id}`;
        const fee = tags['internet_access:fee'];
        const security = fee === 'no' ? 'Public / Free WLAN' : fee ? `WLAN (Fee: ${fee})` : 'Public WLAN';

        wifiHotspots.push({
          id,
          name: ssid,
          type: 'wifi',
          operator: tags.operator || tags.brand || undefined,
          signalDbm: null,
          signalMeasured: false,
          band: '2.4 / 5 GHz',
          security,
          lat: elLat,
          lng: elLng,
          coverageRadius: 60,
          confidence: 0.55,
          source: 'osm-wifi',
          directDetection: false,
          measurementKind: 'estimated',
          locationEstimated: false,
          observedAt: now,
        });
      }

      setCache(cacheKey, 'osm-wifi', wifiHotspots);

      return {
        wifiHotspots,
        status: {
          provider: 'osm-wifi',
          status: wifiHotspots.length > 0 ? 'ok' : 'empty',
          message:
            wifiHotspots.length > 0
              ? `Found ${wifiHotspots.length} public Wi-Fi access point(s) in OpenStreetMap`
              : 'No public Wi-Fi access points mapped in OpenStreetMap here',
          count: wifiHotspots.length,
        },
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  const stale = getCached(cacheKey, true) as WifiDbRecord[] | null;
  if (stale && stale.length > 0) {
    return {
      wifiHotspots: stale,
      status: {
        provider: 'osm-wifi',
        status: 'ok',
        message: `Using ${stale.length} cached OSM Wi-Fi record(s) (${lastError})`,
        count: stale.length,
        cached: true,
      },
    };
  }

  return {
    wifiHotspots: [],
    status: {
      provider: 'osm-wifi',
      status: 'error',
      message: `OSM public Wi-Fi lookup failed: ${lastError}`,
      count: 0,
    },
  };
}

export async function fetchWigleWifiArea(
  apiToken: string | null,
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<{ wifiHotspots: WifiDbRecord[]; status: TowerProviderStatus }> {
  if (!apiToken) {
    return {
      wifiHotspots: [],
      status: {
        provider: 'wigle',
        status: 'unconfigured',
        message:
          'WiGLE API token not configured. Add WIGLE_API_TOKEN in Settings or .env to query crowdsourced Wi-Fi APs across India.',
        count: 0,
      },
    };
  }

  const clampedMeters = Math.min(Math.max(radiusMeters, 300), 1500);
  const latDelta = clampedMeters / 111320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const lngDelta = clampedMeters / (111320 * cosLat);

  const cacheKey = `wigle:${lat.toFixed(3)}:${lng.toFixed(3)}:${clampedMeters}`;
  const cached = getCached(cacheKey) as WifiDbRecord[] | null;
  if (cached) {
    return {
      wifiHotspots: cached,
      status: {
        provider: 'wigle',
        status: cached.length > 0 ? 'ok' : 'empty',
        message:
          cached.length > 0
            ? `Loaded ${cached.length} WiGLE Wi-Fi AP(s) (cached)`
            : 'No WiGLE Wi-Fi records in this area',
        count: cached.length,
        cached: true,
      },
    };
  }

  try {
    const url = new URL('https://api.wigle.net/api/v2/network/search');
    url.searchParams.set('latrange1', (lat - latDelta).toFixed(5));
    url.searchParams.set('latrange2', (lat + latDelta).toFixed(5));
    url.searchParams.set('longrange1', (lng - lngDelta).toFixed(5));
    url.searchParams.set('longrange2', (lng + lngDelta).toFixed(5));
    url.searchParams.set('resultsPerPage', '50');

    let authHeader = apiToken.trim();
    if (authHeader.toLowerCase().startsWith('basic ')) {
      authHeader = authHeader.slice(6).trim();
    }
    if (authHeader.includes(':')) {
      authHeader = Buffer.from(authHeader, 'utf-8').toString('base64');
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });

    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      results?: Array<{
        netid?: string;
        ssid?: string;
        trilat?: number;
        trilong?: number;
        channel?: number;
        encryption?: string;
        lasttime?: string;
      }>;
    };

    if (!res.ok || data.success === false) {
      return {
        wifiHotspots: [],
        status: {
          provider: 'wigle',
          status: 'error',
          message: `WiGLE API error: ${data.message || `HTTP ${res.status}`}`,
          count: 0,
        },
      };
    }

    const results = Array.isArray(data.results) ? data.results : [];
    const now = Date.now();
    const wifiHotspots: WifiDbRecord[] = results
      .filter((r) => typeof r.trilat === 'number' && typeof r.trilong === 'number')
      .map((r) => ({
        id: `wigle-${(r.netid || `${r.trilat}-${r.trilong}`).toUpperCase()}`,
        name: r.ssid?.trim() || '<Hidden SSID>',
        type: 'wifi',
        bssid: r.netid?.toUpperCase(),
        signalDbm: null,
        signalMeasured: false,
        channel: typeof r.channel === 'number' && r.channel > 0 ? r.channel : undefined,
        band: typeof r.channel === 'number' && r.channel > 14 ? '5 GHz' : '2.4 GHz',
        security: r.encryption || undefined,
        lat: r.trilat as number,
        lng: r.trilong as number,
        coverageRadius: 65,
        confidence: 0.7,
        source: 'wigle',
        directDetection: false,
        measurementKind: 'estimated',
        locationEstimated: false,
        observedAt: r.lasttime ? Date.parse(r.lasttime) || now : now,
      }));

    setCache(cacheKey, 'wigle', wifiHotspots);

    return {
      wifiHotspots,
      status: {
        provider: 'wigle',
        status: wifiHotspots.length > 0 ? 'ok' : 'empty',
        message:
          wifiHotspots.length > 0
            ? `Fetched ${wifiHotspots.length} Wi-Fi AP(s) from WiGLE`
            : 'WiGLE returned 0 Wi-Fi APs in this bounding box',
        count: wifiHotspots.length,
      },
    };
  } catch (err) {
    return {
      wifiHotspots: [],
      status: {
        provider: 'wigle',
        status: 'error',
        message: `WiGLE request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
        count: 0,
      },
    };
  }
}
