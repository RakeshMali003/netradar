import { useState } from 'react';
import { Map, Radio, Search, Loader, ChevronDown } from 'lucide-react';
import type { AppMode } from '@/types';
import { INDIA_QUICK_CITIES } from '@/lib/constants';
import { geocodeIndiaPlace, type GeocodeCandidate } from '@/lib/scanner';

interface Props {
  mode: AppMode;
  onModeChange: (m: AppMode) => void;
  onSelectPlace: (lat: number, lng: number, name: string) => void;
}

const INDIA_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra',
  'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan',
  'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal',
];

export default function IndiaModeBar({ mode, onModeChange, onSelectPlace }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showStates, setShowStates] = useState(false);
  const [showCities, setShowCities] = useState(false);

  const doSearch = async (q: string) => {
    if (!q.trim()) return;
    setLoading(true);
    setError('');
    setResults([]);
    try {
      const r = await geocodeIndiaPlace(q.trim());
      if (r.length === 0) setError(`No results for "${q}". Try a different spelling or PIN code.`);
      else setResults(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  const pick = (r: GeocodeCandidate) => {
    setResults([]);
    setQuery('');
    onSelectPlace(r.lat, r.lng, r.displayName);
  };

  return (
    <div className="shrink-0 border-b border-ink-700 bg-ink-900/90 backdrop-blur-md px-3 py-2 space-y-2 z-10">
      {/* Mode switcher */}
      <div className="flex items-center gap-2">
        <div className="flex rounded-lg border border-ink-700 overflow-hidden text-xs">
          <button
            onClick={() => onModeChange('india-map')}
            className={`flex items-center gap-1.5 px-3 py-1.5 transition-colors ${
              mode === 'india-map'
                ? 'bg-accent-500/20 text-accent-300 border-r border-ink-700'
                : 'text-slate-400 hover:text-slate-200 border-r border-ink-700'
            }`}
          >
            <Map size={13} />
            India Network Map
          </button>
          <button
            onClick={() => onModeChange('local-scan')}
            className={`flex items-center gap-1.5 px-3 py-1.5 transition-colors ${
              mode === 'local-scan'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radio size={13} />
            Live Local Scanner
          </button>
        </div>

        {mode === 'india-map' && (
          <div className="flex-1 relative flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') doSearch(query); }}
                placeholder="Search state, city, locality, PIN code, or address in India…"
                className="w-full bg-ink-800 border border-ink-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-accent-500"
              />
            </div>
            <button
              onClick={() => doSearch(query)}
              disabled={loading}
              className="btn btn-primary text-xs py-1.5 px-3"
            >
              {loading ? <Loader size={13} className="animate-spin" /> : <Search size={13} />}
              Search
            </button>

            {/* Quick States dropdown */}
            <div className="relative">
              <button
                onClick={() => { setShowStates((v) => !v); setShowCities(false); }}
                className="btn btn-ghost border border-ink-700 text-xs py-1.5 px-2.5 flex items-center gap-1"
              >
                States <ChevronDown size={11} />
              </button>
              {showStates && (
                <div className="absolute right-0 top-full mt-1 w-56 bg-ink-850 border border-ink-700 rounded-lg shadow-xl z-50 max-h-64 overflow-y-auto">
                  {INDIA_STATES.map((s) => (
                    <button
                      key={s}
                      onClick={() => { doSearch(s + ', India'); setShowStates(false); }}
                      className="w-full text-left px-3 py-1.5 text-xs text-slate-300 hover:bg-ink-700 hover:text-white"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Cities dropdown */}
            <div className="relative">
              <button
                onClick={() => { setShowCities((v) => !v); setShowStates(false); }}
                className="btn btn-ghost border border-ink-700 text-xs py-1.5 px-2.5 flex items-center gap-1"
              >
                Quick Cities <ChevronDown size={11} />
              </button>
              {showCities && (
                <div className="absolute right-0 top-full mt-1 w-72 bg-ink-850 border border-ink-700 rounded-lg shadow-xl z-50">
                  {INDIA_QUICK_CITIES.map((c) => (
                    <button
                      key={c.name}
                      onClick={() => { pick({ displayName: c.name, lat: c.lat, lng: c.lng, type: 'city', state: c.state }); setShowCities(false); }}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-ink-700"
                    >
                      <div className="text-slate-200">{c.name}</div>
                      <div className="text-slate-500">{c.state}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {mode === 'local-scan' && (
          <div className="text-xs text-slate-400">
            <span className="text-emerald-400 font-medium">Live mode:</span> Use GPS or click map to set reference point for scanner and tower lookup.
          </div>
        )}
      </div>

      {/* Geocode results */}
      {results.length > 0 && (
        <div className="bg-ink-850 border border-ink-700 rounded-lg overflow-hidden">
          {results.map((r, i) => (
            <button
              key={i}
              onClick={() => pick(r)}
              className="w-full text-left px-3 py-2 hover:bg-ink-700 border-b border-ink-800 last:border-0 text-xs"
            >
              <div className="text-slate-200 truncate">{r.displayName}</div>
              <div className="text-slate-500">
                {r.type} · {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                {r.state ? ` · ${r.state}` : ''}
                {r.postcode ? ` · PIN ${r.postcode}` : ''}
              </div>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5">
          {error}
        </div>
      )}
    </div>
  );
}
