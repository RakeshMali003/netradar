import { useState } from 'react';
import { X, Trash2, ShieldAlert, Smartphone, KeyRound, Map, Wifi } from 'lucide-react';
import type { BackendHealth } from '@/types';
import WigleSettings from './WigleSettings';

interface Props {
  open: boolean;
  onClose: () => void;
  onClearHistory: () => void;
  autoRefresh: boolean;
  onToggleAutoRefresh: () => void;
  scanIntervalSec: number;
  onScanIntervalChange: (s: number) => void;
  mapTheme: 'osm' | 'dark';
  onMapThemeChange: (t: 'osm' | 'dark') => void;
  enableHostWifiScan: boolean;
  onToggleHostWifiScan: () => void;
  health: BackendHealth | null;
  onSaveOpenCellIdKey: (key: string) => Promise<void>;
  onWigleSaved?: () => void;
}

export default function SettingsModal({
  open,
  onClose,
  onClearHistory,
  autoRefresh,
  onToggleAutoRefresh,
  scanIntervalSec,
  onScanIntervalChange,
  mapTheme,
  onMapThemeChange,
  enableHostWifiScan,
  onToggleHostWifiScan,
  health,
  onSaveOpenCellIdKey,
  onWigleSaved,
}: Props) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState('');

  if (!open) return null;

  const handleSaveKey = async () => {
    setSavingKey(true);
    setKeyStatus('');
    try {
      await onSaveOpenCellIdKey(apiKeyInput);
      setKeyStatus(apiKeyInput.trim() ? 'OpenCellID API key saved.' : 'OpenCellID API key cleared.');
      setApiKeyInput('');
    } catch (err) {
      setKeyStatus(err instanceof Error ? err.message : 'Failed to save key');
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearKey = async () => {
    setSavingKey(true);
    setKeyStatus('');
    try {
      await onSaveOpenCellIdKey('');
      setKeyStatus('OpenCellID API key removed.');
      setApiKeyInput('');
    } catch (err) {
      setKeyStatus(err instanceof Error ? err.message : 'Failed to clear key');
    } finally {
      setSavingKey(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="panel w-full max-w-lg max-h-[90vh] overflow-y-auto animate-slide-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header sticky top-0 bg-ink-900/95 z-10">
          <span className="text-sm font-semibold text-white">NetRadar Settings &amp; Integrations</span>
          <button onClick={onClose} className="icon-btn">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-5">
          {/* OpenCellID */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent-400">
                <KeyRound size={13} /> OpenCellID Tower Database
              </div>
              <span
                className={`chip text-[10px] ${
                  health?.openCellIdConfigured
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {health?.openCellIdConfigured ? 'Configured' : 'Key Required'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Enter your free API token from{' '}
              <a
                href="https://opencellid.org/"
                target="_blank"
                rel="noreferrer"
                className="text-accent-400 underline"
              >
                opencellid.org
              </a>{' '}
              to query real cellular tower coordinates &amp; resolve Android serving cell IDs.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  health?.openCellIdConfigured
                    ? 'Key configured (enter new key to replace)'
                    : 'Paste OpenCellID API key…'
                }
                className="flex-1 bg-ink-800 border border-ink-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-accent-500"
              />
              <button
                onClick={handleSaveKey}
                disabled={savingKey}
                className="btn btn-primary text-xs px-3 py-1.5"
              >
                {savingKey ? 'Saving…' : 'Save'}
              </button>
              {health?.openCellIdConfigured && (
                <button
                  onClick={handleClearKey}
                  disabled={savingKey}
                  className="btn btn-ghost border border-ink-700 text-xs px-2.5 py-1.5 text-red-400 hover:bg-red-500/10"
                >
                  Clear
                </button>
              )}
            </div>
            {keyStatus && <p className="text-xs text-emerald-400">{keyStatus}</p>}
          </section>

          {/* WiGLE Wi-Fi Database */}
          <section className="space-y-2">
            <WigleSettings health={health} onSaved={onWigleSaved ?? (() => void 0)} />
          </section>

          {/* Android Companion */}
          <section className="panel p-3 bg-ink-850 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent-400">
              <Smartphone size={13} /> Android Companion App
            </div>
            <p className="text-xs text-slate-400">
              Browsers cannot enumerate nearby Wi-Fi SSIDs/BSSIDs or cellular signal strength directly.
              Install the NetRadar Companion App (<code className="text-slate-200">android/</code>) and point it to:
            </p>
            <div className="space-y-1 text-xs font-mono text-slate-200 bg-ink-900 border border-ink-700 rounded-lg p-2">
              {health?.lanUrls && health.lanUrls.length > 0 ? (
                health.lanUrls.map((u) => <div key={u}>{u}</div>)
              ) : (
                <div>http://&lt;your-pc-ip&gt;:3001</div>
              )}
              <div className="text-slate-500 pt-1">
                USB ADB option: adb reverse tcp:3001 tcp:3001 → http://localhost:3001
              </div>
            </div>
            {health?.latestAndroid ? (
              <div className="text-xs text-emerald-400">
                Last sync: {health.latestAndroid.deviceName} at{' '}
                {new Date(health.latestAndroid.scannedAt).toLocaleString()}
              </div>
            ) : (
              <div className="text-xs text-slate-500">No Android device has synced yet.</div>
            )}
          </section>

          {/* Map & Local Scanners */}
          <section className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent-400">
              <Map size={13} /> Map &amp; Scanning Options
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-sm text-slate-300">OpenStreetMap style</span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => onMapThemeChange('osm')}
                  className={`btn text-xs py-1 px-2.5 ${
                    mapTheme === 'osm' ? 'btn-primary' : 'btn-ghost border border-ink-700'
                  }`}
                >
                  Streets &amp; Buildings
                </button>
                <button
                  onClick={() => onMapThemeChange('dark')}
                  className={`btn text-xs py-1 px-2.5 ${
                    mapTheme === 'dark' ? 'btn-primary' : 'btn-ghost border border-ink-700'
                  }`}
                >
                  Dark
                </button>
              </div>
            </div>

            <label className="flex items-center justify-between py-1">
              <span className="flex items-center gap-1.5 text-sm text-slate-300">
                <Wifi size={14} className="text-accent-400" /> Include local PC Wi-Fi scan (netsh)
              </span>
              <button
                onClick={onToggleHostWifiScan}
                className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                  enableHostWifiScan ? 'bg-accent-500' : 'bg-ink-600'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    enableHostWifiScan ? 'translate-x-4' : ''
                  }`}
                />
              </button>
            </label>

            <label className="flex items-center justify-between py-1">
              <span className="text-sm text-slate-300">Auto-refresh scans</span>
              <button
                onClick={onToggleAutoRefresh}
                className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                  autoRefresh ? 'bg-accent-500' : 'bg-ink-600'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    autoRefresh ? 'translate-x-4' : ''
                  }`}
                />
              </button>
            </label>

            <label className="block text-xs text-slate-400 mb-1">
              Refresh interval: {scanIntervalSec}s
            </label>
            <input
              type="range"
              min={5}
              max={60}
              step={5}
              value={scanIntervalSec}
              onChange={(e) => onScanIntervalChange(Number(e.target.value))}
              className="w-full accent-accent-500"
            />
          </section>

          {/* Privacy & History */}
          <section>
            <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">
              Privacy &amp; Data
            </div>
            <div className="space-y-2 text-xs text-slate-400">
              <div className="flex items-start gap-2">
                <ShieldAlert size={14} className="text-yellow-400 mt-0.5 shrink-0" />
                <span>
                  Only real observations and open tower databases are stored in SQLite. No simulated networks are ever generated.
                </span>
              </div>
            </div>
            <button
              onClick={onClearHistory}
              className="btn btn-ghost border border-red-500/30 text-red-400 hover:bg-red-500/10 mt-3 w-full"
            >
              <Trash2 size={14} /> Clear stored scan history
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
