import { useCallback, useEffect, useState, type FormEvent } from 'react';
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

export function SalesPage() {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [cashierId, setCashierId] = useState('');
  const [from, setFrom] = useState(monthStartIsoDate());
  const [to, setTo] = useState(todayIsoDate());

  const [pageTab, setPageTab] = useState<'invoices' | 'closings'>('invoices');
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

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError(null);
    const fromIso = from ? `${from}T00:00:00+05:30` : undefined;
    const toIso = to ? `${to}T23:59:59.999+05:30` : undefined;

    try {
      const [invList, bd, dash, emps, closingRes] = await Promise.all([
        api.sales.invoices({
          query: query || undefined,
          status: status || undefined,
          cashierId: cashierId || undefined,
          from: fromIso,
          to: toIso,
        }),
        api.sales.breakdowns({ from: fromIso, to: toIso }),
        api.dashboard.overview({ from: fromIso, to: toIso }),
        api.employees.list().catch(() => [] as EmployeeRecord[]),
        api.dashboard.cashClosings().catch(() => ({ closings: [] as DailyClosingRecord[], sessions: [] })),
      ]);
      setInvoices(invList);
      setBreakdowns(bd);
      setCategoryBreakdown(dash.categoryWiseSales);
      setEmployees(emps);
      setClosings(closingRes.closings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load sales records.');
    } finally {
      setLoading(false);
    }
  }, [query, status, cashierId, from, to]);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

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
        from: from ? `${from}T00:00:00+05:30` : undefined,
        to: to ? `${to}T23:59:59.999+05:30` : undefined,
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
      await loadSales();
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
      await loadSales();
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
        title="Sales, Invoices & Refunds"
        description="Immutable synced invoices, GST breakups, authorized refunds with GST credit notes, and multi-format report exports."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExport(fmt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750] disabled:opacity-50"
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
        <div className="inline-flex rounded-lg border border-[#344158] bg-[#1A2539] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setPageTab('invoices')}
            className={`rounded-md px-3.5 py-1.5 transition-colors ${
              pageTab === 'invoices'
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            Invoices &amp; Breakdowns ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setPageTab('closings')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 transition-colors ${
              pageTab === 'closings'
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            Daily Cash Closings ({closings.length})
          </button>
        </div>

        {pageTab === 'invoices' && (query || status || cashierId) && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-semibold text-[#E7BB58] hover:underline"
          >
            Reset filters
          </button>
        )}
      </div>

      {pageTab === 'closings' ? (
        closings.length === 0 ? (
          <EmptyState
            title="No daily cash closings synced yet"
            description="End-of-shift cash closings submitted on the POS terminal appear here permanently."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#344158] bg-[#202B40] font-semibold text-[#B8C4D9]">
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
                <tbody className="divide-y divide-[#344158]">
                  {closings.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-[#202B40]">
                      <td className="px-4 py-3 font-mono font-semibold text-[#F2F5FC]">
                        {c.businessDate}
                      </td>
                      <td className="px-4 py-3 text-[#B8C4D9]">
                        <div className="text-[#F2F5FC]">{c.closedByName ?? 'Cashier'}</div>
                        <div className="text-[11px] text-[#8295C1]">
                          {formatDateTime(c.closedAt)}
                        </div>
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right text-[#B8C4D9]">
                        {c.totalInvoices}
                      </td>
                      <td className="px-4 py-3 text-right text-[#B8C4D9]">
                        <MoneyText paise={c.cashCollectionsPaise} />
                      </td>
                      <td className="px-4 py-3 text-right text-[#B8C4D9]">
                        <MoneyText paise={c.upiCollectionsPaise} />
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-[#F2F5FC]">
                        <MoneyText paise={c.expectedCashPaise} />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#E7BB58]">
                        <MoneyText paise={c.actualCashPaise} />
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold ${
                          c.cashDifferencePaise === 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        <MoneyText paise={c.cashDifferencePaise} />
                      </td>
                      <td className="max-w-xs px-4 py-3 text-[#B8C4D9]">{c.remarks || '—'}</td>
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
          <div className="mb-6 grid gap-3 rounded-xl border border-[#344158] bg-[#1A2539] p-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Invoice #..."
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-xs text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>

            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Filter by invoice status"
              className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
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
              onChange={(e) => setCashierId(e.target.value)}
              aria-label="Filter by cashier"
              className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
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
              className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />

            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              aria-label="To date"
              className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>

          {error && (
            <div className="mb-6">
              <ErrorAlert message={error} onRetry={() => void loadSales()} />
            </div>
          )}

          {/* Breakdowns Card */}
          {breakdowns && (
            <section className="mb-6 rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#344158] pb-3">
                <h2 className="text-sm font-semibold text-[#F2F5FC]">Sales Breakdowns</h2>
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
                          ? 'bg-[#243E8C] text-[#F2F5FC]'
                          : 'bg-[#252F43] text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]'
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
                    <thead className="border-b border-[#344158] text-[#8295C1]">
                      <tr>
                        <th className="pb-2 font-semibold">Product</th>
                        <th className="pb-2 text-right font-semibold">Qty Sold</th>
                        <th className="pb-2 text-right font-semibold">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {breakdowns.productWise.slice(0, 10).map((row) => (
                        <tr key={row.productName}>
                          <td className="py-2 font-medium text-[#F2F5FC]">{row.productName}</td>
                          <td className="tabular-nums py-2 text-right text-[#B8C4D9]">{row.qty}</td>
                          <td className="py-2 text-right font-semibold text-[#E7BB58]">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.productWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-[#8295C1]">
                            No product breakdown data in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'category' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#8295C1]">
                      <tr>
                        <th className="pb-2 font-semibold">Category</th>
                        <th className="pb-2 text-right font-semibold">Items Sold</th>
                        <th className="pb-2 text-right font-semibold">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {categoryBreakdown.map((row) => (
                        <tr key={row.name}>
                          <td className="py-2 font-medium text-[#F2F5FC]">{row.name}</td>
                          <td className="tabular-nums py-2 text-right text-[#B8C4D9]">{row.qty}</td>
                          <td className="py-2 text-right font-semibold text-[#E7BB58]">
                            <MoneyText paise={row.revenuePaise} />
                          </td>
                        </tr>
                      ))}
                      {categoryBreakdown.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-[#8295C1]">
                            No category sales recorded in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'cashier' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#8295C1]">
                      <tr>
                        <th className="pb-2 font-semibold">Cashier</th>
                        <th className="pb-2 text-right font-semibold">Invoices</th>
                        <th className="pb-2 text-right font-semibold">Total Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {breakdowns.cashierWise.map((row) => (
                        <tr key={row.cashierName}>
                          <td className="py-2 font-medium text-[#F2F5FC]">{row.cashierName}</td>
                          <td className="tabular-nums py-2 text-right text-[#B8C4D9]">
                            {row.invoices}
                          </td>
                          <td className="py-2 text-right font-semibold text-[#E7BB58]">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.cashierWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-[#8295C1]">
                            No cashier activity in selected range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {breakdownTab === 'payment' && (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#8295C1]">
                      <tr>
                        <th className="pb-2 font-semibold">Payment Method (Cash / Manual UPI)</th>
                        <th className="pb-2 text-right font-semibold">Confirmed Count</th>
                        <th className="pb-2 text-right font-semibold">Total Collected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {breakdowns.paymentWise.map((row) => (
                        <tr key={row.method}>
                          <td className="py-2 font-medium text-[#F2F5FC]">
                            {row.method === 'UPI' ? 'UPI (Manual Box Confirmed)' : row.method}
                          </td>
                          <td className="tabular-nums py-2 text-right text-[#B8C4D9]">{row.count}</td>
                          <td className="py-2 text-right font-semibold text-[#E7BB58]">
                            <MoneyText paise={row.totalPaise} />
                          </td>
                        </tr>
                      ))}
                      {breakdowns.paymentWise.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-[#8295C1]">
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

          {/* Invoices Table */}
          {loading ? (
            <LoadingState label="Loading synchronized invoices..." />
          ) : invoices.length === 0 ? (
            <EmptyState
              title="No invoices found"
              description="Try broadening the date window or clearing status/cashier filters."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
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
                  <tbody className="divide-y divide-[#344158]">
                    {invoices.map((inv) => {
                      const totalGst =
                        Number(inv.cgstPaise) + Number(inv.sgstPaise) + Number(inv.igstPaise);
                      return (
                        <tr key={inv.id} className="transition-colors hover:bg-[#202B40]">
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-[#F2F5FC]">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#8295C1]">
                            {formatDateTime(inv.issuedAt)}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#B8C4D9]">{inv.cashierName}</td>
                          <td className="px-4 py-3 text-xs text-[#B8C4D9]">
                            {inv.payments.length > 0
                              ? inv.payments.map((p) => formatPaymentMethod(p.paymentMethod)).join(' + ')
                              : '—'}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill tone={invoiceStatusTone(inv.status)}>
                              {formatStatusLabel(inv.status)}
                            </StatusPill>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-[#B8C4D9]">
                            <MoneyText paise={inv.taxablePaise} />
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-[#B8C4D9]">
                            <MoneyText paise={totalGst} />
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-[#E7BB58]">
                            <MoneyText paise={inv.grandTotalPaise} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void openInvoiceDrawer(inv.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 text-xs font-medium text-[#F2F5FC] transition-colors hover:bg-[#293750]"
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#344158] bg-[#202B40] p-3.5">
              <div>
                <div className="text-xs text-[#8295C1]">Status &amp; Supply Type</div>
                <div className="mt-1 flex items-center gap-2">
                  <StatusPill tone={invoiceStatusTone(invoiceDetail.invoice.status)}>
                    {formatStatusLabel(invoiceDetail.invoice.status)}
                  </StatusPill>
                  <span className="text-xs font-medium text-[#B8C4D9]">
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
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Cancel Invoice
                  </button>
                )}
                {canRefund && (
                  <button
                    type="button"
                    onClick={openRefundModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3 py-1.5 text-xs font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Issue Authorized Refund
                  </button>
                )}
              </div>
            </div>

            {/* Line Items */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
                Immutable Line Items
              </h3>
              <div className="overflow-x-auto rounded-lg border border-[#344158]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#344158] bg-[#202B40] text-[#B8C4D9]">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">HSN</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Taxable</th>
                      <th className="px-3 py-2 text-right">GST</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#344158]">
                    {invoiceDetail.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-[#F2F5FC]">
                            {item.productNameSnapshot}
                            {item.variantNameSnapshot ? ` (${item.variantNameSnapshot})` : ''}
                          </div>
                          <div className="text-[11px] text-[#8295C1]">
                            {item.taxCategorySnapshot}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[#B8C4D9]">
                          {item.hsnSacSnapshot}
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right text-[#B8C4D9]">
                          {item.quantity}
                        </td>
                        <td className="px-3 py-2 text-right text-[#B8C4D9]">
                          <MoneyText paise={item.taxableValuePaise} />
                        </td>
                        <td className="px-3 py-2 text-right text-[#8295C1]">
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
                        <td className="px-3 py-2 text-right font-semibold text-[#F2F5FC]">
                          <MoneyText paise={item.lineTotalPaise} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Totals Breakdown */}
            <div className="rounded-lg border border-[#344158] bg-[#202B40] p-4 text-xs">
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[#8295C1]">Subtotal</span>
                  <MoneyText paise={invoiceDetail.invoice.subtotalPaise} className="text-[#F2F5FC]" />
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8295C1]">Discount</span>
                  <MoneyText paise={-invoiceDetail.invoice.discountPaise} className="text-[#B8C4D9]" />
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8295C1]">Taxable Value</span>
                  <MoneyText paise={invoiceDetail.invoice.taxablePaise} className="text-[#F2F5FC]" />
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8295C1]">CGST / SGST / IGST</span>
                  <span className="text-[#B8C4D9]">
                    <MoneyText paise={invoiceDetail.invoice.cgstPaise} /> /{' '}
                    <MoneyText paise={invoiceDetail.invoice.sgstPaise} /> /{' '}
                    <MoneyText paise={invoiceDetail.invoice.igstPaise} />
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#344158] pt-2 text-sm font-bold text-[#E7BB58]">
                  <span>Grand Total</span>
                  <MoneyText paise={invoiceDetail.invoice.grandTotalPaise} />
                </div>
              </div>
            </div>

            {/* Payments */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
                Payments (Cash &amp; Manually Confirmed UPI)
              </h3>
              <div className="space-y-2">
                {invoiceDetail.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-[#F2F5FC]">
                        {formatPaymentMethod(p.paymentMethod)}
                      </span>{' '}
                      <StatusPill
                        tone={p.manualConfirmationStatus === 'CONFIRMED' ? 'emerald' : 'amber'}
                      >
                        {formatStatusLabel(p.manualConfirmationStatus)}
                      </StatusPill>
                      {p.referenceNote && (
                        <div className="mt-0.5 text-[11px] text-[#8295C1]">
                          Ref: {p.referenceNote}
                        </div>
                      )}
                    </div>
                    <MoneyText paise={p.amountPaise} className="font-semibold text-[#F2F5FC]" />
                  </div>
                ))}
              </div>
            </div>

            {/* Refunds & Credit Notes */}
            {(invoiceDetail.refunds.length > 0 || invoiceDetail.creditNotes.length > 0) && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
                  Refunds &amp; GST Credit Notes
                </h3>
                <div className="space-y-2">
                  {invoiceDetail.creditNotes.map((cn) => (
                    <div
                      key={cn.id}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/15 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold text-rose-200">
                        <span className="font-mono">{cn.creditNoteNumber}</span>
                        <MoneyText paise={cn.totalPaise} />
                      </div>
                      <div className="mt-1 text-rose-200/90">{cn.reason}</div>
                      <div className="mt-1 text-[11px] text-rose-300">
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
            <label className="mb-1 block text-xs font-semibold text-[#B8C4D9]">
              Refund Amount (INR)
            </label>
            <input
              type="text"
              value={refundAmountRupees}
              onChange={(e) => setRefundAmountRupees(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#B8C4D9]">
              Refund Method
            </label>
            <select
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as 'CASH' | 'UPI_MANUAL')}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            >
              <option value="CASH">Cash Refund</option>
              <option value="UPI_MANUAL">Manual UPI Refund</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#B8C4D9]">
              Audit Reason
            </label>
            <textarea
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              rows={3}
              placeholder="Explain why this refund and GST credit note are being issued..."
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRefundOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={refundSubmitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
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
          <p className="text-xs text-[#B8C4D9]">
            Cancelling an invoice marks it CANCELLED permanently and records your reason in the
            audit log. No extra admin approval gate is required. To reverse money collected on a
            paid or completed invoice with a GST credit note, use Issue Authorized Refund instead.
          </p>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#B8C4D9]">
              Cancellation Reason
            </label>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              placeholder="Explain why this invoice is being cancelled..."
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCancelOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Keep Invoice
            </button>
            <button
              type="submit"
              disabled={cancelSubmitting}
              className="rounded-lg border border-rose-500/40 bg-rose-600 px-4 py-2 text-xs font-semibold text-[#F2F5FC] hover:bg-rose-500 disabled:opacity-50"
            >
              {cancelSubmitting ? 'Cancelling...' : 'Confirm Cancellation'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
