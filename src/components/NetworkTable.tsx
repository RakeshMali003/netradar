import { lazy, memo, Suspense, useMemo, useState } from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown, GitCompare } from 'lucide-react';
import type { AppMode, NetworkObservation, NetworkType, OverlapZone } from '@/types';
import { NETWORK_TYPE_META, SOURCE_CLASSIFICATION_META, SOURCE_META } from '@/lib/constants';

const CompareModal = lazy(() => import('./CompareModal'));

interface Props {
  networks: NetworkObservation[];
  zones: OverlapZone[];
  analysisCenter: { lat: number; lng: number } | null;
  radius: number;
  onSelectNet: (id: string) => void;
  selectedNetId: string | null;
  appMode?: AppMode;
}

type SortKey = 'name' | 'type' | 'operator' | 'signalDbm' | 'distance' | 'coverageRadius';
type SortDir = 'asc' | 'desc';

function NetworkTableComponent({
  networks,
  zones,
  analysisCenter,
  radius,
  onSelectNet,
  selectedNetId,
  appMode = 'india-map',
}: Props) {
  const [sortKey, setSortKey] = useState<SortKey>('signalDbm');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [typeFilter, setTypeFilter] = useState<NetworkType | ''>('');
  const [compareIds, setCompareIds] = useState<Set<string>>(new Set());
  const [compareOpen, setCompareOpen] = useState(false);

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 4) next.add(id);
      return next;
    });
  };

  const comparedNetworks = useMemo(
    () => networks.filter((n) => compareIds.has(n.id)),
    [networks, compareIds],
  );

  const rows = useMemo(() => {
    let r = [...networks];
    if (typeFilter) r = r.filter((n) => n.type === typeFilter);
    r.sort((a, b) => {
      if (sortKey === 'signalDbm') {
        const av = a.signalDbm ?? -999;
        const bv = b.signalDbm ?? -999;
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const av = a[sortKey] as string | number | undefined;
      const bv = b[sortKey] as string | number | undefined;
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      return sortDir === 'asc'
        ? String(av ?? '').localeCompare(String(bv ?? ''))
        : String(bv ?? '').localeCompare(String(av ?? ''));
    });
    return r;
  }, [networks, sortKey, sortDir, typeFilter]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir('desc');
    }
  };

  const Th = ({ k, label, className = '' }: { k: SortKey; label: string; className?: string }) => (
    <th
      className={`px-3 py-2 text-left text-xs font-semibold text-slate-400 uppercase tracking-wider ${className}`}
    >
      <button
        onClick={() => toggleSort(k)}
        className="inline-flex items-center gap-1 hover:text-slate-200"
      >
        {label}
        {sortKey === k ? (
          sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
        ) : (
          <ArrowUpDown size={12} className="text-slate-600" />
        )}
      </button>
    </th>
  );

  // Mode-aware empty state message
  const emptyMessage = appMode === 'india-map'
    ? 'No database records found for this area. Configure WiGLE or OpenCellID in Settings, or try a different location.'
    : 'No real observations detected. Ensure Wi-Fi/Bluetooth are on, permissions are granted, and the Android Companion App is connected.';

  return (
    <div className="panel overflow-hidden">
      <div className="panel-header">
        <span className="text-sm font-semibold text-white">Network Inventory</span>
        <div className="flex items-center gap-2">
          {comparedNetworks.length >= 2 && (
            <button
              onClick={() => setCompareOpen(true)}
              className="btn btn-primary py-1 px-2.5 text-xs"
            >
              <GitCompare size={13} /> Compare ({comparedNetworks.length})
            </button>
          )}
          {compareIds.size > 0 && (
            <button
              onClick={() => setCompareIds(new Set())}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              Clear
            </button>
          )}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as NetworkType | '')}
            className="bg-ink-800 border border-ink-700 rounded-md px-2 py-1 text-xs focus:outline-none focus:border-accent-500"
          >
            <option value="">All types</option>
            {(Object.keys(NETWORK_TYPE_META) as NetworkType[]).map((t) => (
              <option key={t} value={t}>
                {NETWORK_TYPE_META[t].label}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">{rows.length} rows</span>
        </div>
      </div>
      <div className="overflow-x-auto max-h-72 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="bg-ink-850 sticky top-0">
            <tr>
              <th className="px-2 py-2 w-8 text-center text-xs font-semibold text-slate-400" title="Select up to 4 to compare">
                Cmp
              </th>
              <Th k="name" label="Name" />
              <Th k="type" label="Type" />
              <Th k="operator" label="Operator / Ch" />
              <Th k="signalDbm" label="Signal" />
              <Th k="distance" label="Distance" />
              <Th k="coverageRadius" label="Est. Radius" />
              <th className="px-3 py-2 text-left text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Data / Source
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500 text-sm">
                  {emptyMessage}
                </td>
              </tr>
            )}
            {rows.map((n) => {
              // Source category badge
              const catMeta = n.sourceCategory
                ? SOURCE_CLASSIFICATION_META[n.sourceCategory]
                : null;

              return (
                <tr
                  key={n.id}
                  onClick={() => onSelectNet(n.id)}
                  className={`border-t border-ink-700 cursor-pointer transition-colors ${
                    selectedNetId === n.id ? 'bg-accent-500/10' : 'hover:bg-ink-800'
                  }`}
                >
                  <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={compareIds.has(n.id)}
                      onChange={() => toggleCompare(n.id)}
                      disabled={!compareIds.has(n.id) && compareIds.size >= 4}
                      className="accent-cyan-400 cursor-pointer"
                      title="Select for comparison (max 4)"
                    />
                  </td>
                  <td className="px-3 py-2 text-slate-200">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: n.color }}
                      />
                      <span className="truncate max-w-[160px]">{n.name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className="chip"
                      style={{
                        backgroundColor: `${NETWORK_TYPE_META[n.type].color}22`,
                        color: NETWORK_TYPE_META[n.type].color,
                      }}
                    >
                      {NETWORK_TYPE_META[n.type].label}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-400 text-xs">
                    {n.operator ?? (n.channel != null ? `Ch ${n.channel} (${n.band ?? ''})` : '—')}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-300 text-xs">
                    {n.signalMeasured && n.signalDbm != null ? (
                      `${n.signalDbm} dBm`
                    ) : n.signalDbm != null ? (
                      <span className="text-slate-500" title="Historical database average">
                        ~{n.signalDbm} dBm
                      </span>
                    ) : (
                      <span className="text-slate-500">Unmeasured</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400 text-xs">{n.distance} m</td>
                  <td className="px-3 py-2 font-mono text-slate-400 text-xs">{n.coverageRadius} m</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`chip text-[10px] ${
                            n.measurementKind === 'measured'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {n.measurementKind === 'measured' ? 'Measured' : 'Estimated'}
                        </span>
                        <span className="text-[10px] text-slate-500 truncate max-w-[110px]">
                          {SOURCE_META[n.source].label}
                        </span>
                      </div>
                      {catMeta && (
                        <span
                          className={`chip text-[9px] ${catMeta.bg} ${catMeta.text} border ${catMeta.border} w-fit`}
                          title={catMeta.description}
                        >
                          {n.sourceCategory}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {compareOpen && (
        <Suspense fallback={null}>
          <CompareModal
            open={compareOpen}
            networks={comparedNetworks}
            zones={zones}
            analysisCenter={analysisCenter}
            radius={radius}
            onClose={() => setCompareOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

const NetworkTable = memo(NetworkTableComponent);
export default NetworkTable;
