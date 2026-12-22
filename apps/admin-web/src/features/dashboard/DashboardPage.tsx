import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, CalendarDays, IndianRupee,
  Monitor, ReceiptText, RefreshCw, ShoppingBag, TrendingUp, type LucideIcon,
} from 'lucide-react';
import { ErrorAlert, LoadingState } from '../../components/DataState';
import { SyncStatusBadge, resolveDeviceSyncState } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateOnly, formatDateTime, formatPaise, formatRelativeSyncAge, todayIsoDate } from '../../lib/format';
import { offsetDay, reportBounds, reportRange, type ReportRange } from '../../lib/reporting';
import type { DashboardOverviewResponse as Overview } from '../../lib/types';
import { RangePicker } from './RangePicker';
import { Collections, SalesTrend } from './SalesCharts';
import './dashboard.css';

/** Poll without blanking the report, and discard any result for a superseded date range. */
function useOverview({ from, to }: ReportRange, auto: boolean) {
  const [revision, refresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; result: Overview; time: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = from + '/' + to;
  useEffect(() => {
    let active = true;
    let pending = false;
    /** Skip overlapping polls and keep the most recent successful report on transient failures. */
    async function load(): Promise<void> {
      if (pending) return;
      pending = true;
      setLoading(true);
      try {
        const result = await api.dashboard.overview(reportBounds({ from, to }));
        if (active) {
          setSnapshot({ key, result, time: new Date() });
          setError(null);
        }
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : 'Could not refresh the dashboard.');
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    }
    /** Refresh immediately on return to avoid displaying a long-hidden tab as current. */
    function poll(): void {
      if (!document.hidden) void load();
    }
    setError(null);
    void load();
    const timer = auto ? window.setInterval(poll, 30_000) : undefined;
    if (auto) document.addEventListener('visibilitychange', poll);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [from, to, key, auto, revision]);
  return {
    snapshot: snapshot?.key === key ? snapshot : null, error, loading,
    reload: () => refresh(n => n + 1),
  };
}

/** Pair each invoice metric with the detailed records behind it. */
function Metric({ icon: Icon, label, value, to, hint }: {
  icon: LucideIcon; label: string; value: string; to: string; hint?: string;
}) {
  const content = (
    <>
      <div><span className="metric-icon"><Icon size={18} /></span>{label}<ArrowUpRight size={16} /></div>
      <strong className={value.length > 13 ? 'long-amount' : undefined}>{value}</strong>
    </>
  );
  return to.startsWith('#')
    ? <a className="metric" href={to} title={hint}>{content}</a>
    : <Link className="metric" to={to} title={hint}>{content}</Link>;
}

/** Preserve access to both ends of the ranking without showing the same products twice. */
function ProductRanking({ data }: { data: Overview }) {
  const [lowest, setLowest] = useState(false);
  const products = lowest ? data.lowestSellingProducts : data.bestSellingProducts;
  return (
    <section className="report-panel">
      <div className="panel-heading">
        <h2>Products by sales</h2>
        <div className="segment">
          <button aria-pressed={!lowest} onClick={() => setLowest(false)}>Highest</button>
          <button aria-pressed={lowest} onClick={() => setLowest(true)}>Lowest</button>
        </div>
      </div>
      {!products.length ? <p className="report-empty">No items sold in this period.</p> : (
        <table className="ranking">
          <thead><tr><th>Product</th><th>Units</th><th>Sales</th></tr></thead>
          <tbody>
            {products.map((item, index) => (
              <tr key={index}>
                <td><div><span>{index + 1}</span>{item.name}</div></td>
                <td>{item.qty}</td><td>{formatPaise(item.revenuePaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Keep device-level evidence close to the warning without displacing financial metrics. */
function Terminals({ devices }: { devices: Overview['deviceSyncStatus'] }) {
  return (
    <section id="terminals" className="report-panel">
      <div className="panel-heading">
        <h2>POS terminals</h2>
        <Link to="/sync">View sync <ArrowRight size={14} /></Link>
      </div>
      {devices.length === 0 && (
        <p className="mt-4 text-muted">No terminals linked. <Link to="/devices" className="text-link">Get an enrollment code</Link></p>
      )}
      {devices.map(device => (
        <div key={device.deviceId} className="terminal">
          <Monitor className="text-muted" size={20} />
          <div className="grow">
            <b>{device.deviceName}</b> <span className="text-muted">({device.deviceCode})</span>
            <p className="report-hint" title={formatDateTime(device.lastSyncAt)}>
              {formatRelativeSyncAge(device.lastSyncAt)} · Menu v{device.lastMenuVersion} · {device.pendingUploadCount} pending · {device.failedUploadCount} failed
            </p>
          </div>
          <SyncStatusBadge state={resolveDeviceSyncState(device)} />
        </div>
      ))}
    </section>
  );
}

/** Separate the latest closing and calendar benchmarks from the filtered report. */
function StoreSnapshot({ data }: { data: Overview }) {
  const { kpis, dailyClosingStatus: closing } = data;
  const today = todayIsoDate();
  const yesterday = offsetDay(today, -1);
  const periods = [
    ['Today', kpis.todaySalesPaise, today, today],
    ['Yesterday', kpis.yesterdaySalesPaise, yesterday, yesterday],
    ['Last 7 days', kpis.weeklySalesPaise, offsetDay(today, -6), today],
    ['This month', kpis.monthlySalesPaise, today.slice(0, 7) + '-01', today],
    ['This year', kpis.yearlySalesPaise, today.slice(0, 4) + '-01-01', today],
  ] as const;
  return (
    <>
      <h2 className="snapshot-heading"><CalendarDays size={18} /> Current store activity</h2>
      <section className="periods">
        {periods.map(([name, sales, from, to]) => (
          <Link to={`/sales?from=${from}&to=${to}`} key={name}>
            <span>{name}</span><b>{formatPaise(sales)}</b>
          </Link>
        ))}
      </section>
      <div className="analytics-row">
        <Terminals devices={data.deviceSyncStatus} />
        <section className="report-panel">
          <div className="panel-heading">
            <h2>Latest closing</h2>
            <Link to="/sales?view=closings">History <ArrowRight size={14} /></Link>
          </div>
          {closing ? (
            <>
              <p className="report-hint">{formatDateOnly(closing.businessDate)} · {closing.totalInvoices} invoices</p>
              <dl className="summary-list">
                <div><dt>Expected cash</dt><dd>{formatPaise(closing.expectedCashPaise)}</dd></div>
                <div><dt>Counted</dt><dd>{formatPaise(closing.actualCashPaise)}</dd></div>
                <div><dt>Difference</dt><dd className={closing.cashDifferencePaise ? 'text-danger' : 'text-good'}>{formatPaise(closing.cashDifferencePaise)}</dd></div>
              </dl>
              <p className="report-hint">Closed {formatDateTime(closing.closedAt)}</p>
            </>
          ) : <p className="mt-4 text-muted">No cash closing has synced yet.</p>}
        </section>
      </div>
    </>
  );
}

/** Group range-specific sales and costs before showing store-wide information. */
function Report({ data, range }: { data: Overview; range: ReportRange }) {
  const { kpis, categoryWiseSales, deviceSyncStatus } = data;
  const sales = data.dailyTrend.reduce((sum, day) => sum + day.salesPaise, 0);
  const categories = categoryWiseSales.reduce((sum, item) => sum + item.revenuePaise, 0);
  const count = deviceSyncStatus.filter(device => device.status === 'ACTIVE' && resolveDeviceSyncState(device) !== 'SYNCED').length;
  const params = new URLSearchParams({ ...range }).toString();
  const invoices = '/sales?' + params;
  return (
    <>
      {count > 0 && (
        <a href="#terminals" className="sync-warning">
          <AlertTriangle size={17} />
          <span role="status"><b>Sync Freshness Warning:</b> Totals may be incomplete. Check {count} {count === 1 ? 'terminal' : 'terminals'}.</span>
          <ArrowRight size={15} />
        </a>
      )}
      <div className="metrics">
        <Metric icon={IndianRupee} label="Total sales" value={formatPaise(sales)} to={invoices} />
        <Metric icon={ReceiptText} label="Invoices" value={kpis.totalInvoices.toLocaleString('en-IN')} to={invoices} />
        <Metric icon={ShoppingBag} label="Avg. order value" value={formatPaise(kpis.averageOrderValuePaise)} to={invoices} />
        <Metric icon={TrendingUp} label="Estimated profit" value={formatPaise(kpis.estimatedProfitPaise)} to="#profit" hint="View profit calculation" />
      </div>
      <div className="analytics-row">
        <SalesTrend data={data} range={range} />
        <Collections kpis={kpis} />
      </div>
      <div className="analytics-row">
        <ProductRanking data={data} />
        <section className="report-panel">
          <h2>Sales by category</h2>
          {categoryWiseSales.length === 0 && <p className="report-empty">No categories sold in this period.</p>}
          <div className="category-list">
            {categoryWiseSales.map(item => (
              <div key={item.name}>
                <div className="flex items-center justify-between gap-2"><span>{item.name}</span><b>{formatPaise(item.revenuePaise)}</b></div>
                <div className="category-track"><div style={{ width: (categories ? item.revenuePaise / categories * 100 : 0) + '%' }} /></div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section id="profit" className="report-panel">
        <div className="panel-heading">
          <h2>Profit breakdown</h2>
          <Link to={'/expenses?' + params}>View expenses <ArrowRight size={14} /></Link>
        </div>
        <p className="report-hint">Estimated — not audited statutory profit</p>
        <dl className="profit-list">
          <div><dt>Discounts included in sales</dt><dd>{formatPaise(kpis.totalDiscountsPaise)}</dd></div>
          <div><dt>Refunds</dt><dd>{formatPaise(kpis.totalRefundsPaise)}</dd></div>
          <div><dt>Net sales</dt><dd>{formatPaise(sales - kpis.totalRefundsPaise)}</dd></div>
          <div><dt>Expenses</dt><dd>{formatPaise(kpis.totalExpensesPaise)}</dd></div>
        </dl>
      </section>
      <StoreSnapshot data={data} />
    </>
  );
}

/** Keep report dates in the URL so navigation back from an invoice restores the same range. */
export function DashboardPage() {
  const [search, setSearch] = useSearchParams();
  const range = reportRange(search);
  const [auto, setAuto] = useState(true);
  const { snapshot, error, loading, reload } = useOverview(range, auto);

  return (
    <div className="dashboard">
      <header className="report-header">
        <div>
          <h1>Store overview</h1>
          <div className="report-meta">
            {snapshot && <span>Updated {snapshot.time.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST</span>}
            <label><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} />Auto-refresh 30s</label>
          </div>
        </div>
        <div className="report-actions">
          <RangePicker range={range} apply={dates => setSearch({ ...dates })} />
          <button type="button" className="report-button" aria-label="Refresh dashboard" onClick={reload} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
          <Link className="report-button primary" to={'/sales?' + new URLSearchParams({ ...range })}>
            View invoices <ArrowUpRight size={16} />
          </Link>
        </div>
      </header>
      {error && <ErrorAlert message={error} onRetry={reload} />}
      {loading && !snapshot && <LoadingState label="Loading store activity…" />}
      {snapshot && <Report data={snapshot.result} range={range} />}
    </div>
  );
}
