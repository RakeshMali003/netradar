import { useMemo } from 'react';
import * as turf from '@turf/turf';
import { X, GitCompare } from 'lucide-react';
import type { NetworkObservation, OverlapZone } from '@/types';
import { NETWORK_TYPE_META, SOURCE_META } from '@/lib/constants';
import { buildCoveragePolygon } from '@/lib/geo';

interface Props {
  open: boolean;
  networks: NetworkObservation[];
  zones: OverlapZone[];
  analysisCenter: { lat: number; lng: number } | null;
  radius: number;
  onClose: () => void;
}

export default function CompareModal({
  open,
  networks,
  zones,
  analysisCenter,
  radius,
  onClose,
}: Props) {
  const areaById = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const n of networks) {
      if (!analysisCenter) {
        map[n.id] = null;
        continue;
      }
      const poly = buildCoveragePolygon(n, analysisCenter, radius);
      map[n.id] = poly ? Math.round(turf.area(poly)) : null;
    }
    return map;
  }, [networks, analysisCenter, radius]);

  if (!open || networks.length < 2) return null;

  const rows: Array<{ label: string; render: (n: NetworkObservation) => string }> = [
    { label: 'Type', render: (n) => NETWORK_TYPE_META[n.type].label },
    {
      label: 'Signal (dBm)',
      render: (n) =>
        n.signalDbm != null
          ? `${n.signalDbm} dBm${n.signalMeasured ? '' : ' (DB avg)'}`
          : 'Unmeasured',
    },
    { label: 'Signal Quality', render: (n) => n.signalQuality },
    {
      label: 'Measurement',
      render: (n) => (n.measurementKind === 'measured' ? 'Measured RF' : 'Estimated DB'),
    },
    { label: 'Operator', render: (n) => n.operator ?? '—' },
    { label: 'Generation', render: (n) => n.generation ?? '—' },
    {
      label: 'Band / Channel',
      render: (n) =>
        [n.band, n.channel != null ? `Ch ${n.channel}` : null].filter(Boolean).join(' · ') || '—',
    },
    { label: 'Frequency', render: (n) => n.frequency ?? '—' },
    { label: 'Distance', render: (n) => `${n.distance} m` },
    { label: 'Est. Radius', render: (n) => `${n.coverageRadius} m` },
    {
      label: 'Est. Coverage Area',
      render: (n) => (areaById[n.id] != null ? `${areaById[n.id]!.toLocaleString()} m²` : '—'),
    },
    {
      label: 'Overlap Zones',
      render: (n) => String(zones.filter((z) => z.networks.includes(n.id)).length),
    },
    { label: 'Source', render: (n) => SOURCE_META[n.source].label },
    { label: 'Observed At', render: (n) => new Date(n.observedAt).toLocaleTimeString() },
  ];

  return (
    <div className="fixed inset-0 z-[1000] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="panel w-full max-w-4xl max-h-[88vh] flex flex-col shadow-glow">
        <div className="panel-header shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <GitCompare size={16} className="text-accent-400" />
            Network Comparison ({networks.length} selected)
          </div>
          <button onClick={onClose} className="icon-btn">
            <X size={16} />
          </button>
        </div>
        <div className="overflow-auto p-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-ink-700">
                <th className="text-left py-2 pr-4 text-slate-400 font-semibold uppercase tracking-wider w-40">
                  Metric
                </th>
                {networks.map((n) => (
                  <th key={n.id} className="text-left py-2 px-3 text-white font-semibold min-w-[150px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: NETWORK_TYPE_META[n.type].color }}
                      />
                      <span className="truncate">{n.name}</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b border-ink-800/80 hover:bg-ink-800/40">
                  <td className="py-2 pr-4 text-slate-400 font-medium">{r.label}</td>
                  {networks.map((n) => (
                    <td key={`${r.label}-${n.id}`} className="py-2 px-3 text-slate-200 font-mono">
                      {r.render(n)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
