import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface HostWifiNetwork {
  ssid: string;
  bssid: string;
  signalDbm: number;
  signalPercent: number;
  channel?: number;
  frequencyMhz?: number;
  band?: string;
  security?: string;
  radioType?: string;
}

export interface HostScanResult {
  supported: boolean;
  networks: HostWifiNetwork[];
  error?: string;
  scannedAt: number;
}

export function channelToFrequencyMhz(channel?: number): number | undefined {
  if (!channel || !Number.isFinite(channel)) return undefined;
  if (channel >= 1 && channel <= 13) return 2407 + channel * 5;
  if (channel === 14) return 2484;
  if (channel >= 32 && channel <= 177) return 5000 + channel * 5;
  return undefined;
}

export function frequencyMhzToBand(freqMhz?: number): string | undefined {
  if (!freqMhz) return undefined;
  if (freqMhz >= 2400 && freqMhz <= 2500) return '2.4 GHz';
  if (freqMhz >= 5150 && freqMhz <= 5900) return '5 GHz';
  if (freqMhz >= 5925 && freqMhz <= 7125) return '6 GHz';
  return undefined;
}

export function parseWindowsNetshOutput(stdout: string): HostWifiNetwork[] {
  const results: HostWifiNetwork[] = [];
  const lines = stdout.split(/\r?\n/);

  let currentSsid = '';
  let currentAuth = '';
  let currentBssid = '';
  let currentSignalPct: number | undefined;
  let currentRadio = '';
  let currentChannel: number | undefined;

  const flushBssid = () => {
    if (!currentBssid) return;
    const pct = currentSignalPct ?? 0;
    const signalDbm = Math.round(pct / 2 - 100);
    const freqMhz = channelToFrequencyMhz(currentChannel);
    results.push({
      ssid: currentSsid || '<Hidden SSID>',
      bssid: currentBssid.toUpperCase(),
      signalDbm,
      signalPercent: pct,
      channel: currentChannel,
      frequencyMhz: freqMhz,
      band: frequencyMhzToBand(freqMhz),
      security: currentAuth || undefined,
      radioType: currentRadio || undefined,
    });
    currentBssid = '';
    currentSignalPct = undefined;
    currentRadio = '';
    currentChannel = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const ssidMatch = /^SSID\s+\d+\s*:\s*(.*)$/i.exec(line);
    if (ssidMatch) {
      flushBssid();
      currentSsid = ssidMatch[1].trim();
      currentAuth = '';
      continue;
    }

    const authMatch = /^Authentication\s*:\s*(.+)$/i.exec(line);
    if (authMatch) {
      currentAuth = authMatch[1].trim();
      continue;
    }

    const bssidMatch = /^BSSID\s+\d+\s*:\s*([0-9a-fA-F:]{17})$/i.exec(line);
    if (bssidMatch) {
      flushBssid();
      currentBssid = bssidMatch[1].trim();
      continue;
    }

    const sigMatch = /^Signal\s*:\s*(\d+)%/i.exec(line);
    if (sigMatch) {
      currentSignalPct = Number(sigMatch[1]);
      continue;
    }

    const radioMatch = /^Radio type\s*:\s*(.+)$/i.exec(line);
    if (radioMatch) {
      currentRadio = radioMatch[1].trim();
      continue;
    }

    const chanMatch = /^Channel\s*:\s*(\d+)/i.exec(line);
    if (chanMatch) {
      currentChannel = Number(chanMatch[1]);
      continue;
    }
  }

  flushBssid();
  return results;
}

export async function runHostWifiScan(): Promise<HostScanResult> {
  const scannedAt = Date.now();
  if (process.platform === 'win32') {
    try {
      const { stdout, stderr } = await execFileAsync(
        'netsh',
        ['wlan', 'show', 'networks', 'mode=bssid'],
        { timeout: 6000 },
      );
      if (stderr && stderr.trim()) {
        return { supported: false, networks: [], error: stderr.trim(), scannedAt };
      }
      if (/no wireless interface/i.test(stdout) || /WLAN AutoConfig.*not running/i.test(stdout)) {
        return {
          supported: false,
          networks: [],
          error: stdout.trim().split(/\r?\n/)[0] || 'No wireless interface available on host',
          scannedAt,
        };
      }
      if (/location permission/i.test(stdout) || /requires.*location/i.test(stdout)) {
        return {
          supported: false,
          networks: [],
          error: 'Windows Location Services must be enabled for host Wi-Fi BSSID scanning.',
          scannedAt,
        };
      }
      const networks = parseWindowsNetshOutput(stdout);
      return {
        supported: true,
        networks,
        error:
          networks.length === 0
            ? 'No nearby Wi-Fi BSSIDs reported by Windows WLAN adapter (check Windows Location permission or adapter state).'
            : undefined,
        scannedAt,
      };
    } catch (err) {
      return {
        supported: false,
        networks: [],
        error: `Host Wi-Fi scan failed: ${err instanceof Error ? err.message : String(err)}`,
        scannedAt,
      };
    }
  }

  return {
    supported: false,
    networks: [],
    error: `Host Wi-Fi scanning via netsh is not supported on ${process.platform}; use the Android Companion App.`,
    scannedAt,
  };
}
