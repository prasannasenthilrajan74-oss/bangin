import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { reportBounds, reportRange } from '../../lib/reporting';
import { Ban, Download, Eye, RotateCcw, Search, Wallet } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Drawer, Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { invoiceStatusTone, StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import {
  formatBps,
  formatDateTime,
  monthStartIsoDate,
  parseRupeesToPaise,
  todayIsoDate,
} from '../../lib/format';
import type {
  DailyClosingRecord,
  EmployeeRecord,
  InvoiceDetailResponse,
  InvoiceListItem,
  SalesBreakdownsResponse,
} from '../../lib/types';

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'WAITING':
      return 'Waiting';
    case 'PAID':
      return 'Paid';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REFUNDED':
      return 'Refunded';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'PENDING':
      return 'Pending';
    default:
      return status;
  }
}

function formatPaymentMethod(method: string): string {
  if (method === 'CASH') return 'Cash';
  if (method === 'UPI') return 'UPI';
  return method;
}

function formatSupplyType(supply: string): string {
  if (supply === 'INTRA_STATE') return 'Intra-state (CGST + SGST)';
  if (supply === 'INTER_STATE') return 'Inter-state (IGST)';
  return supply;
}

/** Keep invoice filters independent of period-wide breakdowns and exports. */
export function SalesPage() {
  const [search] = useSearchParams();
  const dates = reportRange(search);
  const [revision, setRevision] = useState(0);
  const [listError, setListError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [cashierId, setCashierId] = useState('');
  const [from, setFrom] = useState(dates.from);
  const [to, setTo] = useState(dates.to);

  const [pageTab, setPageTab] = useState<'invoices' | 'closings'>(search.get('view') === 'closings' ? 'closings' : 'invoices');
  const [closings, setClosings] = useState<DailyClosingRecord[]>([]);

  const [invoices, setInvoices] = useState<InvoiceListItem[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [breakdowns, setBreakdowns] = useState<SalesBreakdownsResponse | null>(null);
  const [categoryBreakdown, setCategoryBreakdown] = useState<
    Array<{ name: string; revenuePaise: number; qty: number }>
  >([]);
  const [breakdownTab, setBreakdownTab] = useState<'product' | 'category' | 'cashier' | 'payment'>(
    'product',
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [invoiceDetail, setInvoiceDetail] = useState<InvoiceDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmountRupees, setRefundAmountRupees] = useState('');
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'UPI_MANUAL'>('CASH');
  const [refundReason, setRefundReason] = useState('');
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const reversed = !!from && !!to && from > to;

  /** Reload both slices after a mutation, keeping the active filters intact. */
  function reload(): void {
    setError(null);
    setRevision(value => value + 1);
  }

  useEffect(() => {
    if (reversed) return;
    let active = true;
    setListError(null);
    setLoading(true);
    /** Debounce typing and ignore late results after changing a filter. */
    async function fetchInvoices(): Promise<void> {
      try {
        const rows = await api.sales.invoices({
          query: query.trim() || undefined, status: status || undefined,
          cashierId: cashierId || undefined, ...reportBounds({ from, to }),
        });
        if (active) setInvoices(rows);
      } catch (err) {
        if (active) {
          setInvoices([]);
          setListError(err instanceof ApiError ? err.message : 'Could not load invoices.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    const timer = window.setTimeout(fetchInvoices, query.trim() ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, status, cashierId, from, to, reversed, revision]);

  useEffect(() => {
    if (reversed) return;
    let active = true;
    const bounds = reportBounds({ from, to });
    setBreakdowns(null);
    setSummaryError(null);
    Promise.all([api.sales.breakdowns(bounds), api.dashboard.overview(bounds)])
      .then(([summary, overview]) => {
        if (!active) return;
        setBreakdowns(summary);
        setCategoryBreakdown(overview.categoryWiseSales);
      })
      .catch((err: unknown) => {
        if (active) setSummaryError(err instanceof ApiError ? err.message : 'Could not load sales breakdowns.');
      });
    return () => { active = false; };
  }, [from, to, reversed, revision]);

  const [closingError, setClosingError] = useState(false);
  const [cashierError, setCashierError] = useState(false);
  useEffect(() => {
    let active = true;
    setClosingError(false);
    setCashierError(false);
    api.employees.list()
      .then(rows => { if (active) setEmployees(rows); })
      .catch(() => { if (active) setCashierError(true); });
    api.dashboard.cashClosings()
      .then(result => {
        if (!Array.isArray(result.closings)) throw new Error('Missing cash closing records.');
        if (active) setClosings(result.closings);
      })
      .catch(() => { if (active) setClosingError(true); });
    return () => { active = false; };
  }, [revision]);

  async function openInvoiceDrawer(invoiceId: string) {
    setSelectedInvoiceId(invoiceId);
    setInvoiceDetail(null);
    setDetailLoading(true);
    try {
      const detail = await api.sales.invoiceDetail(invoiceId);
      setInvoiceDetail(detail);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load invoice detail.');
      setSelectedInvoiceId(null);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleExport(format: 'csv' | 'xlsx' | 'pdf') {
    setExporting(format);
    setError(null);
    try {
      await api.sales.exportReport({
        format,
        ...reportBounds({ from, to }),
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to export ${format.toUpperCase()}.`);
    } finally {
      setExporting(null);
    }
  }

  function openRefundModal() {
    if (!invoiceDetail) return;
    const alreadyRefunded = invoiceDetail.refunds.reduce((s, r) => s + r.amountPaise, 0);
    const remaining = Math.max(0, invoiceDetail.invoice.grandTotalPaise - alreadyRefunded);
    setRefundAmountRupees((remaining / 100).toFixed(2));
    setRefundMethod('CASH');
    setRefundReason('');
    setRefundError(null);
    setRefundOpen(true);
  }

  async function submitRefund(e: FormEvent) {
    e.preventDefault();
    if (!invoiceDetail) return;
    setRefundError(null);

    let amountPaise: number;
    try {
      amountPaise = parseRupeesToPaise(refundAmountRupees);
    } catch {
      setRefundError('Enter a valid rupee amount (e.g. 180.00).');
      return;
    }
    if (amountPaise <= 0) {
      setRefundError('Refund amount must be greater than zero.');
      return;
    }
    if (refundReason.trim().length < 3) {
      setRefundError('Enter a refund reason (at least 3 characters).');
      return;
    }

    setRefundSubmitting(true);
    try {
      await api.sales.issueRefund(invoiceDetail.invoice.id, {
        amountPaise,
        refundMethod,
        reason: refundReason.trim(),
      });
      setRefundOpen(false);
      await openInvoiceDrawer(invoiceDetail.invoice.id);
      reload();
    } catch (err) {
      setRefundError(err instanceof ApiError ? err.message : 'Failed to issue refund.');
    } finally {
      setRefundSubmitting(false);
    }
  }

  async function submitCancelInvoice(e: FormEvent) {
    e.preventDefault();
    if (!invoiceDetail) return;
    setCancelError(null);
    if (cancelReason.trim().length < 3) {
      setCancelError('Enter a cancellation reason (at least 3 characters).');
      return;
    }
    setCancelSubmitting(true);
    try {
      await api.sales.cancelInvoice(invoiceDetail.invoice.id, cancelReason.trim());
      setCancelOpen(false);
      setCancelReason('');
      await openInvoiceDrawer(invoiceDetail.invoice.id);
      reload();
    } catch (err) {
      setCancelError(err instanceof ApiError ? err.message : 'Failed to cancel invoice.');
    } finally {
      setCancelSubmitting(false);
    }
  }

  function resetFilters() {
    setQuery('');
    setStatus('');
    setCashierId('');
    setFrom(monthStartIsoDate());
    setTo(todayIsoDate());
  }

  const alreadyRefundedPaise =
    invoiceDetail?.refunds.reduce((s, r) => s + Number(r.amountPaise), 0) ?? 0;
  const remainingRefundablePaise = invoiceDetail
    ? Math.max(0, Number(invoiceDetail.invoice.grandTotalPaise) - alreadyRefundedPaise)
    : 0;
  const canRefund =
    invoiceDetail &&
    ['PAID', 'COMPLETED'].includes(invoiceDetail.invoice.status) &&
    remainingRefundablePaise > 0;
  const canCancel =
    invoiceDetail &&
    ['WAITING', 'PAID', 'COMPLETED'].includes(invoiceDetail.invoice.status);

  return (
    <div>
      <PageHeader
        title="Sales & invoices"
        description="Search synced invoices and issue refunds. Exports cover the full date range."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={exporting !== null || reversed}
                onClick={() => void handleExport(fmt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-raised px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-field disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {exporting === fmt ? 'Exporting...' : `Export ${fmt.toUpperCase()}`}
              </button>
            ))}
          </div>
        }
      />

      {/* View Switcher */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-line bg-panel p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setPageTab('invoices')}
            className={`rounded-md px-3.5 py-1.5 transition-colors ${
              pageTab === 'invoices'
                ? 'bg-tint text-link'
                : 'text-copy hover:bg-surface hover:text-ink'
            }`}
          >
            Invoices {loading || reversed ? '' : `(${invoices.length})`}
          </button>
          <button
            type="button"
            onClick={() => setPageTab('closings')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 transition-colors ${
              pageTab === 'closings'
                ? 'bg-tint text-link'
                : 'text-copy hover:bg-surface hover:text-ink'
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            Daily closings ({closings.length})
          </button>
        </div>

        {pageTab === 'invoices' && (query || status || cashierId || from !== monthStartIsoDate() || to !== todayIsoDate()) && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-semibold text-link hover:underline"
          >
            Reset filters
          </button>
        )}
      </div>

      {pageTab === 'closings' ? (
        closingError ? <ErrorAlert message="Could not load daily closings." onRetry={reload} /> : closings.length === 0 ? (
          <EmptyState
            title="No daily cash closings synced yet"
            description="End-of-shift cash closings submitted on the POS terminal appear here permanently."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-panel">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface font-semibold text-copy">
                  <tr>
                    <th className="px-4 py-3">Business Date</th>
                    <th className="px-4 py-3">Closed By</th>
                    <th className="px-4 py-3 text-right">Invoices</th>
                    <th className="px-4 py-3 text-right">Cash</th>
                    <th className="px-4 py-3 text-right">UPI</th>
                    <th className="px-4 py-3 text-right">Expected Cash</th>
                    <th className="px-4 py-3 text-right">Actual Cash</th>
                    <th className="px-4 py-3 text-right">Variance</th>
                    <th className="px-4 py-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {closings.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-surface">
                      <td className="px-4 py-3 font-mono font-semibold text-ink">
                        {c.businessDate}
                      </td>
                      <td className="px-4 py-3 text-copy">
                        <div className="text-ink">{c.closedByName ?? 'Cashier'}</div>
                        <div className="text-[11px] text-muted">
                          {formatDateTime(c.closedAt)}
                        </div>
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right text-copy">
                        {c.totalInvoices}
                      </td>
                      <td className="px-4 py-3 text-right text-copy">
                        <MoneyText paise={c.cashCollectionsPaise} />
                      </td>
                      <td className="px-4 py-3 text-right text-copy">
                        <MoneyText paise={c.upiCollectionsPaise} />
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-ink">
                        <MoneyText paise={c.expectedCashPaise} />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-link">
                        <MoneyText paise={c.actualCashPaise} />
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold ${
                          c.cashDifferencePaise === 0 ? 'text-good' : 'text-danger'
                        }`}
                      >
                        <MoneyText paise={c.cashDifferencePaise} />
                      </td>
                      <td className="max-w-xs px-4 py-3 text-copy">{c.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <>
          {/* Filter Bar */}
          <div className="mb-6 grid gap-3 rounded-xl border border-line bg-panel p-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search by invoice number" placeholder="Invoice number…"
                className="w-full rounded-lg border border-edge bg-field py-2 pr-3 pl-9 text-xs text-ink placeholder:text-muted focus:border-link focus:outline-none"
              />
            </div>

            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Filter by invoice status"
              className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
            >
              <option value="">All statuses</option>
              <option value="WAITING">Waiting</option>
              <option value="PAID">Paid</option>
              <option value="COMPLETED">Completed</option>
              <option value="REFUNDED">Refunded</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <select
              value={cashierId}
              disabled={cashierError && !cashierId}
              onChange={(e) => setCashierId(e.target.value)}
              aria-label="Filter by cashier"
              className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
            >
              <option value="">All Cashiers</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} (@{emp.username})
                </option>
              ))}
            </select>

            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              aria-label="From date"
              className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
            />

            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              aria-label="To date"
              className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
            />
          </div>

          {reversed && <p className="mb-4 text-danger" role="alert">Choose an end date on or after the start date.</p>}
          {cashierError && <ErrorAlert message="Cashier filter unavailable." onRetry={reload} />}
          {error && <ErrorAlert message={error} onRetry={reload} />}
          {/* Invoices Table */}
          {reversed ? null : listError ? <ErrorAlert message={listError} onRetry={reload} /> : loading ? (
            <LoadingState label="Loading synchronized invoices..." />
          ) : invoices.length === 0 ? (
            <EmptyState
              title="No invoices found"
              description="Try broadening the date window or clearing status/cashier filters."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-panel">
              <div className="max-h-[62vh] overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 border-b border-line bg-surface text-xs font-semibold text-copy">
                    <tr>
                      <th className="px-4 py-3">Invoice #</th>
                      <th className="px-4 py-3">Issued At</th>
                      <th className="px-4 py-3">Cashier</th>
                      <th className="px-4 py-3">Payments</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Taxable</th>
                      <th className="px-4 py-3 text-right">GST</th>
                      <th className="px-4 py-3 text-right">Grand Total</th>
                      <th className="px-4 py-3 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {invoices.map((inv) => {
                      const totalGst =
                        Number(inv.cgstPaise) + Number(inv.sgstPaise) + Number(inv.igstPaise);
                      return (
                        <tr key={inv.id} className="transition-colors hover:bg-surface">
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-ink">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted">
                            {formatDateTime(inv.issuedAt)}
                          </td>
                          <td className="px-4 py-3 text-xs text-copy">{inv.cashierName}</td>
                          <td className="px-4 py-3 text-xs text-copy">
                            {inv.payments.length > 0
                              ? inv.payments.map((p) => formatPaymentMethod(p.paymentMethod)).join(' + ')
                              : '—'}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill tone={invoiceStatusTone(inv.status)}>
                              {formatStatusLabel(inv.status)}
                            </StatusPill>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-copy">
                            <MoneyText paise={inv.taxablePaise} />
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-copy">
                            <MoneyText paise={totalGst} />
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-link">
                            <MoneyText paise={inv.grandTotalPaise} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void openInvoiceDrawer(inv.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-edge bg-raised px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-field"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {summaryError && <ErrorAlert message={summaryError} onRetry={reload} />}
          {/* Breakdowns Card */}
          {!reversed && breakdowns && (
            <section className="mt-6 rounded-xl border border-line bg-panel p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <h2 className="text-sm font-semibold text-ink">Sales breakdowns · All invoices in period</h2>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['product', 'By Product'],
                      ['category', 'By Category'],
                      ['cashier', 'By Cashier'],
                      ['payment', 'By Payment Method'],
                    ] as const
                  ).map(([tabKey, tabLabel]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setBreakdownTab(tabKey)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        breakdownTab === tabKey
                          ? 'bg-tint text-link'
                          : 'bg-raised text-copy hover:bg-field hover:text-ink'
                      }`}
                    >
                      {tabLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                {breakdownTab === 'product' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-muted">
                      <tr>
                        <th className="pb-2 font-semibold">Product</th>
                        <th className="pb-2 text-right font-semibold">Qty Sold</th>
                        <th className="pb-2 text-right font-semibold">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {breakdowns.productWise.slice(0, 10).map((row) => (
                        <tr key={row.productName}>
                          <td className="py-2 font-medium text-ink">{row.productName}</td>
                          <td className="tabular-nums py-2 text-right text-copy">{row.qty}</td>
                          <td className="py-2 text-right font-semibold text-link">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.productWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-muted">
                            No product breakdown data in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'category' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-muted">
                      <tr>
                        <th className="pb-2 font-semibold">Category</th>
                        <th className="pb-2 text-right font-semibold">Items Sold</th>
                        <th className="pb-2 text-right font-semibold">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {categoryBreakdown.map((row) => (
                        <tr key={row.name}>
                          <td className="py-2 font-medium text-ink">{row.name}</td>
                          <td className="tabular-nums py-2 text-right text-copy">{row.qty}</td>
                          <td className="py-2 text-right font-semibold text-link">
                            <MoneyText paise={row.revenuePaise} />
                          </td>
                        </tr>
                      ))}
                      {categoryBreakdown.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-muted">
                            No category sales recorded in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'cashier' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-muted">
                      <tr>
                        <th className="pb-2 font-semibold">Cashier</th>
                        <th className="pb-2 text-right font-semibold">Invoices</th>
                        <th className="pb-2 text-right font-semibold">Total Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {breakdowns.cashierWise.map((row) => (
                        <tr key={row.cashierName}>
                          <td className="py-2 font-medium text-ink">{row.cashierName}</td>
                          <td className="tabular-nums py-2 text-right text-copy">
                            {row.invoices}
                          </td>
                          <td className="py-2 text-right font-semibold text-link">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.cashierWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-muted">
                            No cashier activity in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'payment' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-muted">
                      <tr>
                        <th className="pb-2 font-semibold">Payment Method (Cash / Manual UPI)</th>
                        <th className="pb-2 text-right font-semibold">Confirmed Count</th>
                        <th className="pb-2 text-right font-semibold">Total Collected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {breakdowns.paymentWise.map((row) => (
                        <tr key={row.method}>
                          <td className="py-2 font-medium text-ink">
                            {row.method === 'UPI' ? 'UPI (Manual Box Confirmed)' : row.method}
                          </td>
                          <td className="tabular-nums py-2 text-right text-copy">{row.count}</td>
                          <td className="py-2 text-right font-semibold text-link">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.paymentWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-muted">
                            No confirmed payments in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}

        </>
      )}

      {/* Invoice Detail Drawer */}
      <Drawer
        open={selectedInvoiceId !== null}
        onClose={() => setSelectedInvoiceId(null)}
        title={
          invoiceDetail
            ? `Invoice ${invoiceDetail.invoice.invoiceNumber}`
            : 'Invoice Snapshot'
        }
        subtitle={
          invoiceDetail
            ? `${invoiceDetail.invoice.shopNameSnapshot} · FY ${invoiceDetail.invoice.financialYear}`
            : undefined
        }
      >
        {detailLoading && <LoadingState label="Loading immutable invoice snapshot..." />}
        {invoiceDetail && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3.5">
              <div>
                <div className="text-xs text-muted">Status &amp; Supply Type</div>
                <div className="mt-1 flex items-center gap-2">
                  <StatusPill tone={invoiceStatusTone(invoiceDetail.invoice.status)}>
                    {formatStatusLabel(invoiceDetail.invoice.status)}
                  </StatusPill>
                  <span className="text-xs font-medium text-copy">
                    {formatSupplyType(invoiceDetail.invoice.supplyType)}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {canCancel && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelReason('');
                      setCancelError(null);
                      setCancelOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-rose-500/25"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Cancel Invoice
                  </button>
                )}
                {canRefund && (
                  <button
                    type="button"
                    onClick={openRefundModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-action px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-action-hover"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Issue Authorized Refund
                  </button>
                )}
              </div>
            </div>

            {/* Line Items */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Immutable Line Items
              </h3>
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-surface text-copy">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">HSN</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Taxable</th>
                      <th className="px-3 py-2 text-right">GST</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {invoiceDetail.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-ink">
                            {item.productNameSnapshot}
                            {item.variantNameSnapshot ? ` (${item.variantNameSnapshot})` : ''}
                          </div>
                          <div className="text-[11px] text-muted">
                            {item.taxCategorySnapshot}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-copy">
                          {item.hsnSacSnapshot}
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right text-copy">
                          {item.quantity}
                        </td>
                        <td className="px-3 py-2 text-right text-copy">
                          <MoneyText paise={item.taxableValuePaise} />
                        </td>
                        <td className="px-3 py-2 text-right text-muted">
                          {item.igstAmountPaise > 0 ? (
                            <>
                              IGST ({formatBps(item.igstRateBps)}):{' '}
                              <MoneyText paise={item.igstAmountPaise} />
                            </>
                          ) : (
                            <>
                              C+S ({formatBps(item.cgstRateBps + item.sgstRateBps)}):{' '}
                              <MoneyText paise={item.cgstAmountPaise + item.sgstAmountPaise} />
                            </>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-ink">
                          <MoneyText paise={item.lineTotalPaise} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Totals Breakdown */}
            <div className="rounded-lg border border-line bg-surface p-4 text-xs">
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted">Subtotal</span>
                  <MoneyText paise={invoiceDetail.invoice.subtotalPaise} className="text-ink" />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Discount</span>
                  <MoneyText paise={-invoiceDetail.invoice.discountPaise} className="text-copy" />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Taxable Value</span>
                  <MoneyText paise={invoiceDetail.invoice.taxablePaise} className="text-ink" />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">CGST / SGST / IGST</span>
                  <span className="text-copy">
                    <MoneyText paise={invoiceDetail.invoice.cgstPaise} /> /{' '}
                    <MoneyText paise={invoiceDetail.invoice.sgstPaise} /> /{' '}
                    <MoneyText paise={invoiceDetail.invoice.igstPaise} />
                  </span>
                </div>
                <div className="flex justify-between border-t border-line pt-2 text-sm font-bold text-link">
                  <span>Grand Total</span>
                  <MoneyText paise={invoiceDetail.invoice.grandTotalPaise} />
                </div>
              </div>
            </div>

            {/* Payments */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Payments (Cash &amp; Manually Confirmed UPI)
              </h3>
              <div className="space-y-2">
                {invoiceDetail.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-ink">
                        {formatPaymentMethod(p.paymentMethod)}
                      </span>{' '}
                      <StatusPill
                        tone={p.manualConfirmationStatus === 'CONFIRMED' ? 'emerald' : 'amber'}
                      >
                        {formatStatusLabel(p.manualConfirmationStatus)}
                      </StatusPill>
                      {p.referenceNote && (
                        <div className="mt-0.5 text-[11px] text-muted">
                          Ref: {p.referenceNote}
                        </div>
                      )}
                    </div>
                    <MoneyText paise={p.amountPaise} className="font-semibold text-ink" />
                  </div>
                ))}
              </div>
            </div>

            {/* Refunds & Credit Notes */}
            {(invoiceDetail.refunds.length > 0 || invoiceDetail.creditNotes.length > 0) && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                  Refunds &amp; GST Credit Notes
                </h3>
                <div className="space-y-2">
                  {invoiceDetail.creditNotes.map((cn) => (
                    <div
                      key={cn.id}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/15 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold text-danger">
                        <span className="font-mono">{cn.creditNoteNumber}</span>
                        <MoneyText paise={cn.totalPaise} />
                      </div>
                      <div className="mt-1 text-danger/90">{cn.reason}</div>
                      <div className="mt-1 text-[11px] text-danger">
                        Issued {formatDateTime(cn.issuedAt)} · Taxable{' '}
                        <MoneyText paise={cn.taxablePaise} /> · CGST{' '}
                        <MoneyText paise={cn.cgstPaise} /> · SGST <MoneyText paise={cn.sgstPaise} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Refund Modal */}
      <Modal
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        title="Issue Authorized Refund"
        subtitle={
          invoiceDetail
            ? `Invoice ${invoiceDetail.invoice.invoiceNumber} · Max refundable: ${(remainingRefundablePaise / 100).toFixed(2)} INR`
            : undefined
        }
      >
        <form onSubmit={submitRefund} className="space-y-4">
          {refundError && <ErrorAlert message={refundError} />}

          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">
              Refund Amount (INR)
            </label>
            <input
              type="text"
              value={refundAmountRupees}
              onChange={(e) => setRefundAmountRupees(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-sm text-ink tabular-nums focus:border-link focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">
              Refund Method
            </label>
            <select
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as 'CASH' | 'UPI_MANUAL')}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-sm text-ink focus:border-link focus:outline-none"
            >
              <option value="CASH">Cash Refund</option>
              <option value="UPI_MANUAL">Manual UPI Refund</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">
              Audit Reason
            </label>
            <textarea
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              rows={3}
              placeholder="Explain why this refund and GST credit note are being issued..."
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-link focus:outline-none"
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRefundOpen(false)}
              className="rounded-lg border border-edge bg-raised px-4 py-2 text-xs font-semibold text-ink hover:bg-field"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={refundSubmitting}
              className="rounded-lg bg-action px-4 py-2 text-xs font-semibold text-white hover:bg-action-hover disabled:opacity-50"
            >
              {refundSubmitting ? 'Issuing Credit Note...' : 'Confirm Refund & Credit Note'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Cancel Invoice Modal */}
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel Invoice"
        subtitle={
          invoiceDetail ? `Invoice ${invoiceDetail.invoice.invoiceNumber}` : undefined
        }
      >
        <form onSubmit={submitCancelInvoice} className="space-y-4">
          {cancelError && <ErrorAlert message={cancelError} />}
          <p className="text-xs text-copy">
            Cancelling an invoice marks it CANCELLED permanently and records your reason in the
            audit log. No extra admin approval gate is required. To reverse money collected on a
            paid or completed invoice with a GST credit note, use Issue Authorized Refund instead.
          </p>
          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">
              Cancellation Reason
            </label>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              placeholder="Explain why this invoice is being cancelled..."
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-link focus:outline-none"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCancelOpen(false)}
              className="rounded-lg border border-edge bg-raised px-4 py-2 text-xs font-semibold text-ink hover:bg-field"
            >
              Keep Invoice
            </button>
            <button
              type="submit"
              disabled={cancelSubmitting}
              className="rounded-lg border border-rose-500/40 bg-rose-600 px-4 py-2 text-xs font-semibold text-ink hover:bg-rose-500 disabled:opacity-50"
            >
              {cancelSubmitting ? 'Cancelling...' : 'Confirm Cancellation'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
