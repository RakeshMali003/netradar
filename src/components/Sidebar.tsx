import { useState } from 'react';
import {
  Wifi,
  Router,
  Bluetooth,
  RadioTower,
  Layers,
  Filter,
  MapPin,
  CircleDot,
  Search,
  BluetoothSearching,
  Info,
} from 'lucide-react';
import type { AppMode, NetworkObservation, NetworkType, UserLocation } from '@/types';
import { NETWORK_TYPE_META } from '@/lib/constants';

interface Props {
  appMode: AppMode;
  radius: number;
  onRadiusChange: (r: number) => void;
  customRadius: string;
  onCustomRadiusChange: (s: string) => void;
  visibleTypes: Set<NetworkType>;
  onToggleType: (t: NetworkType) => void;
  visibleNetIds: Set<string>;
  onToggleNet: (id: string) => void;
  networks: NetworkObservation[];
  showOverlaps: boolean;
  onToggleOverlaps: () => void;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  minSignal: number;
  onMinSignalChange: (v: number) => void;
  operatorFilter: string;
  onOperatorFilterChange: (op: string) => void;
  operators: string[];
  onSearchLocation: (q: string) => void;
  searching: boolean;
  onDetectLocation: () => void;
  onScanWebBluetooth: () => void;
  deviceLocation?: UserLocation | null;
  selectedLocation?: UserLocation | null;
}

const TYPE_ICONS: Record<NetworkType, typeof Wifi> = {
  wifi: Wifi,
  hotspot: Router,
  bluetooth: Bluetooth,
  cellular: RadioTower,
};

