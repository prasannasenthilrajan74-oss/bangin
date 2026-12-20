import React, { useEffect, useState } from 'react';
import {
  Banknote,
  QrCode,
  Split,
  CheckCircle2,
  Trash2,
  AlertCircle,
  Plus,
  Clock,
} from 'lucide-react';
import { PaymentMethod } from '@bangin/shared-contracts';
import { Modal, StatusPill } from '../../components/ui';
import {
  formatPaise,
  paiseToRupeeInput,
  tryParseRupeesToPaise,
} from '../../lib/format';
import type { PaymentLegInput } from '../../lib/ipc';

type PayTab = 'CASH' | 'UPI' | 'SPLIT';
export type InitialBillingStatus = 'PAID' | 'COMPLETED';

const CASH_CHIPS_PAISE = [10000, 20000, 50000, 200000];

export function PaymentModal({
  open,
  grandTotalPaise,
  orderSummaryLabel,
  submitting,
  error,
  onClose,
  onSubmitPayments,
}: {
  open: boolean;
  grandTotalPaise: number;
  orderSummaryLabel: string;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmitPayments: (
    payments: PaymentLegInput[],
    initialStatus: InitialBillingStatus,
  ) => void;
}) {
  const [tab, setTab] = useState<PayTab>('CASH');
  const [initialStatus, setInitialStatus] =
    useState<InitialBillingStatus>('PAID');

  // Cash state
  const [cashTenderedStr, setCashTenderedStr] = useState(
    paiseToRupeeInput(grandTotalPaise),
  );

  // UPI (Static QR) state
  const [upiRef, setUpiRef] = useState('');
  const [upiBoxVerified, setUpiBoxVerified] = useState(false);

  // Split state
  const [splitLegs, setSplitLegs] = useState<PaymentLegInput[]>([]);
  const [legMethod, setLegMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [legAmountStr, setLegAmountStr] = useState(
    paiseToRupeeInput(grandTotalPaise),
  );
  const [legTenderedStr, setLegTenderedStr] = useState(
    paiseToRupeeInput(grandTotalPaise),
  );
  const [legUpiRef, setLegUpiRef] = useState('');
  const [legUpiVerified, setLegUpiVerified] = useState(false);
  const [splitError, setSplitError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab('CASH');
      setInitialStatus('PAID');
      setCashTenderedStr(paiseToRupeeInput(grandTotalPaise));
      setUpiRef('');
      setUpiBoxVerified(false);
      setSplitLegs([]);
      setLegMethod(PaymentMethod.CASH);
      setLegAmountStr(paiseToRupeeInput(grandTotalPaise));
      setLegTenderedStr(paiseToRupeeInput(grandTotalPaise));
      setLegUpiRef('');
      setLegUpiVerified(false);
      setSplitError(null);
    }
  }, [open, grandTotalPaise]);

  // Cash math
  const cashTenderedPaise = tryParseRupeesToPaise(cashTenderedStr);
  const cashValid =
    cashTenderedPaise !== null &&
    cashTenderedPaise >= grandTotalPaise &&
    grandTotalPaise > 0;
  const cashChangePaise =
    cashTenderedPaise !== null
      ? Math.max(0, cashTenderedPaise - grandTotalPaise)
      : 0;

  // Split math
  const allocatedPaise = splitLegs.reduce((s, l) => s + l.amountPaise, 0);
  const remainingPaise = grandTotalPaise - allocatedPaise;
  const splitReady = splitLegs.length > 0 && remainingPaise === 0;

  const handleAddSplitLeg = () => {
    setSplitError(null);
    const amount = tryParseRupeesToPaise(legAmountStr);
    if (amount === null || amount <= 0) {
      setSplitError('Enter a positive payment amount.');
      return;
    }
    if (amount > remainingPaise) {
      setSplitError(
        `Amount exceeds remaining balance (${formatPaise(remainingPaise)}).`,
      );
      return;
    }

    if (legMethod === PaymentMethod.CASH) {
      const tendered = tryParseRupeesToPaise(legTenderedStr);
      if (tendered === null || tendered < amount) {
        setSplitError('Cash tendered must be at least the cash leg amount.');
        return;
      }
      const nextRemaining = remainingPaise - amount;
      setSplitLegs((prev) => [
        ...prev,
        {
          paymentMethod: PaymentMethod.CASH,
          amountPaise: amount,
          tenderedPaise: tendered,
          referenceNote: null,
          confirmedExternalUpiBox: false,
        },
      ]);
      const remStr = paiseToRupeeInput(Math.max(0, nextRemaining));
      setLegAmountStr(remStr);
      setLegTenderedStr(remStr);
    } else {
      if (!legUpiVerified) {
        setSplitError(
          'Confirm payment on the external UPI payment box before adding this UPI leg.',
        );
        return;
      }
      const nextRemaining = remainingPaise - amount;
      setSplitLegs((prev) => [
        ...prev,
        {
          paymentMethod: PaymentMethod.UPI,
          amountPaise: amount,
          tenderedPaise: amount,
          referenceNote: legUpiRef.trim() || null,
          confirmedExternalUpiBox: true,
        },
      ]);
      const remStr = paiseToRupeeInput(Math.max(0, nextRemaining));
      setLegAmountStr(remStr);
      setLegTenderedStr(remStr);
      setLegUpiRef('');
      setLegUpiVerified(false);
    }
  };

  const handleRemoveSplitLeg = (index: number) => {
    setSplitError(null);
    const next = splitLegs.filter((_, i) => i !== index);
    setSplitLegs(next);
    const newAlloc = next.reduce((s, l) => s + l.amountPaise, 0);
    const newRem = Math.max(0, grandTotalPaise - newAlloc);
    const remStr = paiseToRupeeInput(newRem);
    setLegAmountStr(remStr);
    setLegTenderedStr(remStr);
  };

  const handleCashConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashValid || cashTenderedPaise === null) return;
    onSubmitPayments(
      [
        {
          paymentMethod: PaymentMethod.CASH,
          amountPaise: grandTotalPaise,
          tenderedPaise: cashTenderedPaise,
          referenceNote: null,
          confirmedExternalUpiBox: false,
        },
      ],
      initialStatus,
    );
  };

  const handleUpiConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!upiBoxVerified || grandTotalPaise <= 0) return;
    onSubmitPayments(
      [
        {
          paymentMethod: PaymentMethod.UPI,
          amountPaise: grandTotalPaise,
          tenderedPaise: grandTotalPaise,
          referenceNote: upiRef.trim() || null,
          confirmedExternalUpiBox: true,
        },
      ],
      initialStatus,
    );
  };

  const handleSplitConfirm = () => {
    if (!splitReady) return;
    onSubmitPayments(splitLegs, initialStatus);
  };

  const statusSelector = (
    <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#8295C1]">
        Order / Invoice Status After Payment
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setInitialStatus('PAID')}
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition ${
            initialStatus === 'PAID'
              ? 'border-[#E7BB58]/50 bg-[#E7BB58]/15 text-[#E7BB58]'
              : 'border-[#344158] bg-[#252F43] text-[#B8C4D9] hover:border-[#46536A]'
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          Paid (Waiting)
        </button>
        <button
          type="button"
          onClick={() => setInitialStatus('COMPLETED')}
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition ${
            initialStatus === 'COMPLETED'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-[#344158] bg-[#252F43] text-[#B8C4D9] hover:border-[#46536A]'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Completed
        </button>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={submitting ? () => undefined : onClose}
      title="Collect Payment & Issue Invoice"
      subtitle={orderSummaryLabel}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-[#344158] bg-[#0B1220] px-5 py-3.5">
          <span className="text-xs font-bold uppercase tracking-wider text-[#8295C1]">
            Total Payable
          </span>
          <span className="text-2xl font-black tabular-nums text-[#E7BB58]">
            {formatPaise(grandTotalPaise)}
          </span>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#344158] bg-[#0B1220] p-1.5">
          <button
            type="button"
            onClick={() => setTab('CASH')}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold transition ${
              tab === 'CASH'
                ? 'bg-[#243E8C] text-[#F2F5FC] shadow-sm'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <Banknote className="h-4 w-4" />
            Cash
          </button>
          <button
            type="button"
            onClick={() => setTab('UPI')}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold transition ${
              tab === 'UPI'
                ? 'bg-[#243E8C] text-[#F2F5FC] shadow-sm'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <QrCode className="h-4 w-4" />
            UPI (Static QR)
          </button>
          <button
            type="button"
            onClick={() => setTab('SPLIT')}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold transition ${
              tab === 'SPLIT'
                ? 'bg-[#243E8C] text-[#F2F5FC] shadow-sm'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <Split className="h-4 w-4" />
            Split Payment
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3.5 py-2.5 text-sm text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* CASH TAB */}
        {tab === 'CASH' && (
          <form onSubmit={handleCashConfirm} className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
                Cash Tendered (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  value={cashTenderedStr}
                  onChange={(e) => setCashTenderedStr(e.target.value)}
                  autoFocus
                  className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-4 py-3 text-2xl font-black tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                />
              </label>

              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCashTenderedStr(paiseToRupeeInput(grandTotalPaise))
                  }
                  className="rounded-lg border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs font-bold text-[#F2F5FC] transition hover:border-[#E7BB58]"
                >
                  Exact ({formatPaise(grandTotalPaise)})
                </button>
                {CASH_CHIPS_PAISE.map((paise) => (
                  <button
                    key={paise}
                    type="button"
                    onClick={() => setCashTenderedStr(String(paise / 100))}
                    className="rounded-lg border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs font-bold tabular-nums text-[#F2F5FC] transition hover:border-[#E7BB58] hover:bg-[#293750]"
                  >
                    {formatPaise(paise)}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`flex items-center justify-between rounded-xl border px-4 py-3 ${
                cashValid
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
              }`}
            >
              <span className="text-sm font-bold">
                {cashValid ? 'Change to Return' : 'Insufficient Cash Tendered'}
              </span>
              <span className="text-xl font-black tabular-nums">
                {cashTenderedPaise === null
                  ? '—'
                  : cashValid
                    ? formatPaise(cashChangePaise)
                    : `Short ${formatPaise(grandTotalPaise - cashTenderedPaise)}`}
              </span>
            </div>

            {statusSelector}

            <button
              type="submit"
              disabled={!cashValid || submitting}
              className="w-full rounded-xl bg-[#E7BB58] px-5 py-3.5 text-base font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Issuing Invoice...' : 'Confirm Cash & Generate Invoice'}
            </button>
          </form>
        )}

        {/* UPI STATIC QR TAB */}
        {tab === 'UPI' && (
          <form onSubmit={handleUpiConfirm} className="space-y-4">
            <div className="rounded-xl border border-[#E7BB58]/35 bg-[#E7BB58]/10 p-4 text-sm text-[#F2F5FC]">
              <div className="font-bold text-[#E7BB58]">
                External Static UPI QR &amp; Soundbox Workflow
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#B8C4D9]">
                Ask customer to scan static shop UPI QR and verify payment in external UPI
                soundbox/box before confirming.
              </p>
            </div>

            <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              UPI Transaction Reference / UTR (Optional)
              <input
                type="text"
                value={upiRef}
                onChange={(e) => setUpiRef(e.target.value)}
                placeholder="e.g. Last 4 digits or customer name"
                className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3.5 py-2.5 text-sm font-medium text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#46536A] bg-[#202B40] p-3.5 transition hover:border-[#E7BB58]">
              <input
                type="checkbox"
                checked={upiBoxVerified}
                onChange={(e) => setUpiBoxVerified(e.target.checked)}
                className="mt-0.5 h-5 w-5 accent-[#E7BB58]"
              />
              <span className="text-sm font-semibold text-[#F2F5FC]">
                I verified payment received on the external UPI payment box
              </span>
            </label>

            {statusSelector}

            <button
              type="submit"
              disabled={!upiBoxVerified || submitting || grandTotalPaise <= 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E7BB58] px-5 py-3.5 text-base font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-5 w-5" />
              {submitting ? 'Issuing Invoice...' : 'Confirm UPI & Generate Invoice'}
            </button>
          </form>
        )}

        {/* SPLIT PAYMENT TAB */}
        {tab === 'SPLIT' && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#344158] bg-[#202B40] p-3 text-center">
              <div>
                <div className="text-[11px] font-semibold uppercase text-[#8295C1]">
                  Invoice Total
                </div>
                <div className="text-sm font-bold tabular-nums text-[#F2F5FC]">
                  {formatPaise(grandTotalPaise)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase text-[#8295C1]">
                  Allocated
                </div>
                <div className="text-sm font-bold tabular-nums text-emerald-300">
                  {formatPaise(allocatedPaise)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase text-[#8295C1]">
                  Remaining
                </div>
                <div
                  data-testid="split-remaining-balance"
                  className={`text-sm font-black tabular-nums ${
                    remainingPaise === 0 ? 'text-emerald-300' : 'text-[#E7BB58]'
                  }`}
                >
                  {formatPaise(remainingPaise)}
                </div>
              </div>
            </div>

            {splitLegs.length > 0 && (
              <div className="space-y-2">
                {splitLegs.map((leg, idx) => (
                  <div
                    key={`${leg.paymentMethod}-${idx}`}
                    className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#252F43] px-3.5 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <StatusPill
                        label={leg.paymentMethod}
                        tone={leg.paymentMethod === 'CASH' ? 'success' : 'info'}
                      />
                      <span className="text-sm font-bold tabular-nums text-[#F2F5FC]">
                        {formatPaise(leg.amountPaise)}
                      </span>
                      {leg.paymentMethod === 'CASH' &&
                        leg.tenderedPaise > leg.amountPaise && (
                          <span className="text-xs text-[#8295C1] tabular-nums">
                            (Tendered {formatPaise(leg.tenderedPaise)}, Change{' '}
                            {formatPaise(leg.tenderedPaise - leg.amountPaise)})
                          </span>
                        )}
                      {leg.paymentMethod === 'UPI' && (
                        <span className="text-xs font-medium text-emerald-300">
                          Box Verified
                          {leg.referenceNote ? ` · ${leg.referenceNote}` : ''}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSplitLeg(idx)}
                      aria-label={`Remove split leg ${idx + 1}`}
                      className="rounded p-1 text-[#8295C1] hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {remainingPaise > 0 && (
              <div className="space-y-3 rounded-xl border border-[#344158] bg-[#202B40] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#B8C4D9]">
                    Add Payment Leg
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLegMethod(PaymentMethod.CASH)}
                      className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                        legMethod === PaymentMethod.CASH
                          ? 'bg-[#243E8C] text-[#F2F5FC]'
                          : 'border border-[#46536A] bg-[#252F43] text-[#B8C4D9]'
                      }`}
                    >
                      Cash Leg
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegMethod(PaymentMethod.UPI)}
                      className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                        legMethod === PaymentMethod.UPI
                          ? 'bg-[#243E8C] text-[#F2F5FC]'
                          : 'border border-[#46536A] bg-[#252F43] text-[#B8C4D9]'
                      }`}
                    >
                      UPI Leg
                    </button>
                  </div>
                </div>

                {splitError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300">
                    {splitError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-[#B8C4D9]">
                    Leg Amount (₹)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={legAmountStr}
                      onChange={(e) => {
                        setLegAmountStr(e.target.value);
                        if (legMethod === PaymentMethod.CASH) {
                          setLegTenderedStr(e.target.value);
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </label>

                  {legMethod === PaymentMethod.CASH ? (
                    <label className="block text-xs font-semibold text-[#B8C4D9]">
                      Cash Tendered (₹)
                      <input
                        type="text"
                        inputMode="decimal"
                        value={legTenderedStr}
                        onChange={(e) => setLegTenderedStr(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      />
                    </label>
                  ) : (
                    <label className="block text-xs font-semibold text-[#B8C4D9]">
                      UPI Reference (Optional)
                      <input
                        type="text"
                        value={legUpiRef}
                        onChange={(e) => setLegUpiRef(e.target.value)}
                        placeholder="Soundbox ref / note"
                        className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                      />
                    </label>
                  )}
                </div>

                {legMethod === PaymentMethod.UPI && (
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 px-3 py-2 text-xs font-semibold text-[#E7BB58]">
                    <input
                      type="checkbox"
                      checked={legUpiVerified}
                      onChange={(e) => setLegUpiVerified(e.target.checked)}
                      className="h-4 w-4 accent-[#E7BB58]"
                    />
                    <span>
                      I verified payment received on the external UPI payment box
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={handleAddSplitLeg}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#243E8C] px-4 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add {legMethod} Leg
                </button>
              </div>
            )}

            {statusSelector}

            <button
              type="button"
              onClick={handleSplitConfirm}
              disabled={!splitReady || submitting}
              className="w-full rounded-xl bg-[#E7BB58] px-5 py-3.5 text-base font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting
                ? 'Issuing Invoice...'
                : splitReady
                  ? 'Settle Split Payment & Generate Invoice'
                  : `Allocate Remaining ${formatPaise(remainingPaise)} to Settle`}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
