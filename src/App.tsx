import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Radio } from 'lucide-react';
import TopNav from '@/components/TopNav';
import Sidebar from '@/components/Sidebar';
import NetworkMap from '@/components/NetworkMap';
import Dashboard from '@/components/Dashboard';
import NetworkTable from '@/components/NetworkTable';
import DetailPanel from '@/components/DetailPanel';
import IndiaModeBar from '@/components/IndiaModeBar';
import IndiaCoveragePanel from '@/components/IndiaCoveragePanel';

// Lazy-loaded heavy components for code-splitting and faster initial paint
const SignalChart = lazy(() => import('@/components/SignalChart'));
const SettingsModal = lazy(() => import('@/components/SettingsModal'));
import type {
  AppMode,
  BackendHealth,
  BrowserNetworkTelemetry,
  NetworkObservation,
  NetworkType,
  PermissionStateValue,
  RadiusOption,
  RecentScanRecord,
  ScanState,
  SourceClassification,
  SourceDiagnostic,
  UserLocation,
} from '@/types';
import { coveragePercent, detectOverlaps } from '@/lib/geo';
import { haversineDistanceMeters } from '@/lib/constants';
import {
  clearAllScanHistory,
  fetchBackendHealth,
  fetchNearbyTowers,
  fetchObservationsInArea,
  fetchStoredScans,
  getBrowserConnectionTelemetry,
  geocodeIndiaPlace,
  hydrateObservation,
  queryBrowserGeolocationPermission,
  saveOpenCellIdKey,
  scanWebBluetoothDevice,
  triggerHostWifiScan,
} from '@/lib/scanner';

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>('india-map');
  const [databaseEngine, setDatabaseEngine] = useState<string>('sqlite');

  // --- LOCATION SEPARATION ---
  // deviceCurrentLocation: where the physical device (GPS/Android) actually is
  // selectedLocation: what the user is exploring on the map (search / click / quick city)
  // userLocation: alias = selectedLocation (map center & displayed reference)
  const [deviceCurrentLocation, setDeviceCurrentLocation] = useState<UserLocation | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<UserLocation | null>(null);

  // Keep a combined "user location" for map center & reference display
  // Prefer selectedLocation; fall back to deviceCurrentLocation
  const userLocation = selectedLocation ?? deviceCurrentLocation;

  const [gpsPermission, setGpsPermission] = useState<PermissionStateValue>('unknown');
  const [radius, setRadius] = useState<RadiusOption>(1000);
  const [customRadius, setCustomRadius] = useState('');
  const [networks, setNetworks] = useState<NetworkObservation[]>([]);
  const [scan, setScan] = useState<ScanState>({
    status: 'idle',
    lastUpdated: null,
    message: 'Ready to scan',
  });
  const [visibleTypes, setVisibleTypes] = useState<Set<NetworkType>>(
    new Set(['wifi', 'hotspot', 'bluetooth', 'cellular']),
  );
  const [visibleNetIds, setVisibleNetIds] = useState<Set<string>>(new Set());
  const [showOverlaps, setShowOverlaps] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [mapTheme, setMapTheme] = useState<'osm' | 'dark'>('osm');
  const [enableHostWifiScan, setEnableHostWifiScan] = useState(true);
  const [minSignal, setMinSignal] = useState(-120);
  const [operatorFilter, setOperatorFilter] = useState('');
  const [selectedNetId, setSelectedNetId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [scanIntervalSec, setScanIntervalSec] = useState(15);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [diagnostics, setDiagnostics] = useState<SourceDiagnostic[]>([]);
  const [scanErrors, setScanErrors] = useState<string[]>([]);
  const [browserNet, setBrowserNet] = useState<BrowserNetworkTelemetry>(() =>
    getBrowserConnectionTelemetry(),
  );

  // Refs for async callbacks to get latest values without stale closures
  const deviceLocationRef = useRef<UserLocation | null>(null);
  deviceLocationRef.current = deviceCurrentLocation;
  const selectedLocationRef = useRef<UserLocation | null>(null);
  selectedLocationRef.current = selectedLocation;

  const scanAbortRef = useRef<AbortController | null>(null);
  const mapClickTimerRef = useRef<number | null>(null);

  const mergeVisibleIds = useCallback((nextNets: NetworkObservation[]) => {
    setVisibleNetIds((prev) => {
      if (prev.size === 0) return new Set(nextNets.map((n) => n.id));
      const next = new Set(prev);
      for (const n of nextNets) {
        if (!prev.has(n.id)) next.add(n.id);
      }
      return next;
    });
  }, []);

  // -----------------------------------------------------------------------
  // Run real multi-source scan in parallel with active request cancellation
  //
  // KEY LOGIC:
  //   - DB queries (WiGLE, OpenCellID, stored obs) → use dbQueryLoc (selected map location)
  //   - Live host scan (PC Wi-Fi, host adapter)    → use liveQueryLoc (device GPS location)
  //   - Live scan NEVER placed at a remote selected location
  // -----------------------------------------------------------------------
  const runScan = useCallback(
    async (overrideSelectedLoc?: UserLocation) => {
      // The DB query location is whatever we're exploring on the map
      const dbQueryLoc = overrideSelectedLoc ?? selectedLocationRef.current;
      // The live scan location is the physical device location (GPS/Android), NOT the map selection
      const liveQueryLoc = deviceLocationRef.current;

      setScan({ status: 'scanning', lastUpdated: null, message: 'Scanning real wireless sources…' });
      setBrowserNet(getBrowserConnectionTelemetry());

      // Cancel any previous in-flight scan
      scanAbortRef.current?.abort();
      const abortCtrl = new AbortController();
      scanAbortRef.current = abortCtrl;
      const signal = abortCtrl.signal;

      const nextDiagnostics: SourceDiagnostic[] = [];
      const nextErrors: string[] = [];
      let mergedObservations: NetworkObservation[] = [];

      try {
        const healthData = await fetchBackendHealth();
        if (signal.aborted) return;
        setHealth(healthData);
        if (healthData?.databaseEngine) setDatabaseEngine(healthData.databaseEngine);

        if (!healthData) {
          nextErrors.push(
            'NetRadar backend (port 3001) is unreachable. Start both frontend and backend with "npm run dev".',
          );
        }

        // Resolve effective DB query location:
        // selectedLocation (map) > Android companion location > last known DB location
        let effectiveDbLoc = dbQueryLoc;
        if (!effectiveDbLoc && healthData?.latestAndroid?.lat != null && healthData.latestAndroid.lng != null) {
          effectiveDbLoc = {
            lat: healthData.latestAndroid.lat,
            lng: healthData.latestAndroid.lng,
            accuracy: healthData.latestAndroid.accuracy ?? undefined,
            source: 'android',
            timestamp: healthData.latestAndroid.scannedAt,
          };
          // This is also the device location if we have no GPS yet
          if (!deviceLocationRef.current) {
            setDeviceCurrentLocation(effectiveDbLoc);
          }
          // And use it as selected location for the map view
          if (!selectedLocationRef.current) {
            setSelectedLocation(effectiveDbLoc);
          }
        } else if (!effectiveDbLoc && healthData?.lastKnownLocation) {
          effectiveDbLoc = {
            lat: healthData.lastKnownLocation.lat,
            lng: healthData.lastKnownLocation.lng,
            accuracy: healthData.lastKnownLocation.accuracy ?? undefined,
            source: 'manual',
            timestamp: Date.now(),
          };
          if (!selectedLocationRef.current) {
            setSelectedLocation(effectiveDbLoc);
          }
        }

        // The reference point for distance calculations is the DB query location
        const refLoc: UserLocation = effectiveDbLoc ?? { lat: 0, lng: 0, source: 'manual' };

        // Determine effective live scan location (device actual position only)
        const effectiveLiveLoc: UserLocation | null = liveQueryLoc ?? (
          // Fall back: if we have Android location, use that for the live scan location
          healthData?.latestAndroid?.lat != null && healthData?.latestAndroid?.lng != null
            ? {
                lat: healthData.latestAndroid.lat,
                lng: healthData.latestAndroid.lng,
                accuracy: healthData.latestAndroid.accuracy ?? undefined,
                source: 'android' as const,
                timestamp: healthData.latestAndroid.scannedAt,
              }
            : null
        );

        // Detect if the selected map location is remote from the physical device
        const isRemoteLocation = Boolean(
          effectiveDbLoc &&
            effectiveLiveLoc &&
            haversineDistanceMeters(
              effectiveDbLoc.lat,
              effectiveDbLoc.lng,
              effectiveLiveLoc.lat,
              effectiveLiveLoc.lng,
            ) > Math.max(radius * 2, 2000),
        );

        // Should we run the host Wi-Fi scan?
        // Only run local host Wi-Fi scan when NOT exploring a remote city (or in local-scan mode)
        // AND never assign a remote selected location to local host scan results!
        const shouldRunHostScan =
          enableHostWifiScan &&
          healthData &&
          !isRemoteLocation &&
          (appMode === 'local-scan' || !effectiveDbLoc || Boolean(effectiveLiveLoc));

        // Execute data queries in parallel
        const [areaResSettled, hostResSettled, storedResSettled, towerResSettled] = await Promise.allSettled([
          // DB observations: use selected map location
          appMode === 'india-map' && healthData && effectiveDbLoc
            ? fetchObservationsInArea(effectiveDbLoc, radius, signal)
            : Promise.resolve(null),
          // Host Wi-Fi: always uses local adapter – pass ONLY physical device location (never remote map selection)
          shouldRunHostScan
            ? triggerHostWifiScan(effectiveLiveLoc, signal)
            : Promise.resolve(null),
          // Stored live scans: only fetch for local / non-remote locations so local scans don't leak into remote cities
          healthData && !isRemoteLocation
            ? fetchStoredScans(effectiveLiveLoc ?? refLoc, signal)
            : Promise.resolve(null),
          // Tower databases: use selected map location (OpenCellID / OSM / WiGLE)
          healthData && effectiveDbLoc
            ? fetchNearbyTowers(effectiveDbLoc, radius, signal)
            : Promise.resolve(null),
        ]);

        if (signal.aborted) return;

        // 1. Process area DB observations (DATABASE source category)
        if (areaResSettled.status === 'fulfilled' && areaResSettled.value) {
          const areaRes = areaResSettled.value;
          if (areaRes.engine) setDatabaseEngine(areaRes.engine);
          mergedObservations = [...areaRes.observations];
          nextDiagnostics.push({
            id: 'area-db',
            label: 'Stored Observations (Area)',
            status: areaRes.observations.length > 0 ? 'ok' : 'empty',
            message: areaRes.observations.length > 0
              ? `${areaRes.observations.length} geotagged observation(s) within ${radius} m (${areaRes.engine})`
              : `No stored observations found within ${radius} m`,
            count: areaRes.observations.length,
            kind: 'measured',
          });
        } else if (areaResSettled.status === 'rejected' && !signal.aborted) {
          nextErrors.push(areaResSettled.reason instanceof Error ? areaResSettled.reason.message : 'Area DB query failed');
        }

        // 2. Process host Wi-Fi scan (LIVE_DEVICE_SCAN – from local PC adapter, NOT placed at remote location)
        if (hostResSettled.status === 'fulfilled' && hostResSettled.value) {
          const hostRes = hostResSettled.value;
          if (Array.isArray(hostRes.observations) && hostRes.observations.length > 0 && !isRemoteLocation) {
            // Host scan results are tagged as LIVE_DEVICE_SCAN and placed at DEVICE location, not selected map location
            const hostRefLoc = effectiveLiveLoc ?? (appMode === 'local-scan' ? refLoc : { lat: 0, lng: 0, source: 'manual' as const });
            const existingIds = new Set(mergedObservations.map((o) => o.id));
            for (const raw of hostRes.observations) {
              const o = hydrateObservation(raw, hostRefLoc, 'LIVE_DEVICE_SCAN');
              if (!existingIds.has(o.id)) {
                mergedObservations.push(o);
                existingIds.add(o.id);
              }
            }
          }
          nextDiagnostics.push({
            id: 'local-wifi',
            label: 'Host Wi-Fi Adapter',
            status: hostRes.insertedCount > 0 ? 'ok' : hostRes.ok ? 'empty' : 'unavailable',
            message: hostRes.error || `Detected ${hostRes.insertedCount} real Wi-Fi BSSID(s) from host adapter`,
            count: hostRes.insertedCount,
            timestamp: hostRes.scannedAt,
            kind: 'measured',
          });
        } else if (enableHostWifiScan && hostResSettled.status === 'rejected' && !signal.aborted) {
          nextDiagnostics.push({
            id: 'local-wifi',
            label: 'Host Wi-Fi Adapter',
            status: 'error',
            message: hostResSettled.reason instanceof Error ? hostResSettled.reason.message : 'Host scan failed',
            count: 0,
            kind: 'measured',
          });
        } else if (!enableHostWifiScan) {
          nextDiagnostics.push({
            id: 'local-wifi',
            label: 'Host Wi-Fi Adapter',
            status: 'unavailable',
            message: 'Disabled in Settings',
            count: 0,
            kind: 'measured',
          });
        }

        // 3. Process stored real observations (Android companion = LIVE_DEVICE_SCAN, others = DATABASE)
        if (storedResSettled.status === 'fulfilled' && storedResSettled.value) {
          const stored = storedResSettled.value;
          const existingIds = new Set(mergedObservations.map((o) => o.id));
          for (const o of stored.observations) {
            if (!existingIds.has(o.id)) {
              mergedObservations.push(o);
              existingIds.add(o.id);
            }
          }
          const androidObsCount = stored.observations.filter((o) => o.source.startsWith('android-')).length;
          const latestAndroidScan = stored.recentScans.find((s) => s.source === 'android-companion');
          nextDiagnostics.push({
            id: 'android-companion',
            label: 'Android Companion',
            status: latestAndroidScan ? (androidObsCount > 0 ? 'ok' : 'empty') : 'unavailable',
            message: latestAndroidScan
              ? `${latestAndroidScan.deviceName} synced ${androidObsCount} live observation(s)`
              : 'No Android Companion sync yet. See Settings for LAN/ADB endpoint.',
            count: androidObsCount,
            timestamp: latestAndroidScan?.scannedAt,
            kind: 'measured',
          });
          if (latestAndroidScan?.errors?.length) {
            for (const e of latestAndroidScan.errors) nextErrors.push(`Android Companion: ${e}`);
          }
        }

        // 4. Process real tower databases (DATABASE source – queried at selected map location)
        if (towerResSettled.status === 'fulfilled' && towerResSettled.value) {
          const towerRes = towerResSettled.value;
          const seenIds = new Set(mergedObservations.map((o) => o.id));
          for (const t of towerRes.towers) {
            if (!seenIds.has(t.id)) {
              mergedObservations.push(t);
              seenIds.add(t.id);
            }
          }
          nextDiagnostics.push(...towerRes.diagnostics);
        } else if (effectiveDbLoc && towerResSettled.status === 'rejected' && !signal.aborted) {
          nextErrors.push(towerResSettled.reason instanceof Error ? towerResSettled.reason.message : 'Tower lookup failed');
        } else if (!effectiveDbLoc) {
          nextDiagnostics.push({
            id: 'towers-pending',
            label: 'Tower Databases',
            status: 'unavailable',
            message: 'Waiting for GPS permission or map location to query OpenCellID & OSM.',
            count: 0,
            kind: 'estimated',
          });
        }

        // Recompute distances from effective DB query location (map center)
        if (effectiveDbLoc) {
          mergedObservations = mergedObservations.map((n) => ({
            ...n,
            distance: haversineDistanceMeters(effectiveDbLoc!.lat, effectiveDbLoc!.lng, n.lat, n.lng),
          }));
        }

        setNetworks(mergedObservations);
        setVisibleNetIds(new Set(mergedObservations.map((n) => n.id)));
        setDiagnostics(nextDiagnostics);
        setScanErrors(nextErrors);

        const now = Date.now();
        setScan({
          status: nextErrors.length > 0 && mergedObservations.length === 0 ? 'error' : 'complete',
          lastUpdated: now,
          message: `${mergedObservations.length} real observation(s)`,
        });
      } catch (err) {
        if (!signal.aborted) {
          const errMsg = err instanceof Error ? err.message : 'Scan failed';
          setScanErrors((prev) => [...prev, errMsg]);
          setScan({
            status: 'error',
            lastUpdated: Date.now(),
            message: errMsg,
          });
        }
      } finally {
        if (signal.aborted) {
          setScan((prev) => (prev.status === 'scanning' ? { ...prev, status: 'idle' } : prev));
        }
      }
    },
    [enableHostWifiScan, radius, appMode],
  );

  // Detect real GPS location with permission – updates DEVICE location, not selected location
  const detectLocation = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setGpsPermission('unsupported');
      return;
    }

    setScan((prev) => ({ ...prev, status: 'scanning', message: 'Requesting GPS location…' }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsPermission('granted');
        const loc: UserLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          source: 'gps',
          timestamp: pos.timestamp,
        };
        // GPS fix → update DEVICE location
        setDeviceCurrentLocation(loc);
        // If no map location is selected yet, also use GPS as the map center
        if (!selectedLocationRef.current) {
          setSelectedLocation(loc);
          runScan(loc);
        } else {
          // Device location updated but keep map centered on selected location
          runScan(selectedLocationRef.current);
        }
      },
      async (err) => {
        const perm = await queryBrowserGeolocationPermission();
        setGpsPermission(err.code === err.PERMISSION_DENIED ? 'denied' : perm);
        setScan((prev) => ({
          status: prev.status === 'scanning' ? 'idle' : prev.status,
          lastUpdated: prev.lastUpdated,
          message: prev.status === 'scanning' ? 'Ready' : prev.message,
        }));
        if (err.code === err.PERMISSION_DENIED) {
          setScanErrors((prev) => [
            ...prev.filter((e) => !e.startsWith('GPS')),
            'GPS location unavailable. You can search any Indian city/PIN or click on the map.',
          ]);
        }
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 30000 },
    );
  }, [runScan]);

  // Initial startup: check permissions, connect WebSocket, run immediate scan
  useEffect(() => {
    queryBrowserGeolocationPermission().then(setGpsPermission);

    // 1. Immediately load real data from backend without waiting for GPS
    fetchBackendHealth().then((h) => {
      if (h) {
        setHealth(h);
        if (h.databaseEngine) setDatabaseEngine(h.databaseEngine);
        if (!selectedLocationRef.current && h.lastKnownLocation) {
          const loc: UserLocation = {
            lat: h.lastKnownLocation.lat,
            lng: h.lastKnownLocation.lng,
            accuracy: h.lastKnownLocation.accuracy ?? undefined,
            source: 'manual',
            timestamp: Date.now(),
          };
          setSelectedLocation(loc);
          runScan(loc);
          return;
        }
      }
      runScan();
    });

    // 2. Check GPS in background if permission is already granted
    navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then((res) => {
      if (res.state === 'granted') {
        detectLocation();
      }
    }).catch(() => {});

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let disposed = false;

    try {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(evt.data as string) as {
            type?: string;
            observations?: Parameters<typeof hydrateObservation>[0][];
            recentScans?: RecentScanRecord[];
          };
          if (msg.type === 'history_cleared') {
            setNetworks([]);
            setVisibleNetIds(new Set());
            setSelectedNetId(null);
            fetchBackendHealth().then(setHealth);
            return;
          }
          if (msg.type === 'scan_ingested' && Array.isArray(msg.observations)) {
            fetchBackendHealth().then(setHealth);
            const latestAndroid = msg.recentScans?.find((s) => s.source === 'android-companion');

            // If Android companion sent location, update device location
            if (latestAndroid?.lat != null && latestAndroid.lng != null) {
              const androidLoc: UserLocation = {
                lat: latestAndroid.lat,
                lng: latestAndroid.lng,
                accuracy: latestAndroid.accuracy ?? undefined,
                source: 'android',
                timestamp: latestAndroid.scannedAt,
              };
              setDeviceCurrentLocation(androidLoc);
              // If no map location selected, also use Android location as map center
              if (!selectedLocationRef.current) {
                setSelectedLocation(androidLoc);
              }
            }

            // If user is currently exploring a remote location (> 2 km away), don't mix local live scans into the remote view
            const sel = selectedLocationRef.current;
            const scanLat = latestAndroid?.lat ?? msg.observations.find((o) => o.lat != null)?.lat ?? null;
            const scanLng = latestAndroid?.lng ?? msg.observations.find((o) => o.lng != null)?.lng ?? null;
            if (sel && scanLat != null && scanLng != null) {
              const dist = haversineDistanceMeters(sel.lat, sel.lng, scanLat, scanLng);
              if (dist > 2000) return;
            }

            // Reference point for distance: device location or selected map location
            const refLoc: UserLocation = deviceLocationRef.current
              ?? selectedLocationRef.current
              ?? (latestAndroid?.lat != null && latestAndroid?.lng != null
                ? { lat: latestAndroid.lat, lng: latestAndroid.lng, source: 'android' as const }
                : { lat: 0, lng: 0, source: 'manual' as const });

            // Determine source category per observation:
            // Android companion scans → LIVE_DEVICE_SCAN; everything else → DATABASE
            const hydrated = msg.observations.map((o) => {
              const isAndroid = typeof o.source === 'string' && o.source.startsWith('android-');
              const cat: SourceClassification = isAndroid ? 'LIVE_DEVICE_SCAN' : 'DATABASE';
              return hydrateObservation(o, refLoc, cat);
            });

            setNetworks((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const merged = [...prev];
              for (const h of hydrated) {
                if (!existingIds.has(h.id)) {
                  merged.push(h);
                  existingIds.add(h.id);
                }
              }
              return merged;
            });
            mergeVisibleIds(hydrated);
            setScan((prev) => ({
              status: prev.status === 'scanning' ? 'complete' : prev.status,
              lastUpdated: Date.now(),
              message: `${hydrated.length} real observation(s)`,
            }));
          }
        } catch {
          // ignore malformed WS frames
        }
      };
    } catch {
      // WS optional if backend not running
    }

    return () => {
      disposed = true;
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-refresh
  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => runScan(), scanIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [autoRefresh, scanIntervalSec, runScan]);

  // Manual place search via Nominatim (OpenStreetMap)
  // This sets SELECTED LOCATION (map exploration), NOT device location
  const searchLocation = useCallback(
    async (q: string) => {
      if (!q.trim()) return;
      // Support direct "lat, lng" entry
      const coordMatch = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
      if (coordMatch) {
        const loc: UserLocation = {
          lat: Number(coordMatch[1]),
          lng: Number(coordMatch[2]),
          source: 'manual',
          timestamp: Date.now(),
        };
        // Clear stale results before loading new location
        setNetworks([]);
        setVisibleNetIds(new Set());
        setSelectedNetId(null);
        setSelectedLocation(loc);
        await runScan(loc);
        return;
      }

      setSearching(true);
      try {
        // Use backend geocoder (cached Nominatim, constrained to India)
        const results = await geocodeIndiaPlace(q);
        if (results.length > 0) {
          const loc: UserLocation = {
            lat: results[0].lat,
            lng: results[0].lng,
            source: 'manual',
            timestamp: Date.now(),
          };
          // Clear stale results before loading new location
          setNetworks([]);
          setVisibleNetIds(new Set());
          setSelectedNetId(null);
          setSelectedLocation(loc);
          await runScan(loc);
        } else {
          setScanErrors((prev) => [
            ...prev.filter((e) => !e.startsWith('Place search')),
            `Place search returned no results for "${q}". Try a different spelling or PIN code.`,
          ]);
        }
      } catch {
        setScanErrors((prev) => [
          ...prev.filter((e) => !e.startsWith('Place search')),
          'Place search failed (backend geocoder unreachable).',
        ]);
      } finally {
        setSearching(false);
      }
    },
    [runScan],
  );

  // India-Map mode: select a place directly (from IndiaModeBar or IndiaCoveragePanel quick-jump)
  // This sets SELECTED LOCATION, NOT device location
  const handleSelectPlace = useCallback(
    (lat: number, lng: number) => {
      const loc: UserLocation = { lat, lng, source: 'manual', timestamp: Date.now() };
      // Clear stale results for the previous location
      setNetworks([]);
      setVisibleNetIds(new Set());
      setSelectedNetId(null);
      setSelectedLocation(loc);
      runScan(loc);
    },
    [runScan],
  );

  // Map click sets SELECTED LOCATION (database exploration point), NOT device location
  const onMapClick = useCallback(
    (lat: number, lng: number) => {
      const loc: UserLocation = { lat, lng, source: 'manual', timestamp: Date.now() };
      setSelectedLocation(loc);
      setNetworks([]);
      setVisibleNetIds(new Set());
      setSelectedNetId(null);
      if (mapClickTimerRef.current) window.clearTimeout(mapClickTimerRef.current);
      mapClickTimerRef.current = window.setTimeout(() => {
        runScan(loc);
      }, 150);
    },
    [runScan],
  );

  const handleScanWebBluetooth = useCallback(async () => {
    // Web Bluetooth always uses device location, not remote selected location
    const loc = deviceLocationRef.current ?? selectedLocationRef.current ?? { lat: 0, lng: 0, source: 'manual' as const };
    const result = await scanWebBluetoothDevice(loc);
    if (!result.ok) {
      setScanErrors((prev) => [
        ...prev.filter((e) => !e.startsWith('Web Bluetooth')),
        `Web Bluetooth: ${result.error}`,
      ]);
      return;
    }
    await runScan(selectedLocationRef.current ?? undefined);
  }, [runScan]);

  // Apply custom radius
  useEffect(() => {
    const v = Number(customRadius);
    if (customRadius && v >= 100 && v <= 10000) {
      setRadius(v);
    }
  }, [customRadius]);

  const toggleType = (t: NetworkType) =>
    setVisibleTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  const toggleNet = (id: string) =>
    setVisibleNetIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Filter networks by measured signal & operator
  const filteredNetworks = useMemo(
    () =>
      networks.filter((n) => {
        const passesSignal =
          !n.signalMeasured || n.signalDbm == null ? minSignal <= -110 : n.signalDbm >= minSignal;
        const passesOp = !operatorFilter || n.operator === operatorFilter;
        return passesSignal && passesOp;
      }),
    [networks, minSignal, operatorFilter],
  );

  // analysisCenter: null when no location yet; components handle null gracefully
  const analysisCenter = useMemo(() => userLocation ?? null, [userLocation]);

  // Fallback center for geo calculations (use 0,0 origin; overlap zones are only shown when location is set)
  const analysisCenterForCalc = useMemo<UserLocation>(
    () => userLocation ?? { lat: 0, lng: 0, source: 'manual' },
    [userLocation],
  );

  const { zones, polygons } = useMemo(
    () =>
      userLocation
        ? detectOverlaps(
            filteredNetworks.filter((n) => visibleTypes.has(n.type) && visibleNetIds.has(n.id)),
            analysisCenterForCalc,
            radius,
          )
        : { polygons: {}, zones: [] },
    [filteredNetworks, visibleTypes, visibleNetIds, userLocation, analysisCenterForCalc, radius],
  );

  const covPct = useMemo(
    () =>
      userLocation
        ? coveragePercent(
            filteredNetworks.filter((n) => visibleTypes.has(n.type) && visibleNetIds.has(n.id)),
            analysisCenterForCalc,
            radius,
            polygons,
          )
        : 0,
    [filteredNetworks, visibleTypes, visibleNetIds, userLocation, analysisCenterForCalc, radius, polygons],
  );

  const operators = useMemo(
    () => Array.from(new Set(networks.map((n) => n.operator).filter(Boolean) as string[])).sort(),
    [networks],
  );

  const selectedNet = selectedNetId ? networks.find((n) => n.id === selectedNetId) ?? null : null;

  const clearHistory = async () => {
    try {
      await clearAllScanHistory();
      setNetworks([]);
      setVisibleNetIds(new Set());
      setSelectedNetId(null);
      setScan({ status: 'idle', lastUpdated: null, message: 'History cleared' });
      fetchBackendHealth().then(setHealth);
    } catch (err) {
      setScanErrors((prev) => [
        ...prev,
        err instanceof Error ? err.message : 'Failed to clear history',
      ]);
    }
  };

  const handleSaveOpenCellIdKey = async (key: string) => {
    await saveOpenCellIdKey(key);
    const updated = await fetchBackendHealth();
    setHealth(updated);
  };

  const handleWigleSaved = async () => {
    const updated = await fetchBackendHealth();
    setHealth(updated);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-ink-950 overflow-hidden">
      <TopNav
        scan={scan}
        onScan={() => runScan()}
        userLocation={userLocation}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSearchLocation={searchLocation}
        searching={searching}
        onDetectLocation={detectLocation}
        health={health}
      />

      {/* India Mode Bar – mode switcher + geocode search */}
      <IndiaModeBar
        mode={appMode}
        onModeChange={(m) => { setAppMode(m); if (userLocation) runScan(userLocation); }}
        onSelectPlace={handleSelectPlace}
      />

      <div className="flex-1 flex overflow-hidden relative">
        {/* Mobile toggle buttons */}
        <div className="lg:hidden absolute top-2 left-2 z-[600] flex gap-2">
          <button onClick={() => setLeftOpen((v) => !v)} className="icon-btn panel">
            <Menu size={16} />
          </button>
        </div>
        <div className="lg:hidden absolute top-2 right-2 z-[600]">
          <button onClick={() => setRightOpen((v) => !v)} className="icon-btn panel">
            <Radio size={16} />
          </button>
        </div>

        {/* Left sidebar – shown in local-scan mode; hidden on india-map (panel takes its place) */}
        {appMode === 'local-scan' && (
          <div
            className={`absolute lg:static inset-y-0 left-0 z-[550] transform transition-transform lg:translate-x-0 ${
              leftOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <Sidebar
              appMode={appMode}
              radius={radius}
              onRadiusChange={setRadius}
              customRadius={customRadius}
              onCustomRadiusChange={setCustomRadius}
              visibleTypes={visibleTypes}
              onToggleType={toggleType}
              visibleNetIds={visibleNetIds}
              onToggleNet={toggleNet}
              networks={networks}
              showOverlaps={showOverlaps}
              onToggleOverlaps={() => setShowOverlaps((v) => !v)}
              showHeatmap={showHeatmap}
              onToggleHeatmap={() => setShowHeatmap((v) => !v)}
              minSignal={minSignal}
              onMinSignalChange={setMinSignal}
              operatorFilter={operatorFilter}
              onOperatorFilterChange={setOperatorFilter}
              operators={operators}
              onSearchLocation={searchLocation}
              searching={searching}
              onDetectLocation={detectLocation}
              onScanWebBluetooth={handleScanWebBluetooth}
              deviceLocation={deviceCurrentLocation}
              selectedLocation={selectedLocation}
            />
          </div>
        )}

        {/* India-Map mode: slim controls sidebar */}
        {appMode === 'india-map' && (
          <div className="hidden lg:block">
            <Sidebar
              appMode={appMode}
              radius={radius}
              onRadiusChange={setRadius}
              customRadius={customRadius}
              onCustomRadiusChange={setCustomRadius}
              visibleTypes={visibleTypes}
              onToggleType={toggleType}
              visibleNetIds={visibleNetIds}
              onToggleNet={toggleNet}
              networks={networks}
              showOverlaps={showOverlaps}
              onToggleOverlaps={() => setShowOverlaps((v) => !v)}
              showHeatmap={showHeatmap}
              onToggleHeatmap={() => setShowHeatmap((v) => !v)}
              minSignal={minSignal}
              onMinSignalChange={setMinSignal}
              operatorFilter={operatorFilter}
              onOperatorFilterChange={setOperatorFilter}
              operators={operators}
              onSearchLocation={searchLocation}
              searching={searching}
              onDetectLocation={detectLocation}
              onScanWebBluetooth={handleScanWebBluetooth}
              deviceLocation={deviceCurrentLocation}
              selectedLocation={selectedLocation}
            />
          </div>
        )}

        {/* Main */}
        <main className="flex-1 flex flex-col overflow-hidden">
          <div className="relative flex-1 min-h-[280px]">
            <NetworkMap
              userLocation={userLocation}
              radius={radius}
              networks={filteredNetworks}
              zones={zones}
              polygons={polygons}
              visibleTypes={visibleTypes}
              visibleNetIds={visibleNetIds}
              showOverlaps={showOverlaps}
              showHeatmap={showHeatmap}
              mapTheme={mapTheme}
              selectedNetId={selectedNetId}
              onSelectNet={setSelectedNetId}
              onMapClick={onMapClick}
              onRequestGps={detectLocation}
            />
            {scan.status === 'scanning' && (
              <div className="absolute inset-0 z-[400] pointer-events-none flex items-center justify-center">
                <div className="panel px-4 py-2.5 flex items-center gap-2 text-sm text-accent-300 shadow-glow">
                  <span className="w-3 h-3 rounded-full bg-accent-400 animate-ping" />
                  {scan.message || 'Scanning real wireless sources…'}
                </div>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-ink-700 bg-ink-950 max-h-[44vh] overflow-y-auto p-3 space-y-3">
            <Dashboard
              networks={filteredNetworks}
              zones={zones}
              coveragePct={covPct}
              diagnostics={diagnostics}
              gpsPermission={gpsPermission}
              lastScanAt={scan.lastUpdated}
              browserNet={browserNet}
              scanErrors={scanErrors}
            />
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <Suspense
                fallback={
                  <div className="panel p-6 text-center text-xs text-slate-500 animate-pulse">
                    Loading signal chart…
                  </div>
                }
              >
                <SignalChart networks={filteredNetworks} />
              </Suspense>
              <NetworkTable
                networks={filteredNetworks}
                zones={zones}
                analysisCenter={analysisCenter}
                radius={radius}
                onSelectNet={setSelectedNetId}
                selectedNetId={selectedNetId}
                appMode={appMode}
              />
            </div>
          </div>
        </main>

        {/* Right: India Coverage Panel (india-map mode) or Detail Panel (local-scan) */}
        {appMode === 'india-map' ? (
          <div className="hidden lg:block">
            <IndiaCoveragePanel
              networks={filteredNetworks}
              zones={zones}
              analysisCenter={analysisCenter}
              radius={radius}
              databaseEngine={databaseEngine}
              onSelectCity={(lat, lng) => handleSelectPlace(lat, lng)}
            />
          </div>
        ) : (
          <div
            className={`absolute lg:static inset-y-0 right-0 z-[550] transform transition-transform lg:translate-x-0 ${
              rightOpen ? 'translate-x-0' : 'translate-x-full'
            }`}
          >
            <DetailPanel
              network={selectedNet}
              overlaps={zones}
              allNetworks={networks}
              analysisCenter={analysisCenter}
              radius={radius}
              onClose={() => setSelectedNetId(null)}
            />
          </div>
        )}

        {(leftOpen || rightOpen) && (
          <div
            className="lg:hidden absolute inset-0 z-[540] bg-black/40"
            onClick={() => {
              setLeftOpen(false);
              setRightOpen(false);
            }}
          />
        )}
      </div>

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            onClearHistory={clearHistory}
            autoRefresh={autoRefresh}
            onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
            scanIntervalSec={scanIntervalSec}
            onScanIntervalChange={setScanIntervalSec}
            mapTheme={mapTheme}
            onMapThemeChange={setMapTheme}
            enableHostWifiScan={enableHostWifiScan}
            onToggleHostWifiScan={() => setEnableHostWifiScan((v) => !v)}
            health={health}
            onSaveOpenCellIdKey={handleSaveOpenCellIdKey}
            onWigleSaved={handleWigleSaved}
          />
        </Suspense>
      )}
    </div>
  );
}
