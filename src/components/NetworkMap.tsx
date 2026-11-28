import { memo, useEffect, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { MapPin, Navigation } from 'lucide-react';
import type { NetworkObservation, OverlapZone, UserLocation } from '@/types';
import { buildCoveragePolygon, extractLatLngRings } from '@/lib/geo';
import { NETWORK_TYPE_META, SOURCE_CLASSIFICATION_META, SOURCE_META } from '@/lib/constants';

interface Props {
  userLocation: UserLocation | null;
  radius: number;
  networks: NetworkObservation[];
  zones: OverlapZone[];
  polygons?: Record<string, import('@/lib/geo').PolyFeature | null>;
  visibleTypes: Set<string>;
  visibleNetIds: Set<string>;
  showOverlaps: boolean;
  showHeatmap: boolean;
  mapTheme: 'osm' | 'dark';
  selectedNetId: string | null;
  onSelectNet: (id: string | null) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onRequestGps: () => void;
}

function signalQualityColor(net: NetworkObservation): string {
  if (net.signalDbm == null || !Number.isFinite(net.signalDbm)) return '#6b7280';
  if (net.signalDbm >= -67) return '#22c55e';
  if (net.signalDbm >= -78) return '#eab308';
  if (net.signalDbm >= -95) return '#f97316';
  return '#6b7280';
}

function makeNetworkIcon(type: string, isEstimated: boolean, isSelected: boolean): L.DivIcon {
  const colors: Record<string, string> = {
    wifi: '#22d3ee',
    hotspot: '#f59e0b',
    bluetooth: '#a78bfa',
    cellular: '#34d399',
  };
  const labels: Record<string, string> = {
    wifi: 'W',
    hotspot: 'H',
    bluetooth: 'B',
    cellular: 'C',
  };
  const c = colors[type] || '#22d3ee';
  const borderStyle = isEstimated ? 'dashed' : 'solid';
  const ring = isSelected ? 'box-shadow:0 0 0 3px #ffffff, 0 0 12px ' + c + ';' : 'box-shadow:0 2px 6px rgba(0,0,0,0.6);';

  return L.divIcon({
    className: '',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0b1120;border:2px ${borderStyle} ${c};color:${c};display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;font-family:Inter,sans-serif;${ring}">${labels[type] || '?'}</div>`,
  });
}

function MapController({
  userLocation,
  onMapClick,
}: {
  userLocation: UserLocation | null;
  onMapClick?: (lat: number, lng: number) => void;
}) {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => map.invalidateSize(), 150);
    return () => window.clearTimeout(timer);
  }, [map]);

  useEffect(() => {
    if (!userLocation) return;
    const targetZoom = Math.max(map.getZoom(), 15);
    map.setView([userLocation.lat, userLocation.lng], targetZoom, { animate: true });
  }, [userLocation, map]);

  useMapEvents({
    click(e) {
      onMapClick?.(e.latlng.lat, e.latlng.lng);
    },
  });

  return null;
}

// Compute slight visual marker offsets only when multiple observations share identical GPS coordinates
function computeMarkerCoords(networks: NetworkObservation[]): Record<string, [number, number]> {
  const buckets = new Map<string, NetworkObservation[]>();
  for (const n of networks) {
    const key = `${n.lat.toFixed(5)},${n.lng.toFixed(5)}`;
    const arr = buckets.get(key) ?? [];
    arr.push(n);
    buckets.set(key, arr);
  }

  const out: Record<string, [number, number]> = {};
  for (const group of buckets.values()) {
    if (group.length === 1) {
      out[group[0].id] = [group[0].lat, group[0].lng];
      continue;
    }
    group.forEach((net, idx) => {
      const angle = (idx / group.length) * Math.PI * 2;
      const ringRadiusMeters = 8 + Math.floor(idx / 8) * 7;
      const dLat = (ringRadiusMeters * Math.cos(angle)) / 111320;
      const dLng =
        (ringRadiusMeters * Math.sin(angle)) /
        (111320 * Math.max(0.2, Math.cos((net.lat * Math.PI) / 180)));
      out[net.id] = [net.lat + dLat, net.lng + dLng];
    });
  }
  return out;
}

