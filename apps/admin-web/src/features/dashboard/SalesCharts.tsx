import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartNoAxesCombined } from 'lucide-react';
import { formatPaise } from '../../lib/format';
import { offsetDay, type ReportRange } from '../../lib/reporting';
import type { DashboardOverviewResponse } from '../../lib/types';

type Trend = DashboardOverviewResponse['dailyTrend'];
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

/** Include quiet days and group long periods so a year is legible at phone widths. */
export function chartSeries(trend: Trend, { from, to }: ReportRange) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (days <= 92) {
    const byDay = new Map(trend.map(point => [point.date, point]));
    return Array.from({ length: days }, (_, i) => {
      const date = offsetDay(from, i);
      return { label: dayLabel.format(Date.parse(date)), salesPaise: byDay.get(date)?.salesPaise ?? 0, invoices: byDay.get(date)?.invoices ?? 0 };
    });
  }
  const groups = new Map<string, { salesPaise: number; invoices: number }>();
  const yearly = days > 3 * 366;
  for (const point of trend) {
    const key = point.date.slice(0, yearly ? 4 : 7);
    const bucket = groups.get(key) ?? { salesPaise: 0, invoices: 0 };
    bucket.salesPaise += point.salesPaise;
    bucket.invoices += point.invoices;
    groups.set(key, bucket);
  }
  const rows = [];
  const start = new Date(from);
  start.setUTCDate(1);
  if (yearly) start.setUTCMonth(0);
  while (start.getTime() <= Date.parse(to)) {
    const key = start.toISOString().slice(0, yearly ? 4 : 7);
    const totals = groups.get(key);
    rows.push({ label: yearly ? key : monthLabel.format(start), salesPaise: totals?.salesPaise ?? 0, invoices: totals?.invoices ?? 0 });
    start.setUTCMonth(start.getUTCMonth() + (yearly ? 12 : 1));
  }
  return rows;
}

/** Switch between calendar sales and combined hourly totals for the same report. */
export function SalesTrend({ data, range }: { data: DashboardOverviewResponse; range: ReportRange }) {
  const [byHour, setByHour] = useState(false);
  const single = range.from === range.to;
  const hourly = single || byHour;
  const series = hourly ? data.peakSalesHours.map(row => ({
    ...row, label: String(row.hour).padStart(2, '0') + ':00',
  })) : chartSeries(data.dailyTrend, range);
  const peak = series.reduce((best, row) => row.salesPaise > (best?.salesPaise ?? 0) ? row : best, series[0]);
  const hasSales = series.some(row => row.invoices || row.salesPaise);
  const axis = { tickLine: false, axisLine: false, tick: { fontSize: 11, fill: 'var(--color-muted)' } };
  return (
    <section className="report-panel">
      <div className="panel-heading">
        <h2>Sales trend</h2>
        {!single && (
          <div className="segment">
            <button aria-pressed={!hourly} onClick={() => setByHour(false)}>By date</button>
            <button aria-pressed={hourly} onClick={() => setByHour(true)}>By hour</button>
          </div>
        )}
      </div>
      <p className="report-hint">{hourly ? 'Hourly totals across the period · IST' : 'Invoice totals before refunds'}</p>
      {hasSales && peak ? (
        <>
          <div className="trend-canvas">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={series} margin={{ left: 0, right: 12, top: 10, bottom: 0 }} accessibilityLayer>
                <defs>
                  <linearGradient id="salesShade" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-chart)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--color-chart)" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--color-line)" />
                <XAxis dataKey="label" {...axis} minTickGap={20} tickMargin={10} />
                <YAxis {...axis} width={52} tickMargin={7} tickFormatter={(paise: number) => '₹' + compact.format(paise / 100)} />
                <Tooltip
                  contentStyle={{ background: 'var(--color-panel)', color: 'var(--color-ink)', borderRadius: 10, borderColor: 'var(--color-line)', fontSize: 13 }}
                  formatter={(value: number, _name, item) => [formatPaise(value), item.payload.invoices + ' invoices']}
                  cursor={{ stroke: 'var(--color-chart)', strokeDasharray: '4 4' }} />
                <Area type="monotone" dataKey="salesPaise" stroke="var(--color-chart)" strokeWidth={3}
                  isAnimationActive={false} fill="url(#salesShade)" dot={series.length <= 10 ? { r: 3, fill: 'var(--color-panel)' } : false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="peak-note"><ChartNoAxesCombined size={16} />Peak {hourly ? 'hour' : 'sales'}<b>{peak.label}</b> · {formatPaise(peak.salesPaise)}</div>
        </>
      ) : <p className="report-empty">No sales recorded in this period.</p>}
    </section>
  );
}

/** Use confirmed payments for the chart, since collections can differ from sales. */
export function Collections({ kpis }: { kpis: DashboardOverviewResponse['kpis'] }) {
  const { cashCollectionsPaise: cash, upiCollectionsPaise: upi } = kpis;
  const total = cash + upi;
  const share = total ? (upi / total) * 100 : 0;
  return (
    <section className="report-panel">
      <h2>Payment mix</h2>
      <p className="report-hint">Confirmed collections</p>
      <div className="mix-ring" style={{ background: total
        ? `conic-gradient(var(--color-chart) ${share}%, var(--color-secondary) 0)`
        : 'var(--color-line)' }}>
        <div><span>Total</span><strong>{formatPaise(total)}</strong></div>
      </div>
      {([['UPI', upi, share], ['Cash', cash, total ? 100 - share : 0]] as const).map(([label, amount, percent]) => (
        <div key={label} className="mix-row">
          <span className="mix-dot" /> {label} <span className="text-muted">{percent.toFixed(1)}%</span>
          <b>{formatPaise(amount)}</b>
        </div>
      ))}
    </section>
  );
}
