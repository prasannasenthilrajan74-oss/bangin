import React, { useCallback, useEffect, useState } from 'react';
import {
  Wallet,
  Lock,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { StatusPill } from '../../components/ui';
import {
  extractErrorMessage,
  formatDateTime,
  formatPaise,
  tryParseRupeesToPaise,
} from '../../lib/format';
import {
  ipc,
  type CashSessionDto,
  type ClosingPreviewDto,
  type DailyClosingDto,
} from '../../lib/ipc';

export function DailyClosingView({
  activeCashSession,
  onShiftClosed,
  onShiftOpened,
}: {
  activeCashSession: CashSessionDto | null;
  onShiftClosed: () => void;
  onShiftOpened: (cs: CashSessionDto) => void;
}) {
  const [preview, setPreview] = useState<ClosingPreviewDto | null>(null);
  const [submittedClosing, setSubmittedClosing] = useState<DailyClosingDto | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [actualCashStr, setActualCashStr] = useState('');
  const [remarks, setRemarks] = useState('');
  const [confirmPermanent, setConfirmPermanent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reopen shift float state when closed
  const [newFloatStr, setNewFloatStr] = useState('0');

  const loadPreview = useCallback(async () => {
    if (!activeCashSession) {
      setPreview(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await ipc.getClosingPreview();
      setPreview(res);
      setActualCashStr((res.expectedCashPaise / 100).toFixed(2));
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [activeCashSession]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const actualCashPaise = tryParseRupeesToPaise(actualCashStr);
  const variancePaise =
    preview && actualCashPaise !== null
      ? actualCashPaise - preview.expectedCashPaise
      : null;

  const handleSubmitClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || actualCashPaise === null || !confirmPermanent) return;
    setSubmitting(true);
    setError(null);
    try {
      const report = await ipc.submitDailyClosing({
        actualCashPaise,
        remarks: remarks.trim() || null,
      });
      setSubmittedClosing(report);
      setConfirmPermanent(false);
      onShiftClosed();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenNewShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const floatPaise = tryParseRupeesToPaise(newFloatStr);
    if (floatPaise === null || floatPaise < 0) {
      setError('Enter a valid non-negative opening float.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const opened = await ipc.openCashSession(floatPaise);
      setSubmittedClosing(null);
      onShiftOpened(opened);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedClosing && !activeCashSession) {
    return (
      <div className="flex h-full items-start justify-center overflow-y-auto bg-[#111827] p-6">
        <div className="w-full max-w-2xl space-y-5 rounded-2xl border border-emerald-500/30 bg-[#1A2539] p-6">
          <div className="flex items-center gap-3 border-b border-[#344158] pb-4">
            <CheckCircle2 className="h-7 w-7 text-emerald-300" />
            <div>
              <h1 className="text-lg font-bold text-[#F2F5FC]">
                Daily Closing Permanently Submitted
              </h1>
              <p className="text-xs text-[#8295C1]">
                Business Date: {submittedClosing.businessDate} · Closed by{' '}
                {submittedClosing.closedByName} at{' '}
                {formatDateTime(submittedClosing.closedAt)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">Total Invoices</div>
              <div className="text-lg font-black tabular-nums text-[#F2F5FC]">
                {submittedClosing.totalInvoices}
              </div>
            </div>
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">Cash Sales</div>
              <div className="text-lg font-black tabular-nums text-emerald-300">
                {formatPaise(submittedClosing.cashCollectionsPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">UPI Sales</div>
              <div className="text-lg font-black tabular-nums text-[#B8C4D9]">
                {formatPaise(submittedClosing.upiCollectionsPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">Expected Cash</div>
              <div className="text-lg font-black tabular-nums text-[#E7BB58]">
                {formatPaise(submittedClosing.expectedCashPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">Actual Cash</div>
              <div className="text-lg font-black tabular-nums text-[#F2F5FC]">
                {formatPaise(submittedClosing.actualCashPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
              <div className="text-xs text-[#8295C1]">Cash Variance</div>
              <div
                className={`text-lg font-black tabular-nums ${
                  submittedClosing.cashDifferencePaise === 0
                    ? 'text-emerald-300'
                    : 'text-rose-300'
                }`}
              >
                {formatPaise(submittedClosing.cashDifferencePaise)}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleOpenNewShift}
            className="flex flex-wrap items-end gap-3 border-t border-[#344158] pt-4"
          >
            <label className="flex-1 text-xs font-bold text-[#B8C4D9]">
              Start New Shift Opening Float (₹)
              <input
                type="text"
                inputMode="decimal"
                value={newFloatStr}
                onChange={(e) => setNewFloatStr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-[#E7BB58] px-5 py-2.5 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E]"
            >
              Open Next Cash Shift
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[#111827] p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#F2F5FC]">
            Daily Cash Closing &amp; Reconciliation
          </h1>
          <p className="text-xs text-[#8295C1]">
            Reconcile cash drawer against Cash, UPI, Split, Refund, and Discount totals
          </p>
        </div>
        {activeCashSession && (
          <button
            type="button"
            onClick={() => void loadPreview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#344158] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#46536A] hover:bg-[#293750]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Totals
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!activeCashSession ? (
        <div className="max-w-md rounded-2xl border border-[#344158] bg-[#1A2539] p-6">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F2F5FC]">
            <Wallet className="h-4 w-4 text-[#E7BB58]" />
            No Active Cash Shift Open
          </div>
          <form onSubmit={handleOpenNewShift} className="mt-4 space-y-3">
            <label className="block text-xs font-bold text-[#B8C4D9]">
              Opening Cash Float (₹)
              <input
                type="text"
                inputMode="decimal"
                value={newFloatStr}
                onChange={(e) => setNewFloatStr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3 py-2.5 text-base font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-[#E7BB58] px-4 py-2.5 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E]"
            >
              Open Cash Shift
            </button>
          </form>
        </div>
      ) : preview ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
          {/* Summary Grid */}
          <div className="space-y-4 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
            <div className="flex items-center justify-between border-b border-[#344158] pb-3">
              <div>
                <div className="text-xs font-bold uppercase text-[#8295C1]">
                  Active Shift · {preview.businessDate}
                </div>
                <div className="text-sm font-bold text-[#F2F5FC]">
                  Opened by {activeCashSession.openedByName} ·{' '}
                  {formatDateTime(activeCashSession.openedAt)}
                </div>
              </div>
              <StatusPill label="OPEN SHIFT" tone="success" />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Opening Float</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#F2F5FC]">
                  {formatPaise(activeCashSession.openingCashPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Cash Sales</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-emerald-300">
                  {formatPaise(preview.cashCollectionsPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">UPI Sales</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#B8C4D9]">
                  {formatPaise(preview.upiCollectionsPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Total Invoices</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#F2F5FC]">
                  {preview.totalInvoices}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Split Payments</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#F2F5FC]">
                  {preview.splitPaymentsCount}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Discounts Given</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#E7BB58]">
                  {formatPaise(preview.discountsPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Refunds Issued</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-rose-300">
                  {formatPaise(preview.refundsPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="text-xs text-[#8295C1]">Cancelled Bills</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#F2F5FC]">
                  {preview.cancelledInvoicesCount}
                </div>
              </div>
              <div className="rounded-xl border border-[#E7BB58]/40 bg-[#0B1220] p-3">
                <div className="text-xs text-[#8295C1]">Expected Cash</div>
                <div className="mt-0.5 text-lg font-black tabular-nums text-[#E7BB58]">
                  {formatPaise(preview.expectedCashPaise)}
                </div>
              </div>
            </div>
          </div>

          {/* Count & Submit Permanent Closing */}
          <form
            onSubmit={handleSubmitClosing}
            className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#344158] bg-[#1A2539] p-5"
          >
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#F2F5FC]">
                <Lock className="h-4 w-4 text-[#E7BB58]" />
                Close Shift &amp; Lock Daily Report
              </div>

              <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
                Actual Counted Drawer Cash (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  value={actualCashStr}
                  onChange={(e) => setActualCashStr(e.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3.5 py-3 text-2xl font-black tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                />
              </label>

              {variancePaise !== null && (
                <div
                  className={`flex items-center justify-between rounded-xl border px-4 py-3 ${
                    variancePaise === 0
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
                  }`}
                >
                  <span className="text-xs font-bold uppercase">
                    Cash Variance (Actual - Expected)
                  </span>
                  <span className="text-lg font-black tabular-nums">
                    {variancePaise > 0 ? '+' : ''}
                    {formatPaise(variancePaise)}
                  </span>
                </div>
              )}

              <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
                Closing Remarks (Optional)
                <textarea
                  rows={3}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Note any cash drawer variance or shift handover notes..."
                  className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-normal text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                />
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E7BB58]/35 bg-[#E7BB58]/10 p-3 text-xs font-semibold text-[#E7BB58]">
                <input
                  type="checkbox"
                  checked={confirmPermanent}
                  onChange={(e) => setConfirmPermanent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#E7BB58]"
                />
                <span>
                  I confirm the cash count is final. Daily closing reports are permanent and
                  cannot be edited or deleted once submitted.
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={
                submitting || actualCashPaise === null || !confirmPermanent
              }
              className="w-full rounded-xl bg-[#E7BB58] px-5 py-3.5 text-sm font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Submitting Closing...' : 'Submit Permanent Daily Closing'}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
