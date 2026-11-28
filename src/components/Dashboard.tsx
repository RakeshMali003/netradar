import { memo, useMemo } from 'react';
import {
  Wifi,
  Bluetooth,
  RadioTower,
  Router,
  TriangleAlert,
  Gauge,
  TrendingDown,
  TrendingUp,
  CheckCircle2,
  AlertCircle,
  Clock,
  Shield,
} from 'lucide-react';
import type {
  BrowserNetworkTelemetry,
  NetworkObservation,
  OverlapZone,
  PermissionStateValue,
  SourceDiagnostic,
} from '@/types';

interface Props {
  networks: NetworkObservation[];
  zones: OverlapZone[];
  coveragePct: number;
  diagnostics: SourceDiagnostic[];
  gpsPermission: PermissionStateValue;
  lastScanAt: number | null;
  browserNet: BrowserNetworkTelemetry;
  scanErrors: string[];
}

function DashboardComponent({
  networks,
  zones,
  coveragePct,
  diagnostics,
  gpsPermission,
  lastScanAt,
  browserNet,
  scanErrors,
}: Props) {
  const { stats, sourceBreakdown, strongest, weakest } = useMemo(() => {
    const wifi = networks.filter((n) => n.type === 'wifi').length;
    const bt = networks.filter((n) => n.type === 'bluetooth').length;
    const cell = networks.filter((n) => n.type === 'cellular').length;
    const hot = networks.filter((n) => n.type === 'hotspot').length;
    const measuredCount = networks.filter((n) => n.measurementKind === 'measured').length;
    const estimatedCount = networks.filter((n) => n.measurementKind === 'estimated').length;
    const interferenceZones = zones.filter((z) => z.type === 'interference').length;

    // Source classification breakdown
    const liveDeviceScanCount = networks.filter((n) => n.sourceCategory === 'LIVE_DEVICE_SCAN').length;
    const databaseCount = networks.filter((n) => n.sourceCategory === 'DATABASE').length;
    const estimatedCatCount = networks.filter((n) => n.sourceCategory === 'ESTIMATED').length;

    const measuredSignals = networks
      .filter((n) => n.signalMeasured && n.signalDbm != null)
      .sort((a, b) => (b.signalDbm ?? -999) - (a.signalDbm ?? -999));

    const strongest = measuredSignals[0];
    const weakest = measuredSignals[measuredSignals.length - 1];

    const stats = [
      { label: 'Wi-Fi', value: wifi, icon: Wifi, color: '#22d3ee' },
      { label: 'Bluetooth', value: bt, icon: Bluetooth, color: '#a78bfa' },
      { label: 'Cell / Towers', value: cell, icon: RadioTower, color: '#34d399' },
      { label: 'Hotspots', value: hot, icon: Router, color: '#f59e0b' },
      { label: 'Measured', value: measuredCount, icon: CheckCircle2, color: '#10b981' },
      { label: 'Estimated DB', value: estimatedCount, icon: RadioTower, color: '#f59e0b' },
      { label: 'Overlap zones', value: zones.length, icon: TriangleAlert, color: '#ef4444' },
      { label: 'Interference', value: interferenceZones, icon: TriangleAlert, color: '#dc2626' },
    ];

    const sourceBreakdown = [
      { label: 'Live Scan', value: liveDeviceScanCount, color: '#10b981', title: 'LIVE_DEVICE_SCAN – direct hardware measurement from local/Android device' },
      { label: 'Database', value: databaseCount, color: '#22d3ee', title: 'DATABASE – historical verified records from WiGLE / OpenCellID' },
      { label: 'Estimated', value: estimatedCatCount, color: '#f59e0b', title: 'ESTIMATED – OSM telecom tags or mathematical propagation model' },
    ];

    return { stats, sourceBreakdown, strongest, weakest };
  }, [networks, zones]);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        {stats.map((s) => (
          <div key={s.label} className="panel p-3">
            <div className="flex items-center justify-between mb-1.5">
              <s.icon size={15} style={{ color: s.color }} />
            </div>
            <div className="text-2xl font-semibold text-white font-mono leading-none">{s.value}</div>
            <div className="text-[11px] text-slate-400 mt-1">{s.label}</div>
          </div>
        ))}

        <div className="panel p-3 col-span-2 md:col-span-2">
          <div className="flex items-center gap-2 mb-2">
            <Gauge size={15} className="text-accent-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-accent-400">
              Coverage within radius
            </span>
          </div>
          <div className="flex items-end gap-2">
            <span className="text-3xl font-semibold text-white font-mono leading-none">
              {coveragePct}%
            </span>
            <span className="text-xs text-slate-400 pb-0.5">
              estimated from {networks.length} real observation{networks.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-ink-700 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-accent-500 to-accent-300 transition-all"
              style={{ width: `${coveragePct}%` }}
            />
          </div>
        </div>

        <div className="panel p-3 col-span-2 md:col-span-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">
            Strongest &amp; weakest (measured RF)
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center gap-1 text-emerald-400 text-xs mb-0.5">
                <TrendingUp size={12} /> Strongest
              </div>
              <div className="text-sm text-slate-200 truncate">{strongest?.name ?? 'Unavailable'}</div>
              <div className="text-xs text-slate-500 font-mono">
                {strongest?.signalDbm != null ? `${strongest.signalDbm} dBm` : 'No measured RF'}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1 text-orange-400 text-xs mb-0.5">
                <TrendingDown size={12} /> Weakest
              </div>
              <div className="text-sm text-slate-200 truncate">{weakest?.name ?? 'Unavailable'}</div>
              <div className="text-xs text-slate-500 font-mono">
                {weakest?.signalDbm != null ? `${weakest.signalDbm} dBm` : 'No measured RF'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Source Classification Breakdown */}
      {sourceBreakdown.some((s) => s.value > 0) && (
        <div className="panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-2">
            Data Source Breakdown
          </div>
          <div className="flex flex-wrap gap-3">
            {sourceBreakdown.map((s) => (
              <div key={s.label} className="flex items-center gap-1.5" title={s.title}>
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="text-xs text-slate-300">{s.label}</span>
                <span className="text-xs font-mono text-white">{s.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real Scan Diagnostics: Timestamps, Sources, Permissions, Errors */}
      <div className="panel p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent-400">
            <Shield size={13} />
            <span>Scan Sources, Permissions &amp; Diagnostics</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-400">
            <span>
              GPS Permission:{' '}
              <span
                className={
                  gpsPermission === 'granted'
                    ? 'text-emerald-400 font-medium'
                    : gpsPermission === 'denied'
                      ? 'text-red-400 font-medium'
                      : 'text-amber-400 font-medium'
                }
              >
                {gpsPermission}
              </span>
            </span>
            {browserNet.supported && (
              <span>
                Browser Link: <span className="text-slate-200 font-mono">{browserNet.effectiveType || 'ok'}</span>
                {browserNet.downlinkMbps != null ? ` · ${browserNet.downlinkMbps} Mbps` : ''}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Clock size={11} />
              {lastScanAt ? new Date(lastScanAt).toLocaleString() : 'Never scanned'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
          {diagnostics.map((d) => {
            const ok = d.status === 'ok';
            const warn = d.status === 'unconfigured' || d.status === 'empty' || d.status === 'unavailable';
            return (
              <div
                key={d.id}
                className="rounded-lg bg-ink-850 border border-ink-700 px-2.5 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-1 mb-0.5">
                  <span className="font-medium text-slate-200 truncate">{d.label}</span>
                  <span
                    className={`chip text-[10px] ${
                      ok
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : warn
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-red-500/15 text-red-400'
                    }`}
                  >
                    {d.status} ({d.count})
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 line-clamp-2" title={d.message}>
                  {d.message}
                </div>
              </div>
            );
          })}
        </div>

        {scanErrors.length > 0 && (
          <div className="mt-2 space-y-1">
            {scanErrors.map((err, i) => (
              <div
                key={i}
                className="flex items-center gap-1.5 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-md px-2.5 py-1.5"
              >
                <AlertCircle size={13} className="shrink-0" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const Dashboard = memo(DashboardComponent);
export default Dashboard;