function NetworkMapComponent({
  userLocation,
  radius,
  networks,
  zones,
  polygons,
  visibleTypes,
  visibleNetIds,
  showOverlaps,
  showHeatmap,
  mapTheme,
  selectedNetId,
  onSelectNet,
  onMapClick,
  onRequestGps,
}: Props) {
  const visibleNetworks = useMemo(
    () => networks.filter((n) => visibleTypes.has(n.type) && visibleNetIds.has(n.id)),
    [networks, visibleTypes, visibleNetIds],
  );

  const markerCoords = useMemo(() => computeMarkerCoords(visibleNetworks), [visibleNetworks]);

  const coveragePolygons = useMemo(() => {
    if (!userLocation) return [];
    return visibleNetworks
      .map((net) => {
        const poly = polygons?.[net.id] ?? buildCoveragePolygon(net, userLocation, radius);
        if (!poly) return null;
        return {
          net,
          rings: extractLatLngRings(poly),
        };
      })
      .filter((x): x is { net: NetworkObservation; rings: [number, number][][] } => Boolean(x));
  }, [visibleNetworks, userLocation, radius, polygons]);

  const defaultCenter: [number, number] = userLocation
    ? [userLocation.lat, userLocation.lng]
    : [20.5937, 78.9629];

  return (
    <div className={`relative h-full w-full ${mapTheme === 'dark' ? 'leaflet-dark-tiles' : ''}`}>
      <MapContainer
        preferCanvas={true}
        center={defaultCenter}
        zoom={userLocation ? 15 : 4}
        maxZoom={19}
        className="h-full w-full"
        zoomControl={true}
        attributionControl={true}
      >
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        />

        <MapController userLocation={userLocation} onMapClick={onMapClick} />

        {/* User GPS / Analysis Reference Circle */}
        {userLocation && (
          <>
            {userLocation.accuracy != null && userLocation.accuracy > 0 && (
              <Circle
                center={[userLocation.lat, userLocation.lng]}
                radius={userLocation.accuracy}
                pathOptions={{
                  color: '#60a5fa',
                  fillColor: '#60a5fa',
                  fillOpacity: 0.12,
                  weight: 1,
                }}
              />
            )}
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={radius}
              pathOptions={{
                color: '#3b82f6',
                fillColor: '#3b82f6',
                fillOpacity: 0.04,
                weight: 1.5,
                dashArray: '6 6',
              }}
            />
            <CircleMarker
              center={[userLocation.lat, userLocation.lng]}
              radius={8}
              pathOptions={{
                color: '#ffffff',
                fillColor: '#3b82f6',
                fillOpacity: 1,
                weight: 2.5,
              }}
            >
              <Tooltip direction="top">
                <div className="text-xs">
                  <div className="font-semibold text-blue-300">
                    {userLocation.source === 'gps'
                      ? 'Your GPS Location'
                      : userLocation.source === 'android'
                        ? 'Android Device GPS'
                        : 'Selected Analysis Point'}
                  </div>
                  <div className="font-mono text-slate-300">
                    {userLocation.lat.toFixed(5)}, {userLocation.lng.toFixed(5)}
                  </div>
                  {userLocation.accuracy != null && (
                    <div className="text-slate-400">Accuracy: ±{Math.round(userLocation.accuracy)} m</div>
                  )}
                </div>
              </Tooltip>
            </CircleMarker>
          </>
        )}

        {/* Normal network coverage polygons (colored by signal quality: green/yellow/orange/gray; solid=measured, dashed=estimated) */}
        {coveragePolygons.map(({ net, rings }) => {
          const isSelected = net.id === selectedNetId;
          const isEstimated = net.measurementKind === 'estimated';
          const color = signalQualityColor(net);
          return rings.map((ring, idx) => (
            <Polygon
              key={`cov-${net.id}-${idx}`}
              positions={ring}
              pathOptions={{
                color,
                weight: isSelected ? 2.5 : 1.5,
                fillColor: color,
                fillOpacity: isSelected ? 0.3 : isEstimated ? 0.12 : 0.2,
                dashArray: isEstimated ? '6 5' : undefined,
              }}
              eventHandlers={{
                click: () => onSelectNet(net.id),
              }}
            />
          ));
        })}

        {/* Signal heatmap circles for measured networks */}
        {showHeatmap &&
          visibleNetworks
            .filter((n) => n.signalMeasured && n.signalDbm != null)
            .map((net) => {
              const strength = Math.max(0, Math.min(1, ((net.signalDbm ?? -100) + 110) / 70));
              const r = Math.min(net.coverageRadius, radius) * 0.65;
              const col = strength > 0.66 ? '#22c55e' : strength > 0.33 ? '#eab308' : '#f97316';
              return (
                <Circle
                  key={`heat-${net.id}`}
                  center={[net.lat, net.lng]}
                  radius={r}
                  pathOptions={{
                    color: col,
                    fillColor: col,
                    fillOpacity: 0.18,
                    weight: 0,
                  }}
                />
              );
            })}

        {/* Overlapping coverage zones highlighted in RED */}
        {showOverlaps &&
          zones.map((z) =>
            z.rings.map((ring, idx) => {
              const names = z.networks
                .map((id) => networks.find((n) => n.id === id)?.name)
                .filter(Boolean)
                .join(' + ');
              const isInterference = z.type === 'interference';
              return (
                <Polygon
                  key={`ov-${z.id}-${idx}`}
                  positions={ring}
                  pathOptions={{
                    color: isInterference ? '#dc2626' : '#ef4444',
                    weight: isInterference ? 2.5 : 1.8,
                    fillColor: '#ef4444',
                    fillOpacity: isInterference ? 0.42 : 0.28,
                  }}
                >
                  <Tooltip sticky>
                    <div className="text-xs">
                      <div className="font-semibold text-red-400">
                        {isInterference ? 'Channel Interference Overlap' : 'Geographic Coverage Overlap'}
                      </div>
                      <div className="text-slate-200">{names}</div>
                      <div className="text-slate-400 font-mono">Area: ~{z.area.toLocaleString()} m²</div>
                    </div>
                  </Tooltip>
                </Polygon>
              );
            }),
          )}

        {/* Network observation markers */}
        {visibleNetworks.map((net) => {
          const coords = markerCoords[net.id] ?? [net.lat, net.lng];
          const isEstimated = net.measurementKind === 'estimated';
          const isSelected = net.id === selectedNetId;
          return (
            <Marker
              key={`mk-${net.id}`}
              position={coords}
              icon={makeNetworkIcon(net.type, isEstimated, isSelected)}
              eventHandlers={{
                click: () => onSelectNet(net.id),
              }}
            >
              <Tooltip direction="top" offset={[0, -10]}>
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-white">{net.name}</div>
                  <div className="text-slate-300">
                    {NETWORK_TYPE_META[net.type].label} ·{' '}
                    {net.signalMeasured && net.signalDbm != null ? `${net.signalDbm} dBm` : 'Signal unmeasured'}
                  </div>
                  <div className="text-slate-400">
                    {SOURCE_META[net.source].label} ·{' '}
                    <span className={isEstimated ? 'text-amber-400' : 'text-emerald-400'}>
                      {isEstimated ? 'Estimated' : 'Measured'}
                    </span>
                  </div>
                  {net.sourceCategory && (
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <span className={`font-mono text-[10px] ${SOURCE_CLASSIFICATION_META[net.sourceCategory].text}`}>
                        {net.sourceCategory}
                      </span>
                      {net.observedAt && (
                        <span className="text-[10px] text-slate-500">
                          · {new Date(net.observedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </Tooltip>
            </Marker>
          );
        })}
      </MapContainer>

      {/* Prompt when no GPS or manual location is set yet */}
      {!userLocation && (
        <div className="absolute inset-0 z-[500] pointer-events-none flex items-center justify-center p-4">
          <div className="pointer-events-auto panel p-4 max-w-sm text-center shadow-glow space-y-3">
            <div className="w-10 h-10 rounded-full bg-accent-500/20 text-accent-400 flex items-center justify-center mx-auto">
              <MapPin size={20} />
            </div>
            <div className="text-sm font-semibold text-white">Location Needed for Real Scan</div>
            <p className="text-xs text-slate-400">
              Grant GPS permission to center the OpenStreetMap view on your real coordinates, search a place, or click anywhere on the map.
            </p>
            <button onClick={onRequestGps} className="btn btn-primary w-full text-xs">
              <Navigation size={14} /> Use My Real GPS Location
            </button>
          </div>
        </div>
      )}

      {/* Map legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-[500] panel px-3 py-2 text-[11px] text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#22c55e]" /> Strong
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#eab308]" /> Moderate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#f97316]" /> Weak
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#6b7280]" /> Unknown
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-red-500/80 border border-red-400" /> Overlap (Red)
        </span>
        <span className="text-slate-400 border-l border-ink-700 pl-2">
          W=Wi-Fi · H=Hotspot · B=BT · C=Cell · Solid=Measured · Dashed=Estimated
        </span>
      </div>
    </div>
  );
}

const NetworkMap = memo(NetworkMapComponent);
export default NetworkMap;
