import { useState } from 'react';
import { Radio, ExternalLink } from 'lucide-react';
import type { BackendHealth } from '@/types';
import { saveApiSettings } from '@/lib/scanner';

interface Props {
  health: BackendHealth | null;
  onSaved: () => void;
}

export default function WigleSettings({ health, onSaved }: Props) {
  const [tokenInput, setTokenInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  const handleSave = async () => {
    setSaving(true);
    setStatus('');
    try {
      await saveApiSettings({ wigleApiToken: tokenInput });
      setStatus(tokenInput.trim() ? 'WiGLE token saved.' : 'WiGLE token cleared.');
      setTokenInput('');
      onSaved();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Failed to save WiGLE token');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    setStatus('');
    try {
      await saveApiSettings({ wigleApiToken: '' });
      setStatus('WiGLE token removed.');
      setTokenInput('');
      onSaved();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Failed to clear WiGLE token');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent-400">
          <Radio size={13} /> WiGLE Wi-Fi Database
        </div>
        <span className={`chip text-[10px] ${health?.wigleConfigured ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700/60 text-slate-400'}`}>
          {health?.wigleConfigured ? 'Configured' : 'Optional'}
        </span>
      </div>
      <p className="text-xs text-slate-400">
        WiGLE has millions of geotagged Wi-Fi access points across India. Get a free API token from{' '}
        <a href="https://wigle.net/account" target="_blank" rel="noreferrer" className="text-accent-400 underline inline-flex items-center gap-0.5">
          wigle.net/account <ExternalLink size={11} />
        </a>{' '}
        and paste either your <code className="text-slate-200">API Name:API Token</code> or the Base64 encoded token below.
      </p>
      <div className="flex gap-2">
        <input
          type="password"
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          placeholder={health?.wigleConfigured ? 'Token configured (paste new to replace)' : 'Paste WiGLE encoded API token…'}
          className="flex-1 bg-ink-800 border border-ink-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-accent-500"
        />
        <button
          onClick={handleSave}
          disabled={saving}
          className="btn btn-primary text-xs px-3 py-1.5"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {health?.wigleConfigured && (
          <button
            onClick={handleClear}
            disabled={saving}
            className="btn btn-ghost border border-ink-700 text-xs px-2.5 py-1.5 text-red-400 hover:bg-red-500/10"
          >
            Clear
          </button>
        )}
      </div>
      {status && <p className="text-xs text-emerald-400">{status}</p>}
    </div>
  );
}
