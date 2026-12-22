import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Printer,
  RotateCcw,
  Ban,
  RefreshCw,
  FileText,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { InvoiceStatus } from '@bangin/shared-contracts';
import { AdminCredentialsFields, Modal, StatusPill } from '../../components/ui';
import {
  extractErrorMessage,
  formatBps,
  formatDateTime,
  formatPaise,
  paiseToRupeeInput,
  tryParseRupeesToPaise,
} from '../../lib/format';
import {
  ipc,
  type DeviceConfigDto,
  type InvoiceDetailDto,
  type InvoiceSummaryDto,
} from '../../lib/ipc';
import { ReceiptModal } from '../billing/ReceiptModal';

const INVOICE_STATUS_TONE: Record<
  InvoiceStatus,
  'neutral' | 'info' | 'success' | 'danger' | 'warning'
> = {
  WAITING: 'warning',
  PAID: 'success',
  COMPLETED: 'success',
  CANCELLED: 'danger',
  REFUNDED: 'warning',
};

const QUICK_CANCEL_REASONS = [
  'Customer changed mind',
  'Wrong item',
  'Duplicate order',
];

export function InvoicesView({
  deviceConfig,
  onMutated,
}: {
  deviceConfig: DeviceConfigDto;
  onMutated: () => void;
}) {
  const [invoices, setInvoices] = useState<InvoiceSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const [selectedDetail, setSelectedDetail] = useState<InvoiceDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Reprint preview modal
  const [reprintData, setReprintData] = useState<{
    detail: InvoiceDetailDto | undefined;
    title: string;
    docType: 'BILL' | 'INVOICE';
    widthMm: 58 | 80;
    text: string;
  } | null>(null);

  // Admin-verified Refund Modal
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmountStr, setRefundAmountStr] = useState('');
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'UPI_MANUAL'>('CASH');
  const [refundReason, setRefundReason] = useState('');
  const [refundAdminUser, setRefundAdminUser] = useState('');
  const [refundAdminPass, setRefundAdminPass] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Direct Cancel Modal (no Admin approval required)
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await ipc.listInvoices(
        query.trim() || null,
        statusFilter === 'ALL' ? null : statusFilter,
      );
      setInvoices(list);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  const openInvoiceDetail = async (invoiceId: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await ipc.getInvoiceDetail(invoiceId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleMarkCompleted = async (invoiceId: string, invoiceNumber: string) => {
    setActionBusy(true);
    setError(null);
    try {
      await ipc.updateBillingStatus({ invoiceId, status: 'COMPLETED' });
      setBannerMsg(`Invoice ${invoiceNumber} marked as Completed.`);
      if (selectedDetail && selectedDetail.invoice.id === invoiceId) {
        await openInvoiceDetail(invoiceId);
      }
      await loadInvoices();
      onMutated();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleReprint = async (
    invoiceId: string,
    invoiceNumber: string,
    docType: 'BILL' | 'INVOICE',
  ) => {
    setError(null);
    const widthMm: 58 | 80 = deviceConfig.printerWidthMm === 58 ? 58 : 80;
    try {
      const res = await ipc.reprintReceipt({ invoiceId, widthMm, docType });
      setReprintData({
        detail: selectedDetail?.invoice.id === invoiceId ? selectedDetail : undefined,
        title: `${docType === 'BILL' ? 'Customer Bill' : 'Tax Invoice'} — ${invoiceNumber}`,
        docType,
        widthMm,
        text: res.receiptText,
      });
      onMutated();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDetail) return;
    setActionError(null);
    const amountPaise = tryParseRupeesToPaise(refundAmountStr);
    if (
      amountPaise === null ||
      amountPaise <= 0 ||
      amountPaise > selectedDetail.invoice.grandTotalPaise
    ) {
      setActionError(
        `Enter a valid refund amount up to ${formatPaise(selectedDetail.invoice.grandTotalPaise)}.`,
      );
      return;
    }
    if (refundReason.trim().length < 3) {
      setActionError('Enter a refund reason (at least 3 characters).');
      return;
    }
    if (!refundAdminUser.trim() || !refundAdminPass) {
      setActionError('Administrator username and password are required.');
      return;
    }

    setActionBusy(true);
    try {
      const res = await ipc.authorizedRefundInvoice({
        invoiceId: selectedDetail.invoice.id,
        amountPaise,
        refundMethod,
        reason: refundReason.trim(),
        adminUsername: refundAdminUser.trim(),
        adminPassword: refundAdminPass,
      });
      setRefundOpen(false);
      setRefundAdminPass('');
      setRefundReason('');
      setBannerMsg(
        `Refund processed for ${selectedDetail.invoice.invoiceNumber} · Credit Note ${res.creditNoteNumber}`,
      );
      await openInvoiceDetail(selectedDetail.invoice.id);
      await loadInvoices();
      onMutated();
    } catch (err) {
      setActionError(extractErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDetail) return;
    setActionError(null);
    setActionBusy(true);
    try {
      await ipc.cancelInvoice({
        invoiceId: selectedDetail.invoice.id,
        reason: cancelReason.trim() || null,
      });
      setCancelOpen(false);
      setCancelReason('');
      setBannerMsg(
        `Invoice ${selectedDetail.invoice.invoiceNumber} cancelled with audit log.`,
      );
      await openInvoiceDetail(selectedDetail.invoice.id);
      await loadInvoices();
      onMutated();
    } catch (err) {
      setActionError(extractErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const canCancelSelected =
    selectedDetail !== null &&
    (selectedDetail.invoice.status === InvoiceStatus.WAITING ||
      selectedDetail.invoice.status === InvoiceStatus.PAID ||
      selectedDetail.invoice.status === InvoiceStatus.COMPLETED);

  const canRefundSelected =
    selectedDetail !== null &&
    (selectedDetail.invoice.status === InvoiceStatus.PAID ||
      selectedDetail.invoice.status === InvoiceStatus.COMPLETED);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[#111827] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#F2F5FC]">
            Invoices &amp; Immutable Snapshots
          </h1>
          <p className="text-xs text-[#8295C1]">
            Search invoices, print A4 tax invoices or thermal receipts, complete orders and process refunds
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8295C1]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search invoice # or cashier..."
              className="w-60 rounded-xl border border-[#46536A] bg-[#293750] py-2 pl-9 pr-3 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter invoices by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#46536A] bg-[#293750] px-3 py-2 text-xs font-bold text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="WAITING">Waiting</option>
            <option value="PAID">Paid</option>
            <option value="COMPLETED">Completed</option>
            <option value="REFUNDED">Refunded</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <button
            type="button"
            onClick={() => void loadInvoices()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#344158] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#46536A] hover:bg-[#293750]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm font-medium text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{bannerMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-xs font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#344158] bg-[#1A2539]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              <tr>
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Issued At</th>
                <th className="px-4 py-3">Cashier</th>
                <th className="px-4 py-3 text-right">Taxable</th>
                <th className="px-4 py-3 text-right">GST</th>
                <th className="px-4 py-3 text-right">Grand Total</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#344158]">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-[#8295C1]">
                    {loading ? 'Loading invoices...' : 'No invoices match your search.'}
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const gstTotal = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => void openInvoiceDetail(inv.id)}
                      className="cursor-pointer transition hover:bg-[#202B40]"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-[#F2F5FC]">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#8295C1]">
                        {formatDateTime(inv.issuedAt)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-[#F2F5FC]">
                        <div>{inv.cashierName ?? inv.cashierNameSnapshot ?? '—'}</div>
                        {inv.paymentSummary && (
                          <div className="text-[11px] text-[#8295C1]">
                            {inv.paymentSummary}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-xs tabular-nums text-[#B8C4D9]">
                        {formatPaise(inv.taxablePaise)}
                      </td>
                      <td className="px-4 py-3 text-right text-xs tabular-nums text-[#B8C4D9]">
                        {formatPaise(gstTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-[#E7BB58]">
                        {formatPaise(inv.grandTotalPaise)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={inv.status}
                          tone={INVOICE_STATUS_TONE[inv.status] ?? 'neutral'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {inv.status === InvoiceStatus.PAID && (
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleMarkCompleted(inv.id, inv.invoiceNumber);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Mark Completed
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void openInvoiceDetail(inv.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 text-xs font-bold text-[#F2F5FC] transition hover:border-[#E7BB58]"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Snapshot Detail Modal */}
      <Modal
        open={Boolean(selectedDetail) || detailLoading}
        onClose={() => setSelectedDetail(null)}
        title={
          selectedDetail
            ? `Invoice ${selectedDetail.invoice.invoiceNumber}`
            : 'Loading Invoice...'
        }
        subtitle={
          selectedDetail
            ? `Immutable Snapshot · Issued ${formatDateTime(selectedDetail.invoice.issuedAt)}`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {detailLoading && !selectedDetail ? (
          <div className="py-10 text-center text-sm text-[#8295C1]">
            Loading invoice snapshot...
          </div>
        ) : selectedDetail ? (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#344158] bg-[#202B40] p-4 sm:grid-cols-2">
              <div>
                <div className="text-xs font-bold uppercase text-[#8295C1]">
                  Shop Snapshot
                </div>
                <div className="mt-1 text-sm font-bold text-[#F2F5FC]">
                  {selectedDetail.invoice.shopNameSnapshot}
                </div>
                <div className="text-xs text-[#B8C4D9]">
                  {selectedDetail.invoice.shopAddressSnapshot}
                </div>
                {selectedDetail.invoice.shopGstinSnapshot && (
                  <div className="mt-0.5 font-mono text-xs text-[#B8C4D9]">
                    GSTIN: {selectedDetail.invoice.shopGstinSnapshot}
                  </div>
                )}
              </div>
              <div className="space-y-1 text-xs sm:text-right">
                <div>
                  <StatusPill
                    label={selectedDetail.invoice.status}
                    tone={
                      INVOICE_STATUS_TONE[selectedDetail.invoice.status] ?? 'neutral'
                    }
                  />
                </div>
                <div className="text-[#8295C1]">
                  Cashier:{' '}
                  <strong className="text-[#F2F5FC]">
                    {selectedDetail.invoice.cashierNameSnapshot}
                  </strong>
                </div>
                <div className="text-[#8295C1]">
                  Supply:{' '}
                  <strong className="text-[#B8C4D9]">
                    {selectedDetail.invoice.supplyType}
                  </strong>{' '}
                  · FY {selectedDetail.invoice.financialYear}
                </div>
              </div>
            </div>

            {/* Line Items Snapshot */}
            <div className="overflow-hidden rounded-xl border border-[#344158]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#344158] bg-[#202B40] font-bold text-[#8295C1]">
                  <tr>
                    <th className="px-3 py-2">Item (Snapshot)</th>
                    <th className="px-3 py-2">HSN</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Taxable</th>
                    <th className="px-3 py-2 text-right">GST</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#344158]">
                  {selectedDetail.items.map((item) => (
                    <tr key={item.id} className="bg-[#1A2539]">
                      <td className="px-3 py-2">
                        <div className="font-bold text-[#F2F5FC]">
                          {item.productNameSnapshot}
                          {item.variantNameSnapshot && ` (${item.variantNameSnapshot})`}
                        </div>
                        {item.addonsTotalPaise > 0 && (
                          <div className="text-[11px] text-[#8295C1]">
                            Addons: +{formatPaise(item.addonsTotalPaise)}/unit
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#8295C1]">
                        {item.hsnSacSnapshot}
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#F2F5FC]">
                        {item.quantity}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#B8C4D9]">
                        {formatPaise(item.taxableValuePaise)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#B8C4D9]">
                        {formatPaise(
                          item.cgstAmountPaise +
                            item.sgstAmountPaise +
                            item.igstAmountPaise,
                        )}
                        <div className="text-[10px] text-[#8295C1]">
                          {item.igstRateBps > 0
                            ? `IGST ${formatBps(item.igstRateBps)}`
                            : `${formatBps(item.cgstRateBps)} + ${formatBps(item.sgstRateBps)}`}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#F2F5FC]">
                        {formatPaise(item.lineTotalPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals & Payments */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-[#344158] bg-[#202B40] p-3.5">
                <div className="text-xs font-bold uppercase text-[#8295C1]">
                  Payments Recorded
                </div>
                {selectedDetail.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#252F43] px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#F2F5FC]">
                        {p.paymentMethod}
                      </span>
                      <span className="ml-2 text-[#8295C1]">
                        {p.manualConfirmationStatus}
                      </span>
                      {p.referenceNote && (
                        <div className="text-[11px] text-[#B8C4D9]">
                          Ref: {p.referenceNote}
                        </div>
                      )}
                    </div>
                    <div className="text-right font-bold tabular-nums text-[#F2F5FC]">
                      {formatPaise(p.amountPaise)}
                      {p.changePaise > 0 && (
                        <div className="text-[10px] text-[#8295C1]">
                          Change: {formatPaise(p.changePaise)}
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {selectedDetail.refunds.length > 0 && (
                  <div className="mt-2 border-t border-[#344158] pt-2">
                    <div className="text-xs font-bold uppercase text-[#E7BB58]">
                      Refunds &amp; Credit Notes
                    </div>
                    {selectedDetail.refunds.map((r) => (
                      <div key={r.id} className="mt-1 text-xs text-[#B8C4D9]">
                        {formatPaise(r.amountPaise)} ({r.refundMethod}) — {r.reason}
                      </div>
                    ))}
                    {selectedDetail.creditNotes.map((cn) => (
                      <div
                        key={cn.id}
                        className="mt-1 font-mono text-xs font-bold text-rose-300"
                      >
                        Credit Note: {cn.creditNoteNumber} ({formatPaise(cn.totalPaise)})
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5 rounded-xl border border-[#344158] bg-[#0B1220] p-3.5 text-xs tabular-nums">
                <div className="flex justify-between text-[#8295C1]">
                  <span>Subtotal</span>
                  <span className="text-[#F2F5FC]">
                    {formatPaise(selectedDetail.invoice.subtotalPaise)}
                  </span>
                </div>
                {selectedDetail.invoice.discountPaise > 0 && (
                  <div className="flex justify-between text-rose-300">
                    <span>Discount</span>
                    <span>-{formatPaise(selectedDetail.invoice.discountPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between text-[#8295C1]">
                  <span>Taxable Value</span>
                  <span className="text-[#B8C4D9]">
                    {formatPaise(selectedDetail.invoice.taxablePaise)}
                  </span>
                </div>
                <div className="flex justify-between text-[#8295C1]">
                  <span>CGST + SGST + IGST</span>
                  <span className="text-[#B8C4D9]">
                    {formatPaise(
                      selectedDetail.invoice.cgstPaise +
                        selectedDetail.invoice.sgstPaise +
                        selectedDetail.invoice.igstPaise,
                    )}
                  </span>
                </div>
                {selectedDetail.invoice.roundOffPaise !== 0 && (
                  <div className="flex justify-between text-[#8295C1]">
                    <span>Round-off</span>
                    <span className="text-[#B8C4D9]">
                      {formatPaise(selectedDetail.invoice.roundOffPaise)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-[#344158] pt-2 text-base font-black text-[#F2F5FC]">
                  <span>Grand Total</span>
                  <span className="text-[#E7BB58]">
                    {formatPaise(selectedDetail.invoice.grandTotalPaise)}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#344158] pt-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleReprint(
                      selectedDetail.invoice.id,
                      selectedDetail.invoice.invoiceNumber,
                      'BILL',
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#46536A] bg-[#252F43] px-3.5 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#293750]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Customer Bill
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleReprint(
                      selectedDetail.invoice.id,
                      selectedDetail.invoice.invoiceNumber,
                      'INVOICE',
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E7BB58]/40 bg-[#E7BB58]/15 px-3.5 py-2 text-xs font-bold text-[#E7BB58] transition hover:bg-[#E7BB58]/25"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Tax Invoice
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedDetail.invoice.status === InvoiceStatus.PAID && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void handleMarkCompleted(
                        selectedDetail.invoice.id,
                        selectedDetail.invoice.invoiceNumber,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mark Completed
                  </button>
                )}

                {canRefundSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setRefundAmountStr(
                        paiseToRupeeInput(selectedDetail.invoice.grandTotalPaise),
                      );
                      setRefundOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-3.5 py-2 text-xs font-bold text-[#E7BB58] transition hover:bg-[#E7BB58]/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Admin Refund
                  </button>
                )}

                {canCancelSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setCancelReason('');
                      setCancelOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-300 transition hover:bg-rose-500/25"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Admin-Verified Refund Modal */}
      <Modal
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        title={`Authorized Refund — ${selectedDetail?.invoice.invoiceNumber ?? ''}`}
        subtitle="Issues refund record & GST Credit Note"
      >
        <form onSubmit={handleSubmitRefund} className="space-y-4">
          {actionError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300">
              {actionError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-bold text-[#B8C4D9]">
              Refund Amount (₹)
              <input
                type="text"
                inputMode="decimal"
                value={refundAmountStr}
                onChange={(e) => setRefundAmountStr(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <label className="block text-xs font-bold text-[#B8C4D9]">
              Refund Method
              <select
                value={refundMethod}
                onChange={(e) =>
                  setRefundMethod(e.target.value as 'CASH' | 'UPI_MANUAL')
                }
                className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-semibold text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              >
                <option value="CASH">Cash Drawer</option>
                <option value="UPI_MANUAL">Manual UPI Transfer</option>
              </select>
            </label>
          </div>

          <label className="block text-xs font-bold text-[#B8C4D9]">
            Reason for Refund *
            <input
              type="text"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="e.g. Wrong order delivered"
              required
              className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </label>

          <AdminCredentialsFields
            username={refundAdminUser}
            password={refundAdminPass}
            onUsernameChange={setRefundAdminUser}
            onPasswordChange={setRefundAdminPass}
            heading="Administrator Verification"
            description="Only an Administrator may approve refunds and generate GST credit notes."
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRefundOpen(false)}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={actionBusy}
              className="rounded-xl bg-[#E7BB58] px-5 py-2 text-sm font-bold text-[#0B1220] hover:bg-[#F0C96E] disabled:opacity-60"
            >
              {actionBusy ? 'Processing...' : 'Approve & Issue Refund'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Direct Cancel Modal (No Admin credentials required) */}
      <Modal
        open={cancelOpen}
        onClose={actionBusy ? () => undefined : () => setCancelOpen(false)}
        title={`Cancel Invoice — ${selectedDetail?.invoice.invoiceNumber ?? ''}`}
        subtitle="Audit-logged invoice cancellation (no admin approval required)"
      >
        <form onSubmit={handleSubmitCancel} className="space-y-4">
          {actionError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300">
              {actionError}
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              Reason for Cancellation (Optional)
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Enter reason or choose a quick chip below"
                className="mt-1.5 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {QUICK_CANCEL_REASONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setCancelReason(chip)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    cancelReason === chip
                      ? 'border-[#E7BB58]/50 bg-[#E7BB58]/15 text-[#E7BB58]'
                      : 'border-[#344158] bg-[#252F43] text-[#B8C4D9] hover:border-[#46536A]'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCancelOpen(false)}
              disabled={actionBusy}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750]"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={actionBusy}
              className="rounded-xl border border-rose-500/40 bg-rose-500/20 px-5 py-2 text-sm font-bold text-rose-300 transition hover:bg-rose-500/30 disabled:opacity-60"
            >
              {actionBusy ? 'Cancelling...' : 'Confirm Cancellation'}
            </button>
          </div>
        </form>
      </Modal>

      {reprintData && (
        <ReceiptModal
          open={Boolean(reprintData)}
          title={reprintData.title}
          detail={reprintData.detail}
          receiptText58={reprintData.text}
          receiptText80={reprintData.text}
          defaultWidthMm={reprintData.widthMm}
          defaultDocType={reprintData.docType}
          onClose={() => setReprintData(null)}
        />
      )}
    </div>
  );
}
