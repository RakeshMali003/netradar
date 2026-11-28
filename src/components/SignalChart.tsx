import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceLine,
} from 'recharts';
import type { NetworkObservation } from '@/types';

interface Props {
  networks: NetworkObservation[];
}

function qualityColor(dbm: number): string {
  if (dbm >= -67) return '#22c55e';
  if (dbm >= -78) return '#eab308';
  if (dbm >= -95) return '#f97316';
  return '#6b7280';
}

export default function SignalChart({ networks }: Props) {
  const data = [...networks]
    .filter((n) => n.signalDbm != null && Number.isFinite(n.signalDbm))
    .sort((a, b) => (b.signalDbm ?? -999) - (a.signalDbm ?? -999))
    .slice(0, 12)
    .map((n) => ({
      name: n.name.length > 12 ? n.name.slice(0, 11) + '…' : n.name,
      dbm: n.signalDbm as number,
      measured: n.signalMeasured,
      fill: qualityColor(n.signalDbm as number),
      type: n.type,
    }));

  return (
    <div className="panel p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-semibold text-white">Signal Strength Comparison</span>
        <span className="text-xs text-slate-500">dBm (higher = stronger)</span>
      </div>
      <div className="h-48">
        {data.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 px-4">
            No RF signal readings yet. Connect the Android Companion App or run a local host Wi-Fi scan.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1a2438" />
              <XAxis
                dataKey="name"
                tick={{ fill: '#64748b', fontSize: 10 }}
                angle={-25}
                textAnchor="end"
                height={50}
                interval={0}
              />
              <YAxis
                domain={[-115, -25]}
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickFormatter={(v) => `${v}`}
              />
              <Tooltip
                contentStyle={{
                  background: '#0e1626',
                  border: '1px solid #1a2438',
                  borderRadius: 8,
                  fontSize: 12,
                }}
                labelStyle={{ color: '#94a3b8' }}
                formatter={(v, _name, item) => [
                  `${v} dBm${item?.payload?.measured ? '' : ' (DB avg)'}`,
                  item?.payload?.measured ? 'Measured Signal' : 'Estimated DB Avg',
                ]}
              />
              <ReferenceLine
                y={-67}
                stroke="#22c55e"
                strokeDasharray="4 4"
                label={{ value: 'Strong', fill: '#22c55e', fontSize: 10 }}
              />
              <ReferenceLine
                y={-78}
                stroke="#eab308"
                strokeDasharray="4 4"
                label={{ value: 'Moderate', fill: '#eab308', fontSize: 10 }}
              />
              <Bar dataKey="dbm" radius={[4, 4, 0, 0]}>
                {data.map((entry, idx) => (
                  <Cell
                    key={`cell-${idx}`}
                    fill={entry.fill}
                    fillOpacity={entry.measured ? 0.85 : 0.45}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
