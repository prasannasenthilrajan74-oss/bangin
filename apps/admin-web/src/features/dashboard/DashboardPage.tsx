import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { MoneyText } from '../../components/MoneyText';
import { SyncStatusBadge, resolveDeviceSyncState } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import {
  formatDateTime,
  formatPaise,
  formatRelativeSyncAge,
  monthStartIsoDate,
  todayIsoDate,
} from '../../lib/format';
import type { DashboardOverviewResponse } from '../../lib/types';

function daysAgoIsoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function yearStartIsoDate(): string {
  return `${new Date().getFullYear()}-01-01`;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#1A2539',
  borderColor: '#46536A',
  color: '#F2F5FC',
  borderRadius: '0.5rem',
};

export function DashboardPage() {
  const [from, setFrom] = useState(monthStartIsoDate());
  const [to, setTo] = useState(todayIsoDate());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [data, setData] = useState<DashboardOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.dashboard.overview({
        from: from ? `${from}T00:00:00.000Z` : undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      });
      setData(res);
      setLastRefreshed(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load dashboard overview.');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void load();
    }, 30000);
    return () => window.clearInterval(id);
  }, [autoRefresh, load]);

  function applyPreset(preset: 'today' | '7d' | 'month' | 'year') {
    const today = todayIsoDate();
    if (preset === 'today') {
      setFrom(today);
      setTo(today);
    } else if (preset === '7d') {
      setFrom(daysAgoIsoDate(6));
      setTo(today);
    } else if (preset === 'month') {
      setFrom(monthStartIsoDate());
      setTo(today);
    } else {
      setFrom(yearStartIsoDate());
      setTo(today);
    }
  }

  const staleDevices =
    data?.deviceSyncStatus.filter(
      (d) => d.isStale || d.pendingUploadCount > 0 || d.failedUploadCount > 0 || !d.lastSyncAt,
    ) ?? [];

  const hasPeakHourData = data?.peakSalesHours.some((h) => h.salesPaise > 0 || h.invoices > 0) ?? false;

  return (
    <div>
      <PageHeader
        title="Executive Operations Dashboard"
        description={
          lastRefreshed
            ? `Real-time sales, payment collections, estimated profit, and terminal sync · Updated ${lastRefreshed}`
            : 'Real-time sales, payment collections, estimated profit, and POS terminal synchronization freshness.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-lg border border-[#344158] bg-[#252F43] text-xs">
              {(
                [
                  ['today', 'Today'],
                  ['7d', '7D'],
                  ['month', 'Month'],
                  ['year', 'Year'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className="border-r border-[#344158] px-2.5 py-1.5 font-medium text-[#B8C4D9] last:border-r-0 hover:bg-[#293750] hover:text-[#F2F5FC]"
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-[#B8C4D9]">
              <span>From</span>
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-[#B8C4D9]">
              <span>To</span>
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#344158] bg-[#252F43] px-2.5 py-1.5 text-xs font-medium text-[#B8C4D9]">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              Auto 30s
            </label>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {loading && !data && <LoadingState label="Loading live dashboard metrics..." />}
      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {data && (
        <div className="space-y-6">
          {/* Device Synchronization Freshness Widget */}
          <section
            aria-label="Device Synchronization Freshness"
            className="rounded-xl border border-[#344158] bg-[#1A2539] p-5"
          >
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#E7BB58]" />
                <h2 className="text-sm font-semibold text-[#F2F5FC]">
                  Device Synchronization Freshness
                </h2>
              </div>
              <Link
                to="/sync"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#E7BB58] hover:underline"
              >
                Inspect Sync Telemetry <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {staleDevices.length > 0 && (
              <div
                role="status"
                className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-3.5 py-2.5 text-xs text-[#E7BB58]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E7BB58]" />
                <div>
                  <span className="font-semibold">Sync Freshness Warning:</span>{' '}
                  {staleDevices.length} POS terminal(s) have stale sync timestamps, pending offline
                  uploads, or failed events. Dashboard totals reflect only events uploaded so far.
                </div>
              </div>
            )}

            {data.deviceSyncStatus.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#46536A] bg-[#202B40] p-4 text-xs text-[#B8C4D9]">
                No POS terminals enrolled yet.{' '}
                <Link to="/devices" className="font-semibold text-[#E7BB58] hover:underline">
                  Generate an enrollment code
                </Link>{' '}
                to link a shop terminal.
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.deviceSyncStatus.map((dev) => {
                  const healthState = resolveDeviceSyncState({
                    status: dev.status,
                    isStale: dev.isStale,
                    pendingUploadCount: dev.pendingUploadCount,
                    failedUploadCount: dev.failedUploadCount,
                    lastSyncAt: dev.lastSyncAt,
                  });
                  return (
                    <div
                      key={dev.deviceId}
                      className="rounded-lg border border-[#344158] bg-[#202B40] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#F2F5FC]">
                            {dev.deviceName}{' '}
                            <span className="font-mono text-xs text-[#8295C1]">
                              ({dev.deviceCode})
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-[#8295C1]">
                            Last sync:{' '}
                            <span className="font-medium text-[#B8C4D9]">
                              {formatRelativeSyncAge(dev.lastSyncAt)}
                            </span>
                            {dev.lastSyncAt ? ` · ${formatDateTime(dev.lastSyncAt)}` : ''}
                          </div>
                        </div>
                        <SyncStatusBadge state={healthState} />
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#344158] pt-2.5 text-xs">
                        <div>
                          <div className="text-[#8295C1]">Pending Queue</div>
                          <div className="tabular-nums font-semibold text-[#F2F5FC]">
                            {dev.pendingUploadCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#8295C1]">Failed Queue</div>
                          <div
                            className={`tabular-nums font-semibold ${
                              dev.failedUploadCount > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'
                            }`}
                          >
                            {dev.failedUploadCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#8295C1]">Menu Version</div>
                          <div className="tabular-nums font-semibold text-[#F2F5FC]">
                            v{dev.lastMenuVersion}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Period Sales Strip */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard label="Today's Sales" paise={data.kpis.todaySalesPaise} to="/sales" accent />
            <KpiCard label="Yesterday's Sales" paise={data.kpis.yesterdaySalesPaise} to="/sales" />
            <KpiCard label="Weekly Sales (7d)" paise={data.kpis.weeklySalesPaise} to="/sales" />
            <KpiCard label="Monthly Sales" paise={data.kpis.monthlySalesPaise} to="/sales" />
            <KpiCard label="Yearly Sales" paise={data.kpis.yearlySalesPaise} to="/sales" />
          </section>

          {/* Operational Metrics & Estimated Profit */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Link
              to="/sales"
              className="rounded-xl border border-[#344158] bg-[#1A2539] p-4 transition-colors hover:border-[#46536A] hover:bg-[#202B40]"
            >
              <div className="text-xs font-medium text-[#8295C1]">Invoices &amp; AOV</div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="tabular-nums text-2xl font-bold text-[#F2F5FC]">
                  {data.kpis.totalInvoices}
                </span>
                <span className="text-xs text-[#B8C4D9]">
                  AOV:{' '}
                  <MoneyText
                    paise={data.kpis.averageOrderValuePaise}
                    className="font-semibold text-[#E7BB58]"
                  />
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-[#344158] pt-2 text-xs text-[#8295C1]">
                <span>
                  Discounts: <MoneyText paise={data.kpis.totalDiscountsPaise} />
                </span>
                <span>
                  Refunds: <MoneyText paise={data.kpis.totalRefundsPaise} />
                </span>
              </div>
            </Link>

            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-4">
              <div className="text-xs font-medium text-[#8295C1]">Cash vs UPI Collections</div>
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#B8C4D9]">Cash Tendered</span>
                  <MoneyText
                    paise={data.kpis.cashCollectionsPaise}
                    className="font-semibold text-[#F2F5FC]"
                  />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#B8C4D9]">UPI (Manual Box)</span>
                  <MoneyText
                    paise={data.kpis.upiCollectionsPaise}
                    className="font-semibold text-[#F2F5FC]"
                  />
                </div>
              </div>
            </div>

            <Link
              to="/expenses"
              className="rounded-xl border border-[#344158] bg-[#1A2539] p-4 transition-colors hover:border-[#46536A] hover:bg-[#202B40]"
            >
              <div className="text-xs font-medium text-[#8295C1]">Operating Expenses (Range)</div>
              <div className="mt-1.5 text-2xl font-bold text-[#F2F5FC]">
                <MoneyText paise={data.kpis.totalExpensesPaise} />
              </div>
              <div className="mt-2 text-xs text-[#8295C1]">
                Logged branch expenses in selected window
              </div>
            </Link>

            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#8295C1]">Estimated Profit</span>
                <span
                  title="Estimated — not audited statutory profit"
                  className="shrink-0 rounded-full border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-2 py-0.5 text-[10px] font-semibold text-[#E7BB58]"
                >
                  Estimated
                </span>
              </div>
              <div
                className={`mt-1.5 text-2xl font-bold ${
                  data.kpis.estimatedProfitPaise >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                <MoneyText paise={data.kpis.estimatedProfitPaise} />
              </div>
              <div className="mt-2 text-[11px] text-[#8295C1]">
                Estimated — not audited statutory profit
              </div>
            </div>
          </section>

          {/* Charts: Daily Trend & Category-wise Sales */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <h2 className="mb-1 text-sm font-semibold text-[#F2F5FC]">Daily Sales Trend</h2>
              <p className="mb-4 text-xs text-[#8295C1]">
                Daily synchronized invoice revenue across selected period
              </p>
              <div className="h-64 min-h-[220px] w-full min-w-0">
                {data.dailyTrend.length === 0 ? (
                  <ChartEmpty message="No synchronized invoices in the selected period." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                    <AreaChart
                      data={data.dailyTrend.map((d) => ({
                        ...d,
                        rupees: d.salesPaise / 100,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#344158" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8295C1' }} stroke="#344158" />
                      <YAxis tick={{ fontSize: 11, fill: '#8295C1' }} stroke="#344158" />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        itemStyle={{ color: '#F2F5FC' }}
                        labelStyle={{ color: '#B8C4D9' }}
                        formatter={(value: number) => [
                          formatPaise(Math.round(value * 100)),
                          'Sales',
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="rupees"
                        stroke="#E7BB58"
                        fill="#E7BB58"
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <h2 className="mb-1 text-sm font-semibold text-[#F2F5FC]">Category-wise Sales</h2>
              <p className="mb-4 text-xs text-[#8295C1]">Revenue distribution by menu category</p>
              <div className="h-64 min-h-[220px] w-full min-w-0">
                {data.categoryWiseSales.length === 0 ? (
                  <ChartEmpty message="No category line items recorded in this range." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                    <BarChart
                      data={data.categoryWiseSales.map((c) => ({
                        ...c,
                        rupees: c.revenuePaise / 100,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#344158" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#8295C1' }} stroke="#344158" />
                      <YAxis tick={{ fontSize: 11, fill: '#8295C1' }} stroke="#344158" />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        itemStyle={{ color: '#F2F5FC' }}
                        labelStyle={{ color: '#B8C4D9' }}
                        cursor={{ fill: '#202B40', opacity: 0.6 }}
                        formatter={(value: number) => [
                          formatPaise(Math.round(value * 100)),
                          'Revenue',
                        ]}
                      />
                      <Bar dataKey="rupees" fill="#3B62CC" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </section>

          {/* Peak Sales Hours */}
          <section className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
            <h2 className="mb-1 text-sm font-semibold text-[#F2F5FC]">Peak Sales Hours</h2>
            <p className="mb-4 text-xs text-[#8295C1]">
              Hourly revenue and invoice volume across the 24-hour cycle
            </p>
            <div className="h-60 min-h-[200px] w-full min-w-0">
              {!hasPeakHourData ? (
                <ChartEmpty message="Peak sales hour chart will populate once invoices synchronize." />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <BarChart
                    data={data.peakSalesHours.map((h) => ({
                      label: `${String(h.hour).padStart(2, '0')}:00`,
                      rupees: h.salesPaise / 100,
                      invoices: h.invoices,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#344158" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#8295C1' }} stroke="#344158" />
                    <YAxis tick={{ fontSize: 11, fill: '#8295C1' }} stroke="#344158" />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      itemStyle={{ color: '#F2F5FC' }}
                      labelStyle={{ color: '#B8C4D9' }}
                      cursor={{ fill: '#202B40', opacity: 0.6 }}
                      formatter={(value: number, name: string) =>
                        name === 'rupees'
                          ? [formatPaise(Math.round(value * 100)), 'Sales']
                          : [value, 'Invoices']
                      }
                    />
                    <Bar dataKey="rupees" fill="#243E8C" stroke="#46536A" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          {/* Best & Lowest Selling Products + Daily Closing Status */}
          <section className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <div className="mb-3 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-[#F2F5FC]">Best Selling Products</h2>
              </div>
              {data.bestSellingProducts.length === 0 ? (
                <p className="text-xs text-[#8295C1]">No product sales data yet.</p>
              ) : (
                <ul className="divide-y divide-[#344158] text-sm">
                  {data.bestSellingProducts.map((p) => (
                    <li key={p.name} className="flex items-center justify-between py-2">
                      <div>
                        <div className="font-medium text-[#F2F5FC]">{p.name}</div>
                        <div className="text-xs text-[#8295C1]">{p.qty} units sold</div>
                      </div>
                      <MoneyText
                        paise={p.revenuePaise}
                        className="font-semibold text-[#E7BB58]"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <div className="mb-3 flex items-center gap-2">
                <TrendingDown className="h-4 w-4 text-[#E7BB58]" />
                <h2 className="text-sm font-semibold text-[#F2F5FC]">Lowest Selling Products</h2>
              </div>
              {data.lowestSellingProducts.length === 0 ? (
                <p className="text-xs text-[#8295C1]">No product sales data yet.</p>
              ) : (
                <ul className="divide-y divide-[#344158] text-sm">
                  {data.lowestSellingProducts.map((p) => (
                    <li key={p.name} className="flex items-center justify-between py-2">
                      <div>
                        <div className="font-medium text-[#F2F5FC]">{p.name}</div>
                        <div className="text-xs text-[#8295C1]">{p.qty} units sold</div>
                      </div>
                      <MoneyText
                        paise={p.revenuePaise}
                        className="font-semibold text-[#B8C4D9]"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#E7BB58]" />
                  <h2 className="text-sm font-semibold text-[#F2F5FC]">Daily Closing Status</h2>
                </div>
                <Link
                  to="/sales"
                  className="text-xs font-semibold text-[#E7BB58] hover:underline"
                >
                  View History
                </Link>
              </div>
              {!data.dailyClosingStatus ? (
                <p className="text-xs text-[#8295C1]">
                  No daily cash closing has been submitted and synced yet.
                </p>
              ) : (
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#8295C1]">Business Date</dt>
                    <dd className="font-semibold text-[#F2F5FC]">
                      {data.dailyClosingStatus.businessDate}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8295C1]">Total Invoices</dt>
                    <dd className="tabular-nums font-semibold text-[#F2F5FC]">
                      {data.dailyClosingStatus.totalInvoices}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8295C1]">Expected Cash</dt>
                    <dd className="font-semibold text-[#F2F5FC]">
                      <MoneyText paise={data.dailyClosingStatus.expectedCashPaise} />
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8295C1]">Actual Counted Cash</dt>
                    <dd className="font-semibold text-[#F2F5FC]">
                      <MoneyText paise={data.dailyClosingStatus.actualCashPaise} />
                    </dd>
                  </div>
                  <div className="flex justify-between border-t border-[#344158] pt-2">
                    <dt className="text-[#8295C1]">Cash Variance</dt>
                    <dd
                      className={`font-semibold ${
                        data.dailyClosingStatus.cashDifferencePaise === 0
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                      }`}
                    >
                      <MoneyText paise={data.dailyClosingStatus.cashDifferencePaise} />
                    </dd>
                  </div>
                  <div className="pt-1 text-[11px] text-[#8295C1]">
                    Closed at {formatDateTime(data.dailyClosingStatus.closedAt)}
                  </div>
                </dl>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  paise,
  to,
  accent = false,
}: {
  label: string;
  paise: number;
  to: string;
  accent?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`rounded-xl border p-4 transition-colors ${
        accent
          ? 'border-[#E7BB58]/40 bg-[#243E8C]/35 hover:border-[#E7BB58]/60 hover:bg-[#243E8C]/50'
          : 'border-[#344158] bg-[#1A2539] hover:border-[#46536A] hover:bg-[#202B40]'
      }`}
    >
      <div className={`text-xs font-medium ${accent ? 'text-[#B8C4D9]' : 'text-[#8295C1]'}`}>
        {label}
      </div>
      <div
        className={`mt-1.5 text-xl font-bold ${
          accent ? 'text-[#E7BB58]' : 'text-[#F2F5FC]'
        }`}
      >
        <MoneyText paise={paise} />
      </div>
    </Link>
  );
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[#46536A] bg-[#202B40] px-4 text-center text-xs text-[#8295C1]">
      {message}
    </div>
  );
}
