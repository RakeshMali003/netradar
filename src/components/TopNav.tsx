import { useState } from 'react';
import {
  RefreshCw,
  MapPin,
  Settings,
  Activity,
  Search,
  Smartphone,
  Navigation,
} from 'lucide-react';
import type { BackendHealth, ScanState, UserLocation } from '@/types';

interface Props {
  scan: ScanState;
  onScan: () => void;
  userLocation: UserLocation | null;
  autoRefresh: boolean;
  onToggleAutoRefresh: () => void;
  onOpenSettings: () => void;
  onSearchLocation: (q: string) => void;
  searching: boolean;
  onDetectLocation: () => void;
  health: BackendHealth | null;
}

export default function TopNav({
  scan,
  onScan,
  userLocation,
  autoRefresh,
  onToggleAutoRefresh,
  onOpenSettings,
  onSearchLocation,
  searching,
  onDetectLocation,
  health,
}: Props) {
  const [query, setQuery] = useState('');

  const statusColor =
    scan.status === 'scanning'
      ? 'bg-accent-400'
      : scan.status === 'complete'
        ? 'bg-emerald-400'
        : scan.status === 'error'
          ? 'bg-red-400'
          : 'bg-slate-500';

  const statusText =
    scan.status === 'scanning'
      ? scan.message || 'Scanning…'
      : scan.status === 'complete'
        ? 'Live'
        : scan.status === 'error'
          ? 'Notice'
          : 'Idle';

  const androidOnline =
    health?.latestAndroid && Date.now() - health.latestAndroid.scannedAt < 5 * 60 * 1000;

  return (
    <header className="h-14 shrink-0 border-b border-ink-700 bg-ink-900/85 backdrop-blur-md flex items-center justify-between gap-3 px-3 sm:px-4 z-20">
      {/* Brand tile with logo.jfif + NetRadar */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="relative w-9 h-9 rounded-lg overflow-hidden border border-accent-400/50 bg-ink-850 shadow-glow-sm shrink-0">
          <img
            src="/logo.jfif"
            alt="NetRadar logo"
            className="w-full h-full object-cover"
          />
        </div>
        <div>
          <div className="text-white font-semibold leading-none tracking-tight">NetRadar</div>
          <div className="text-[10px] text-slate-400 uppercase tracking-widest">
            Real Coverage Analyzer
          </div>
        </div>
      </div>

      {/* Search navbar input + GPS locate */}
      <form
        className="hidden sm:flex items-center gap-1.5 flex-1 max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) onSearchLocation(query);
        }}
      >
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search street, city, or coordinates…"
            disabled={searching}
            className="w-full bg-ink-800 border border-ink-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-accent-500"
          />
        </div>
        <button
          type="button"
          onClick={onDetectLocation}
          className="icon-btn border border-ink-700 bg-ink-800"
          title="Use my real GPS location"
        >
          <Navigation size={14} className="text-accent-400" />
        </button>
      </form>

      {/* Location + Status + Actions */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden xl:flex items-center gap-2 text-xs text-slate-400 panel px-2.5 py-1.5">
          <MapPin size={13} className="text-accent-400" />
          {userLocation ? (
            <span className="font-mono">
              {userLocation.lat.toFixed(4)}, {userLocation.lng.toFixed(4)}
              <span className="text-slate-500 ml-1">· {userLocation.source}</span>
            </span>
          ) : (
            <span>Awaiting GPS</span>
          )}
        </div>

        <button
          onClick={onOpenSettings}
          title={
            health?.latestAndroid
              ? `Android: ${health.latestAndroid.deviceName} (${new Date(health.latestAndroid.scannedAt).toLocaleTimeString()})`
              : 'Android Companion not synced yet — click for setup'
          }
          className={`hidden md:flex items-center gap-1.5 text-xs panel px-2.5 py-1.5 transition-colors ${
            androidOnline
              ? 'text-emerald-300 border-emerald-500/40'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Smartphone size={13} />
          <span>{androidOnline ? 'Android Synced' : 'Companion'}</span>
        </button>

        <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400 panel px-2.5 py-1.5">
          <span
            className={`w-2 h-2 rounded-full ${statusColor} ${
              scan.status === 'scanning' ? 'animate-pulse' : ''
            }`}
          />
          <span>{statusText}</span>
          {scan.lastUpdated && (
            <span className="text-slate-500 ml-1">
              · {new Date(scan.lastUpdated).toLocaleTimeString()}
            </span>
          )}
        </div>

        <button
          onClick={onToggleAutoRefresh}
          className={`icon-btn ${autoRefresh ? 'text-accent-400 bg-accent-500/10' : ''}`}
          title="Auto-refresh"
        >
          <Activity size={16} />
        </button>

        <button
          onClick={onScan}
          disabled={scan.status === 'scanning'}
          className="btn btn-primary"
        >
          <RefreshCw size={15} className={scan.status === 'scanning' ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">
            {scan.status === 'scanning' ? 'Scanning' : 'Scan'}
          </span>
        </button>

        <button onClick={onOpenSettings} className="icon-btn" title="Settings">
          <Settings size={16} />
        </button>
      </div>
    </header>
  );
}
