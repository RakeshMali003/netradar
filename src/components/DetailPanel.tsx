import { useMemo } from 'react';
import * as turf from '@turf/turf';
import { X, MapPin, Radio, Wifi, ShieldCheck, Ruler, Database, Clock } from 'lucide-react';
import type { NetworkObservation, OverlapZone } from '@/types';
import { NETWORK_TYPE_META, SOURCE_CLASSIFICATION_META, SOURCE_META } from '@/lib/constants';
import { buildCoveragePolygon } from '@/lib/geo';

interface Props {
  network: NetworkObservation | null;
  overlaps: OverlapZone[];
  allNetworks: NetworkObservation[];
  analysisCenter: { lat: number; lng: number } | null;
  radius: number;
  onClose: () => void;
}

function qualityBadge(q: string) {
  const map: Record<string, string> = {
    excellent: 'bg-emerald-500/20 text-emerald-400',
    good: 'bg-lime-500/20 text-lime-400',
    fair: 'bg-yellow-500/20 text-yellow-400',
    weak: 'bg-orange-500/20 text-orange-400',
    unknown: 'bg-slate-500/20 text-slate-400',
  };
  return map[q] ?? map.unknown;
}

export default function DetailPanel({
  network,
  overlaps,
  allNetworks,
  analysisCenter,
  radius,
  onClose,
}: Props) {
  const coverageAreaM2 = useMemo(() => {
    if (!network || !analysisCenter) return null;
    const poly = buildCoveragePolygon(network, analysisCenter, radius);
    if (!poly) return null;
    return Math.round(turf.area(poly));
  }, [network, analysisCenter, radius]);

  if (!network) {
    return (
      <aside className="w-full lg:w-80 xl:w-96 shrink-0 border-l border-ink-700 bg-ink-900/75 backdrop-blur-md h-full overflow-y-auto">
        <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
          <Radio size={28} className="text-slate-600 mb-3" />
          <p className="text-sm text-slate-500">
            Select a real observation or tower on the map or table to inspect its signal, source, and overlap zones.
          </p>
        </div>
      </aside>
    );
  }

  const involvedOverlaps = overlaps.filter((z) => z.networks.includes(network.id));

  return (
    <aside className="w-full lg:w-80 xl:w-96 shrink-0 border-l border-ink-700 bg-ink-900/75 backdrop-blur-md h-full overflow-y-auto">
      <div className="panel-header sticky top-0 z-10 bg-ink-900/95 backdrop-blur-md">
        <span className="text-sm font-semibold text-white truncate">{network.name}</span>
        <button onClick={onClose} className="icon-btn">
          <X size={16} />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <div className="flex items-center gap-3">
          <span
            className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
            style={{
              backgroundColor: `${NETWORK_TYPE_META[network.type].color}22`,
              color: NETWORK_TYPE_META[network.type].color,
            }}
          >
            <Wifi size={18} />
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-sm text-slate-200 truncate">{network.name}</div>
            <div className="text-xs text-slate-500">{NETWORK_TYPE_META[network.type].label}</div>
          </div>
          <span className={`chip capitalize ${qualityBadge(network.signalQuality)}`}>
            {network.signalQuality}
          </span>
        </div>

        {/* Measured vs Estimated pill + Source category badge */}
        <div className="flex flex-wrap gap-2">
          <span
            className={`chip ${
              network.measurementKind === 'measured'
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {network.measurementKind === 'measured' ? 'Measured RF Scan' : 'Estimated Tower DB'}
          </span>
          {network.sourceCategory && (() => {
            const cm = SOURCE_CLASSIFICATION_META[network.sourceCategory];
            return (
              <span
                className={`chip ${cm.bg} ${cm.text} border ${cm.border}`}
                title={cm.description}
              >
                {network.sourceCategory}
              </span>
            );
          })()}
          {network.locationEstimated && (
            <span className="chip bg-slate-700/60 text-slate-300">
              Mapped at Observer GPS
            </span>
          )}
        </div>

        {/* Signal meter */}
        <div>
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>{network.signalMeasured ? 'Measured signal strength' : 'Signal strength'}</span>
            <span className="font-mono text-slate-200">
              {network.signalDbm != null
                ? `${network.signalDbm} dBm${network.signalMeasured ? '' : ' (DB avg)'}`
                : 'Not measured'}
            </span>
          </div>
          <div className="h-2 rounded-full bg-ink-700 overflow-hidden">
            <div
              className="h-full transition-all"
              style={{
                width:
                  network.signalDbm != null
                    ? `${Math.max(0, Math.min(100, ((network.signalDbm + 115) / 80) * 100))}%`
                    : '0%',
                backgroundColor: NETWORK_TYPE_META[network.type].color,
              }}
            />
          </div>
        </div>

        {/* Info grid */}
        <div className="grid grid-cols-2 gap-2 text-sm">
          <InfoRow icon={MapPin} label="Distance" value={`${network.distance} m`} />
          <InfoRow icon={Ruler} label="Est. Radius" value={`${network.coverageRadius} m`} />
          {coverageAreaM2 != null && (
            <InfoRow
              icon={Ruler}
              label="Est. Coverage Area"
              value={`${coverageAreaM2.toLocaleString()} m²`}
            />
          )}
          {network.operator && <InfoRow icon={Radio} label="Operator" value={network.operator} />}
          {network.generation && <InfoRow icon={Radio} label="Type / Gen" value={network.generation} />}
          {network.band && <InfoRow icon={Wifi} label="Band" value={network.band} />}
          {network.channel != null && <InfoRow icon={Wifi} label="Channel" value={String(network.channel)} />}
          {network.frequency && <InfoRow icon={Radio} label="Frequency" value={network.frequency} />}
          {network.security && <InfoRow icon={ShieldCheck} label="Security" value={network.security} />}
          {network.bssid && <InfoRow icon={Wifi} label="BSSID" value={network.bssid} mono />}
          {network.bluetoothAddress && (
            <InfoRow icon={Radio} label="BT Address" value={network.bluetoothAddress} mono />
          )}
          {network.cellId && <InfoRow icon={Radio} label="Cell ID" value={network.cellId} mono />}
          {network.lac != null && <InfoRow icon={Radio} label="LAC / TAC" value={String(network.lac)} mono />}
          <InfoRow icon={Database} label="Confidence" value={`${Math.round(network.confidence * 100)}%`} />
        </div>

        <div className="text-xs text-slate-500 font-mono">
          {network.lat.toFixed(5)}, {network.lng.toFixed(5)}
          {network.locationEstimated ? ' (observer coordinate)' : ' (tower coordinate)'}
        </div>

        {/* Source */}
        <div className="panel p-3">
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
            <Database size={13} /> Data Source
          </div>
          <div className="text-sm text-slate-200">{SOURCE_META[network.source].label}</div>
          <div className="text-xs text-slate-500 mt-0.5">{SOURCE_META[network.source].note}</div>
          <div className="flex items-center gap-1 text-xs text-slate-400 mt-2">
            <Clock size={12} />
            {new Date(network.observedAt).toLocaleString()}
          </div>
        </div>

        {/* Overlaps */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">
            Overlap zones ({involvedOverlaps.length})
          </div>
          {involvedOverlaps.length === 0 ? (
            <p className="text-xs text-slate-500">No overlapping coverage with other networks.</p>
          ) : (
            <div className="space-y-2">
              {involvedOverlaps.map((z) => {
                const others = z.networks
                  .filter((id) => id !== network.id)
                  .map((id) => allNetworks.find((n) => n.id === id)?.name)
                  .filter(Boolean);
                return (
                  <div key={z.id} className="panel p-2.5 border-red-500/30">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="chip bg-red-500/20 text-red-400">
                        {z.type === 'interference' ? 'Interference' : 'Coverage overlap'}
                      </span>
                      <span className="text-xs text-slate-400 font-mono">
                        ~{z.area.toLocaleString()} m²
                      </span>
                    </div>
                    <div className="text-xs text-slate-300">
                      {others.length > 0 ? `With: ${others.join(', ')}` : 'Overlap zone'}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
  mono,
}: {
  icon: typeof MapPin;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="panel p-2.5">
      <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-0.5">
        <Icon size={12} /> {label}
      </div>
      <div className={`text-slate-200 text-sm truncate ${mono ? 'font-mono text-xs' : ''}`}>
        {value}
      </div>
    </div>
  );
}
