import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Banknote, QrCode, AlertCircle } from 'lucide-react';
import { StatusPill } from '../../components/ui';
import { extractErrorMessage, formatDateTime, formatPaise } from '../../lib/format';
import { ipc, type PaymentRecordDto } from '../../lib/ipc';

export function PaymentsView() {
  const [payments, setPayments] = useState<PaymentRecordDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'CASH' | 'UPI'>('ALL');
  const [error, setError] = useState<string | null>(null);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await ipc.listPayments();
      setPayments(list);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  const filtered = useMemo(() => {
    if (methodFilter === 'ALL') return payments;
    return payments.filter((p) => p.paymentMethod === methodFilter);
  }, [payments, methodFilter]);

  const totals = useMemo(() => {
    let cash = 0;
    let upi = 0;
    for (const p of payments) {
      if (p.manualConfirmationStatus !== 'CONFIRMED') continue;
      if (p.paymentMethod === 'CASH') cash += p.amountPaise;
      if (p.paymentMethod === 'UPI') upi += p.amountPaise;
    }
    return { cash, upi, total: cash + upi };
  }, [payments]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[#111827] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#F2F5FC]">Payments Ledger</h1>
          <p className="text-xs text-[#8295C1]">
            Cash &amp; externally verified UPI payment records (no card or payment gateway integrations)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-[#344158] bg-[#0B1220] p-1">
            {(['ALL', 'CASH', 'UPI'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethodFilter(m)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  methodFilter === m
                    ? 'bg-[#243E8C] text-[#F2F5FC]'
                    : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadPayments()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#344158] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#46536A] hover:bg-[#293750]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#344158] bg-[#1A2539] p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#8295C1]">
            <Banknote className="h-4 w-4 text-emerald-300" />
            Confirmed Cash
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-[#F2F5FC]">
            {formatPaise(totals.cash)}
          </div>
        </div>
        <div className="rounded-2xl border border-[#344158] bg-[#1A2539] p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#8295C1]">
            <QrCode className="h-4 w-4 text-[#B8C4D9]" />
            Confirmed UPI (External Box)
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-[#F2F5FC]">
            {formatPaise(totals.upi)}
          </div>
        </div>
        <div className="rounded-2xl border border-[#E7BB58]/35 bg-[#1A2539] p-4">
          <div className="text-xs font-bold uppercase text-[#8295C1]">
            Total Confirmed Collections
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-[#E7BB58]">
            {formatPaise(totals.total)}
          </div>
        </div>
      </div>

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
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-right">Tendered</th>
                <th className="px-4 py-3 text-right">Change</th>
                <th className="px-4 py-3">Reference / Confirmation</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#344158]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-[#8295C1]">
                    {loading ? 'Loading payments...' : 'No payments recorded yet.'}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id} className="transition hover:bg-[#202B40]">
                    <td className="px-4 py-3 text-xs text-[#8295C1]">
                      {formatDateTime(p.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-[#F2F5FC]">
                      {p.invoiceNumber ?? p.invoiceId.slice(0, 8)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={p.paymentMethod}
                        tone={p.paymentMethod === 'CASH' ? 'success' : 'info'}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-[#E7BB58]">
                      {formatPaise(p.amountPaise)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs tabular-nums text-[#B8C4D9]">
                      {formatPaise(p.tenderedPaise)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs tabular-nums text-[#B8C4D9]">
                      {formatPaise(p.changePaise)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#B8C4D9]">
                      <div>{p.referenceNote ?? '—'}</div>
                      {p.confirmedAt && (
                        <div className="text-[11px] text-emerald-300">
                          Confirmed {formatDateTime(p.confirmedAt)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={p.manualConfirmationStatus}
                        tone={
                          p.manualConfirmationStatus === 'CONFIRMED'
                            ? 'success'
                            : p.manualConfirmationStatus === 'VOIDED'
                              ? 'danger'
                              : 'warning'
                        }
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
