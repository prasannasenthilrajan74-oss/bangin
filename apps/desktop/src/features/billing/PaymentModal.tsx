import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  Plus,
  QrCode,
  Split,
  Trash2,
} from 'lucide-react';
import { PaymentMethod } from '@bangin/shared-contracts';
import { Modal, StatusPill } from '../../components/ui';
import {
  formatPaise,
  paiseToRupeeInput,
  tryParseRupeesToPaise,
} from '../../lib/format';
import type { PaymentLegInput } from '../../lib/ipc';

export type PayTab = 'CASH' | 'UPI' | 'SPLIT';
export type InitialBillingStatus = 'PAID' | 'COMPLETED';

const CASH_CHIPS_PAISE = [10000, 20000, 50000, 200000];

export function PaymentModal({
  open,
  grandTotalPaise,
  orderSummaryLabel,
  defaultTab = 'CASH',
  submitting,
  error,
  onClose,
  onSubmitPayments,
}: {
  open: boolean;
  grandTotalPaise: number;
  orderSummaryLabel: string;
  defaultTab?: PayTab;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmitPayments: (
    payments: PaymentLegInput[],
    initialStatus: InitialBillingStatus,
  ) => void;
}) {
  const [tab, setTab] = useState<PayTab>(defaultTab);
  const [initialStatus, setInitialStatus] =
    useState<InitialBillingStatus>('PAID');

  const [cashTenderedStr, setCashTenderedStr] = useState(
    paiseToRupeeInput(grandTotalPaise),
  );
  const [upiRef, setUpiRef] = useState('');
  const [upiBoxVerified, setUpiBoxVerified] = useState(false);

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
      setTab(defaultTab);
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
  }, [open, grandTotalPaise, defaultTab]);

  const cashTenderedPaise = tryParseRupeesToPaise(cashTenderedStr);
  const cashValid =
    cashTenderedPaise !== null &&
    cashTenderedPaise >= grandTotalPaise &&
    grandTotalPaise > 0;
  const cashChangePaise =
    cashTenderedPaise !== null
      ? Math.max(0, cashTenderedPaise - grandTotalPaise)
      : 0;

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
    const remStr = paiseToRupeeInput(Math.max(0, grandTotalPaise - newAlloc));
    setLegAmountStr(remStr);
    setLegTenderedStr(remStr);
  };

  const statusToggle = (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2">
      <span className="text-xs font-semibold text-[#8295C1]">Status</span>
      <div className="inline-flex gap-1.5">
        <button
          type="button"
          onClick={() => setInitialStatus('PAID')}
          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
            initialStatus === 'PAID'
              ? 'bg-[#E7BB58]/20 text-[#E7BB58] ring-1 ring-inset ring-[#E7BB58]/40'
              : 'bg-[#252F43] text-[#B8C4D9]'
          }`}
        >
          <Clock className="h-3 w-3" />
          Paid
        </button>
        <button
          type="button"
          onClick={() => setInitialStatus('COMPLETED')}
          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
            initialStatus === 'COMPLETED'
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-inset ring-emerald-500/40'
              : 'bg-[#252F43] text-[#B8C4D9]'
          }`}
        >
          <CheckCircle2 className="h-3 w-3" />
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
      subtitle={`${orderSummaryLabel} · Total ${formatPaise(grandTotalPaise)}`}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3.5">
        {/* Compact Segmented Tabs */}
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#344158] bg-[#0B1220] p-1">
          <button
            type="button"
            onClick={() => setTab('CASH')}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition ${
              tab === 'CASH'
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <Banknote className="h-3.5 w-3.5" />
            Cash
          </button>
          <button
            type="button"
            onClick={() => setTab('UPI')}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition ${
              tab === 'UPI'
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            UPI (Static QR)
          </button>
          <button
            type="button"
            onClick={() => setTab('SPLIT')}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition ${
              tab === 'SPLIT'
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            <Split className="h-3.5 w-3.5" />
            Split Payment
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {tab === 'CASH' && (
          <form
            onSubmit={(e) => {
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
            }}
            className="space-y-3"
          >
            <div>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Cash Tendered"
                value={cashTenderedStr}
                onChange={(e) => setCashTenderedStr(e.target.value)}
                autoFocus
                className="w-full rounded-xl border border-[#46536A] bg-[#293750] px-4 py-2.5 text-2xl font-black tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setCashTenderedStr(paiseToRupeeInput(grandTotalPaise))
                  }
                  className="rounded-lg border border-[#344158] bg-[#252F43] px-2.5 py-1 text-xs font-bold text-[#F2F5FC] hover:border-[#E7BB58]"
                >
                  Exact
                </button>
                {CASH_CHIPS_PAISE.map((paise) => (
                  <button
                    key={paise}
                    type="button"
                    onClick={() => setCashTenderedStr(String(paise / 100))}
                    className="rounded-lg border border-[#344158] bg-[#252F43] px-2.5 py-1 text-xs font-bold tabular-nums text-[#F2F5FC] hover:border-[#E7BB58]"
                  >
                    {formatPaise(paise)}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm font-bold ${
                cashValid
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
              }`}
            >
              <span>{cashValid ? 'Change' : 'Short'}</span>
              <span className="text-lg font-black tabular-nums">
                {cashTenderedPaise === null
                  ? '—'
                  : cashValid
                    ? formatPaise(cashChangePaise)
                    : `Short ${formatPaise(grandTotalPaise - cashTenderedPaise)}`}
              </span>
            </div>

            {statusToggle}

            <button
              type="submit"
              disabled={!cashValid || submitting}
              className="w-full rounded-xl bg-[#E7BB58] px-4 py-3 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Confirm Cash & Generate Invoice'}
            </button>
          </form>
        )}

        {tab === 'UPI' && (
          <form
            onSubmit={(e) => {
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
            }}
            className="space-y-3"
          >
            <p className="rounded-lg border border-[#E7BB58]/30 bg-[#E7BB58]/10 px-3 py-2 text-xs text-[#B8C4D9]">
              Ask customer to scan static shop UPI QR and verify payment in external UPI
              soundbox/box before confirming.
            </p>

            <input
              type="text"
              value={upiRef}
              onChange={(e) => setUpiRef(e.target.value)}
              placeholder="Last 4 digits or customer name (optional)"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />

            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#46536A] bg-[#202B40] px-3 py-2.5 text-xs font-semibold text-[#F2F5FC] hover:border-[#E7BB58]">
              <input
                type="checkbox"
                checked={upiBoxVerified}
                onChange={(e) => setUpiBoxVerified(e.target.checked)}
                className="h-4 w-4 accent-[#E7BB58]"
              />
              <span>I verified payment received on the external UPI payment box</span>
            </label>

            {statusToggle}

            <button
              type="submit"
              disabled={!upiBoxVerified || submitting || grandTotalPaise <= 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E7BB58] px-4 py-3 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Saving...' : 'Confirm UPI & Generate Invoice'}
            </button>
          </form>
        )}

        {tab === 'SPLIT' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2 text-center text-xs">
              <div>
                <div className="text-[10px] uppercase text-[#8295C1]">Total</div>
                <div className="font-bold tabular-nums text-[#F2F5FC]">
                  {formatPaise(grandTotalPaise)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#8295C1]">Paid</div>
                <div className="font-bold tabular-nums text-emerald-300">
                  {formatPaise(allocatedPaise)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#8295C1]">Remaining</div>
                <div
                  data-testid="split-remaining-balance"
                  className={`font-black tabular-nums ${
                    remainingPaise === 0 ? 'text-emerald-300' : 'text-[#E7BB58]'
                  }`}
                >
                  {formatPaise(remainingPaise)}
                </div>
              </div>
            </div>

            {splitLegs.length > 0 && (
              <div className="space-y-1.5">
                {splitLegs.map((leg, idx) => (
                  <div
                    key={`${leg.paymentMethod}-${idx}`}
                    className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <StatusPill
                        label={leg.paymentMethod}
                        tone={leg.paymentMethod === 'CASH' ? 'success' : 'info'}
                      />
                      <span className="font-bold tabular-nums text-[#F2F5FC]">
                        {formatPaise(leg.amountPaise)}
                      </span>
                      {leg.paymentMethod === 'UPI' && (
                        <span className="text-[11px] text-emerald-300">
                          Box verified{leg.referenceNote ? ` · ${leg.referenceNote}` : ''}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSplitLeg(idx)}
                      aria-label={`Remove split leg ${idx + 1}`}
                      className="rounded p-1 text-[#8295C1] hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {remainingPaise > 0 && (
              <div className="space-y-2.5 rounded-xl border border-[#344158] bg-[#202B40] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-[#B8C4D9]">
                    Add Leg
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setLegMethod(PaymentMethod.CASH)}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                        legMethod === PaymentMethod.CASH
                          ? 'bg-[#243E8C] text-[#F2F5FC]'
                          : 'bg-[#252F43] text-[#B8C4D9]'
                      }`}
                    >
                      Cash Leg
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegMethod(PaymentMethod.UPI)}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                        legMethod === PaymentMethod.UPI
                          ? 'bg-[#243E8C] text-[#F2F5FC]'
                          : 'bg-[#252F43] text-[#B8C4D9]'
                      }`}
                    >
                      UPI Leg
                    </button>
                  </div>
                </div>

                {splitError && (
                  <div className="rounded-md border border-rose-500/30 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-300">
                    {splitError}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[11px] font-semibold text-[#B8C4D9]">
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
                      className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </label>

                  {legMethod === PaymentMethod.CASH ? (
                    <label className="block text-[11px] font-semibold text-[#B8C4D9]">
                      Cash Tendered (₹)
                      <input
                        type="text"
                        inputMode="decimal"
                        value={legTenderedStr}
                        onChange={(e) => setLegTenderedStr(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-sm font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      />
                    </label>
                  ) : (
                    <label className="block text-[11px] font-semibold text-[#B8C4D9]">
                      Reference (Optional)
                      <input
                        type="text"
                        value={legUpiRef}
                        onChange={(e) => setLegUpiRef(e.target.value)}
                        placeholder="Last 4 digits"
                        className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                      />
                    </label>
                  )}
                </div>

                {legMethod === PaymentMethod.UPI && (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 px-2.5 py-1.5 text-xs font-semibold text-[#E7BB58]">
                    <input
                      type="checkbox"
                      checked={legUpiVerified}
                      onChange={(e) => setLegUpiVerified(e.target.checked)}
                      className="h-4 w-4 accent-[#E7BB58]"
                    />
                    <span>I verified payment received on the external UPI payment box</span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={handleAddSplitLeg}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#243E8C] px-3 py-1.5 text-xs font-bold text-[#F2F5FC] hover:bg-[#2E4FA8]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add {legMethod} Leg
                </button>
              </div>
            )}

            {statusToggle}

            <button
              type="button"
              onClick={() => {
                if (!splitReady) return;
                onSubmitPayments(splitLegs, initialStatus);
              }}
              disabled={!splitReady || submitting}
              className="w-full rounded-xl bg-[#E7BB58] px-4 py-3 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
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