export default function Sidebar({
  appMode,
  radius,
  onRadiusChange,
  customRadius,
  onCustomRadiusChange,
  visibleTypes,
  onToggleType,
  visibleNetIds,
  onToggleNet,
  networks,
  showOverlaps,
  onToggleOverlaps,
  showHeatmap,
  onToggleHeatmap,
  minSignal,
  onMinSignalChange,
  operatorFilter,
  onOperatorFilterChange,
  operators,
  onSearchLocation,
  searching,
  onDetectLocation,
  onScanWebBluetooth,
  deviceLocation,
  selectedLocation,
}: Props) {
  const [placeQuery, setPlaceQuery] = useState('');

  const counts: Record<NetworkType, number> = {
    wifi: 0,
    hotspot: 0,
    bluetooth: 0,
    cellular: 0,
  };
  networks.forEach((n) => (counts[n.type] += 1));

  return (
    <aside className="w-full lg:w-72 xl:w-80 shrink-0 border-r border-ink-700 bg-ink-900/75 backdrop-blur-md flex flex-col h-full overflow-y-auto">
      {/* Location search */}
      <div className="p-4 border-b border-ink-700">
        <div className="flex items-center gap-2 text-accent-400 mb-3">
          <MapPin size={16} />
          <span className="text-xs font-semibold uppercase tracking-wider">Location</span>
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder="Search a place…"
              className="w-full bg-ink-800 border border-ink-700 rounded-lg pl-8 pr-2 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-accent-500"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && placeQuery.trim()) onSearchLocation(placeQuery);
              }}
              disabled={searching}
            />
          </div>
          <button
            className="btn btn-ghost border border-ink-700"
            onClick={onDetectLocation}
            title="Detect my GPS location"
          >
            <CircleDot size={16} />
          </button>
        </div>
        <button
          onClick={onScanWebBluetooth}
          className="mt-2.5 w-full btn btn-ghost border border-ink-700 text-xs py-1.5"
          title="Trigger Web Bluetooth device picker (browser-supported devices)"
        >
          <BluetoothSearching size={14} className="text-violet-400" />
          Scan Bluetooth (Browser)
        </button>
        {/* Browser Bluetooth limitation notice */}
        <div className="mt-2 flex items-start gap-1.5 p-2 rounded-lg bg-violet-500/10 border border-violet-500/20">
          <Info size={12} className="text-violet-400 mt-0.5 shrink-0" />
          <p className="text-[10px] text-violet-300 leading-tight">
            <strong>Browser Bluetooth limitation:</strong> The Web Bluetooth API can only pair one
            device at a time and does not expose RSSI or scan results. For full BLE/Classic
            scanning with signal strength, use the{' '}
            <strong>Android Companion App</strong>.
          </p>
        </div>
        {/* Location status indicator */}
        {(deviceLocation || selectedLocation) && (
          <div className="mt-2 text-[10px] text-slate-500 space-y-0.5">
            {selectedLocation && (
              <div>
                <span className="text-cyan-500">Map:</span>{' '}
                {selectedLocation.lat.toFixed(5)}, {selectedLocation.lng.toFixed(5)}
                {selectedLocation.source === 'gps' ? ' (GPS)' : selectedLocation.source === 'android' ? ' (Android)' : ' (selected)'}
              </div>
            )}
            {deviceLocation && deviceLocation !== selectedLocation && (
              <div>
                <span className="text-emerald-500">Device GPS:</span>{' '}
                {deviceLocation.lat.toFixed(5)}, {deviceLocation.lng.toFixed(5)}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Radius */}
      <div className="p-4 border-b border-ink-700">
        <div className="flex items-center gap-2 text-accent-400 mb-3">
          <CircleDot size={16} />
          <span className="text-xs font-semibold uppercase tracking-wider">Analysis Radius</span>
        </div>
        <div className="grid grid-cols-3 gap-2 mb-3">
          {[500, 1000, 2000].map((r) => (
            <button
              key={r}
              onClick={() => onRadiusChange(r)}
              className={`btn text-xs ${
                radius === r ? 'btn-primary' : 'btn-ghost border border-ink-700'
              }`}
            >
              {r >= 1000 ? `${r / 1000} km` : `${r} m`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={100}
            max={10000}
            value={customRadius}
            onChange={(e) => onCustomRadiusChange(e.target.value)}
            placeholder="Custom (m)"
            className="flex-1 bg-ink-800 border border-ink-700 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-accent-500"
          />
          <span className="text-xs text-slate-500">meters</span>
        </div>
      </div>

      {/* Network categories */}
      <div className="p-4 border-b border-ink-700">
        <div className="flex items-center gap-2 text-accent-400 mb-3">
          <Layers size={16} />
          <span className="text-xs font-semibold uppercase tracking-wider">Network Categories</span>
        </div>
        <div className="space-y-1.5">
          {(Object.keys(NETWORK_TYPE_META) as NetworkType[]).map((t) => {
            const Icon = TYPE_ICONS[t];
            const on = visibleTypes.has(t);
            return (
              <button
                key={t}
                onClick={() => onToggleType(t)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors ${
                  on ? 'bg-ink-800 border border-ink-600' : 'border border-transparent hover:bg-ink-800/50'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span
                    className="w-7 h-7 rounded-md flex items-center justify-center"
                    style={{
                      backgroundColor: `${NETWORK_TYPE_META[t].color}22`,
                      color: NETWORK_TYPE_META[t].color,
                    }}
                  >
                    <Icon size={15} />
                  </span>
                  <span className="text-sm text-slate-200">{NETWORK_TYPE_META[t].label}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 font-mono">{counts[t]}</span>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                      on ? 'bg-accent-500' : 'bg-ink-600'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        on ? 'translate-x-4' : ''
                      }`}
                    />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="p-4 border-b border-ink-700">
        <div className="flex items-center gap-2 text-accent-400 mb-3">
          <Filter size={16} />
          <span className="text-xs font-semibold uppercase tracking-wider">Filters</span>
        </div>
        <label className="block text-xs text-slate-400 mb-1">
          Min measured signal: <span className="text-slate-200 font-mono">{minSignal} dBm</span>
        </label>
        <input
          type="range"
          min={-120}
          max={-40}
          step={5}
          value={minSignal}
          onChange={(e) => onMinSignalChange(Number(e.target.value))}
          className="w-full accent-accent-500 mb-4"
        />
        <label className="block text-xs text-slate-400 mb-1">Operator</label>
        <select
          value={operatorFilter}
          onChange={(e) => onOperatorFilterChange(e.target.value)}
          className="w-full bg-ink-800 border border-ink-700 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-accent-500"
        >
          <option value="">All operators</option>
          {operators.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
      </div>

      {/* Map layers */}
      <div className="p-4 border-b border-ink-700">
        <div className="flex items-center gap-2 text-accent-400 mb-3">
          <Layers size={16} />
          <span className="text-xs font-semibold uppercase tracking-wider">Map Layers</span>
        </div>
        <div className="space-y-2">
          <ToggleRow label="Overlap zones (Red)" on={showOverlaps} onClick={onToggleOverlaps} dotColor="#ef4444" />
          <ToggleRow label="Signal heatmap" on={showHeatmap} onClick={onToggleHeatmap} dotColor="#eab308" />
        </div>
      </div>

      {/* Network list */}
      <div className="p-4 flex-1">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-accent-400">
            Observations
          </span>
          <span className="text-xs text-slate-500">{networks.length} real</span>
        </div>
        <div className="space-y-1 max-h-64 overflow-y-auto pr-1">
          {networks.length === 0 && (
            <p className="text-xs text-slate-500 py-3">
              No real observations yet. Run a scan or sync the Android Companion App.
            </p>
          )}
          {networks.map((n) => {
            const on = visibleNetIds.has(n.id);
            return (
              <button
                key={n.id}
                onClick={() => onToggleNet(n.id)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors ${
                  on ? 'bg-ink-800' : 'opacity-50 hover:bg-ink-800/50'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: n.color }}
                />
                <span className="text-xs text-slate-300 truncate flex-1">{n.name}</span>
                <span className="text-[10px] text-slate-500 font-mono">
                  {n.signalMeasured && n.signalDbm != null ? `${n.signalDbm}` : 'Est'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

function ToggleRow({
  label,
  on,
  onClick,
  dotColor,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  dotColor: string;
}) {
  return (
    <button onClick={onClick} className="w-full flex items-center justify-between py-1.5">
      <span className="flex items-center gap-2 text-sm text-slate-300">
        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: dotColor }} />
        {label}
      </span>
      <span
        className={`w-9 h-5 rounded-full p-0.5 transition-colors ${on ? 'bg-accent-500' : 'bg-ink-600'}`}
      >
        <span
          className={`block w-4 h-4 rounded-full bg-white transition-transform ${
            on ? 'translate-x-4' : ''
          }`}
        />
      </span>
    </button>
  );
}
