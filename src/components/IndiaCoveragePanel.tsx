import { memo, useMemo } from 'react';
import { MapPin, Wifi, Radio, Bluetooth, Database, TrendingUp } from 'lucide-react';
import type { NetworkObservation, OverlapZone, UserLocation } from '@/types';
import { NETWORK_TYPE_META } from '@/lib/constants';

interface Props {
  networks: NetworkObservation[];
  zones: OverlapZone[];
  analysisCenter: UserLocation | null;
  radius: number;
  databaseEngine?: string;
  onSelectCity: (lat: number, lng: number, name: string) => void;
}

const INDIA_OPERATORS = ['Jio', 'Airtel', 'Vi', 'BSNL'];
const INDIA_GENERATIONS = ['2G GSM', '3G UMTS', '4G LTE', '5G NR'];

function IndiaCoveragePanelComponent({
  networks,
  zones,
  analysisCenter,
  radius,
  databaseEngine,
  onSelectCity,
}: Props) {
  const stats = useMemo(() => {
    const wifi = networks.filter((n) => n.type === 'wifi' || n.type === 'hotspot');
    const cell = networks.filter((n) => n.type === 'cellular');
    const bt = networks.filter((n) => n.type === 'bluetooth');

    const operatorCounts: Record<string, number> = {};
    const generationCounts: Record<string, number> = {};

    for (const n of cell) {
      if (n.operator) {
        const op = INDIA_OPERATORS.find((o) => n.operator?.toLowerCase().includes(o.toLowerCase())) ?? n.operator;
        operatorCounts[op] = (operatorCounts[op] ?? 0) + 1;
      }
      if (n.generation) {
        const gen = n.generation.trim();
        generationCounts[gen] = (generationCounts[gen] ?? 0) + 1;
      }
    }

    const measured = networks.filter((n) => n.signalMeasured && n.signalDbm != null);
    const strongest = measured.length > 0 ? measured.reduce((a, b) => ((b.signalDbm ?? -999) > (a.signalDbm ?? -999) ? b : a)) : null;

    return { wifi, cell, bt, operatorCounts, generationCounts, strongest, measured };
  }, [networks]);

  const operatorRows = Object.entries(stats.operatorCounts).sort((a, b) => b[1] - a[1]);
  const generationRows = INDIA_GENERATIONS.map((g) => ({ gen: g, count: stats.generationCounts[g] ?? 0 })).filter((r) => r.count > 0);

  return (
    <div className="w-72 shrink-0 h-full overflow-y-auto border-l border-ink-700 bg-ink-900/80 backdrop-blur-md space-y-3 p-3">
      {/* Analysis location */}
      <div className="panel p-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2 flex items-center gap-1.5">
          <MapPin size={12} /> Analysis Area
        </div>
        {analysisCenter ? (
          <div className="space-y-1 text-xs">
            <div className="font-mono text-slate-200">
              {analysisCenter.lat.toFixed(4)}, {analysisCenter.lng.toFixed(4)}
            </div>
            <div className="text-slate-500">
              Radius: {radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${radius} m`}
            </div>
            {databaseEngine && (
              <div className={`flex items-center gap-1 ${databaseEngine === 'postgis' ? 'text-emerald-400' : 'text-slate-400'}`}>
                <Database size={11} />
                {databaseEngine === 'postgis'
                  ? 'PostGIS spatial queries active'
                  : databaseEngine === 'postgres'
                    ? 'PostgreSQL (no PostGIS extension)'
                    : 'SQLite bounding-box queries'}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">Search a location or click the map to analyze coverage.</p>
        )}
      </div>

      {/* Network counts */}
      <div className="panel p-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">Networks Detected</div>
        <div className="space-y-1.5">
          <StatRow icon={Wifi} label="Wi-Fi / Hotspot" value={stats.wifi.length} color={NETWORK_TYPE_META.wifi.color} />
          <StatRow icon={Radio} label="Cellular Towers" value={stats.cell.length} color={NETWORK_TYPE_META.cellular.color} />
          <StatRow icon={Bluetooth} label="Bluetooth" value={stats.bt.length} color={NETWORK_TYPE_META.bluetooth.color} />
          <div className="border-t border-ink-700 pt-1.5 mt-1.5">
            <StatRow icon={TrendingUp} label="Overlap Zones" value={zones.length} color="#ef4444" />
          </div>
        </div>
      </div>

      {/* Operators */}
      {operatorRows.length > 0 && (
        <div className="panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">SIM Operators</div>
          <div className="space-y-1">
            {operatorRows.map(([op, cnt]) => {
              const color = op === 'Jio' ? '#22d3ee' : op === 'Airtel' ? '#f97316' : op === 'Vi' ? '#a78bfa' : op === 'BSNL' ? '#34d399' : '#94a3b8';
              return (
                <div key={op} className="flex items-center justify-between text-xs">
                  <span style={{ color }} className="font-medium">{op}</span>
                  <span className="text-slate-400 font-mono">{cnt} towers</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Generations */}
      {generationRows.length > 0 && (
        <div className="panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">Network Generations</div>
          <div className="space-y-1">
            {generationRows.map(({ gen, count }) => {
              const color = gen.includes('5G') ? '#22d3ee' : gen.includes('4G') ? '#34d399' : gen.includes('3G') ? '#f59e0b' : '#94a3b8';
              return (
                <div key={gen} className="flex items-center justify-between text-xs">
                  <span style={{ color }} className="font-medium">{gen}</span>
                  <span className="text-slate-400 font-mono">{count}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Strongest signal */}
      {stats.strongest && (
        <div className="panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-1">Strongest Measured</div>
          <div className="text-sm text-white truncate">{stats.strongest.name}</div>
          <div className="text-xs text-emerald-400 font-mono">{stats.strongest.signalDbm} dBm</div>
          <div className="text-xs text-slate-500">{NETWORK_TYPE_META[stats.strongest.type].label}</div>
        </div>
      )}

      {/* Data transparency notice */}
      <div className="panel p-3 border-amber-500/30 bg-amber-500/5">
        <div className="text-xs text-amber-300 font-semibold mb-1">Data Transparency</div>
        <div className="text-xs text-slate-400 space-y-1">
          <p>🏗 Towers: OpenCellID (crowd-sourced) + OpenStreetMap</p>
          <p>📶 Wi-Fi APs: OSM public hotspots + WiGLE (if configured)</p>
          <p>📡 Live scans: Android Companion / host Wi-Fi adapter only</p>
          <p>⚠️ Coverage polygons are estimates, not measured boundaries</p>
        </div>
      </div>

      {/* Quick cities */}
      <div className="panel p-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">Quick Jump</div>
        <div className="grid grid-cols-2 gap-1">
          {[
            { name: 'Mumbai', lat: 19.0653, lng: 72.8682 },
            { name: 'Delhi', lat: 28.6315, lng: 77.2167 },
            { name: 'Bengaluru', lat: 12.9756, lng: 77.6066 },
            { name: 'Hyderabad', lat: 17.4435, lng: 78.3772 },
            { name: 'Chennai', lat: 13.0418, lng: 80.2341 },
            { name: 'Kolkata', lat: 22.5535, lng: 88.3521 },
          ].map((c) => (
            <button
              key={c.name}
              onClick={() => onSelectCity(c.lat, c.lng, c.name)}
              className="text-left px-2 py-1.5 rounded-md bg-ink-800 hover:bg-ink-700 text-xs text-slate-300 hover:text-white transition-colors"
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function StatRow({ icon: Icon, label, value, color }: { icon: typeof Wifi; label: string; value: number; color: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="flex items-center gap-1.5 text-slate-400">
        <Icon size={12} style={{ color }} />
        {label}
      </span>
      <span className="font-mono font-semibold" style={{ color: value > 0 ? color : '#475569' }}>
        {value}
      </span>
    </div>
  );
}

const IndiaCoveragePanel = memo(IndiaCoveragePanelComponent);
export default IndiaCoveragePanel;
