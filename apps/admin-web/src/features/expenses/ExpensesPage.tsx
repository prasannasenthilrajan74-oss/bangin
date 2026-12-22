import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { reportRange } from '../../lib/reporting';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info, Plus } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import {
  formatDateOnly,
  formatPaise,
  monthStartIsoDate,
  parseRupeesToPaise,
  todayIsoDate,
} from '../../lib/format';
import type { ExpenseCategoryRecord, ExpenseRecord, ProfitLossResponse } from '../../lib/types';

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'var(--color-panel)',
  borderColor: 'var(--color-edge)',
  color: 'var(--color-ink)',
  borderRadius: '0.5rem',
};

export function ExpensesPage() {
  const [search] = useSearchParams();
  const range = reportRange(search);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [categories, setCategories] = useState<ExpenseCategoryRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [profitLoss, setProfitLoss] = useState<ProfitLossResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIsoDate());
  const [vendorName, setVendorName] = useState('');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER'>('CASH');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cats, list, pl] = await Promise.all([
        api.expenses.categories(),
        api.expenses.list({ from, to }),
        api.expenses.profitLoss({ from, to }),
      ]);
      setCategories(cats);
      setExpenses(list);
      setProfitLoss(pl);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load expenses and P&L.');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateExpense(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    let amountPaise: number;
    try {
      amountPaise = parseRupeesToPaise(amountRupees);
    } catch {
      setFormError('Enter a valid amount in INR.');
      return;
    }
    if (amountPaise <= 0) {
      setFormError('Expense amount must be positive.');
      return;
    }

    setSaving(true);
    try {
      await api.expenses.create({
        categoryId,
        amountPaise,
        expenseDate,
        vendorName: vendorName.trim() || undefined,
        paymentMode,
        notes: notes.trim() || undefined,
      });
      setModalOpen(false);
      setAmountRupees('');
      setVendorName('');
      setNotes('');
      setNotice('Expense recorded and operational P&L updated.');
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to record expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Expenses & Estimated Profitability"
        description="Daily/monthly operational expense ledger, expense category breakdown, and estimated gross/net profit."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const today = todayIsoDate();
                setFrom(today);
                setTo(today);
              }}
              className="rounded-lg border border-edge bg-raised px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-field"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                setFrom(monthStartIsoDate());
                setTo(todayIsoDate());
              }}
              className="rounded-lg border border-edge bg-raised px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-field"
            >
              This Month
            </button>
            <input
              type="date"
              aria-label="From date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-edge bg-field px-2.5 py-1.5 text-xs text-ink focus:border-link focus:outline-none"
            />
            <input
              type="date"
              aria-label="To date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-edge bg-field px-2.5 py-1.5 text-xs text-ink focus:border-link focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setCategoryId(categories[0]?.id ?? '');
                setFormError(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-action px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-action-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              Record Expense
            </button>
          </div>
        }
      />

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-good">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading && !profitLoss ? (
        <LoadingState label="Computing expense ledger and profitability..." />
      ) : (
        <div className="space-y-6">
          {profitLoss && (
            <>
              {profitLoss.isEstimated && (
                <div className="flex items-start gap-2.5 rounded-xl border border-link/35 bg-tint px-4 py-3 text-xs text-ink">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-link" />
                  <div>
                    <span className="font-bold text-link">Estimated Operational P&amp;L Notice: </span>
                    <span className="text-copy">{profitLoss.disclaimer}</span>
                  </div>
                </div>
              )}

              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <PnlCard label="Net Revenue (Sales - Refunds)" paise={profitLoss.netRevenuePaise} />
                <PnlCard
                  label="Raw Material Purchases"
                  paise={profitLoss.rawMaterialsPurchasesPaise}
                />
                <PnlCard
                  label="Operating Expenses"
                  paise={profitLoss.operatingExpensesPaise}
                />
                <div className="rounded-xl border border-line bg-panel p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted">
                      Estimated Net Profit
                    </span>
                    <StatusPill tone="amber">Estimated</StatusPill>
                  </div>
                  <div
                    className={`mt-1.5 text-xl font-bold ${
                      profitLoss.estimatedNetProfitPaise >= 0
                        ? 'text-good'
                        : 'text-danger'
                    }`}
                  >
                    <MoneyText paise={profitLoss.estimatedNetProfitPaise} />
                  </div>
                  <div className="mt-1 text-[11px] text-muted">
                    Est. Gross Profit: <MoneyText paise={profitLoss.estimatedGrossProfitPaise} className="text-copy" />
                  </div>
                </div>
              </section>

              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-line bg-panel p-5">
                  <h2 className="mb-1 text-sm font-semibold text-ink">
                    Revenue vs Expenses Comparison
                  </h2>
                  <p className="mb-4 text-xs text-muted">
                    {profitLoss.fromDate} to {profitLoss.toDate}
                  </p>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={[
                          { name: 'Net Revenue', rupees: profitLoss.netRevenuePaise / 100 },
                          {
                            name: 'Purchases',
                            rupees: profitLoss.rawMaterialsPurchasesPaise / 100,
                          },
                          {
                            name: 'Op Expenses',
                            rupees: profitLoss.operatingExpensesPaise / 100,
                          },
                          {
                            name: 'Est. Net Profit',
                            rupees: profitLoss.estimatedNetProfitPaise / 100,
                          },
                        ]}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--color-muted)' }} stroke="var(--color-line)" />
                        <YAxis tick={{ fontSize: 11, fill: 'var(--color-muted)' }} stroke="var(--color-line)" />
                        <Tooltip
                          contentStyle={CHART_TOOLTIP_STYLE}
                          itemStyle={{ color: 'var(--color-ink)' }}
                          labelStyle={{ color: 'var(--color-copy)' }}
                          cursor={{ fill: 'var(--color-surface)', opacity: 0.6 }}
                          formatter={(value: number) => [
                            formatPaise(Math.round(value * 100)),
                            'Amount',
                          ]}
                        />
                        <Bar dataKey="rupees" fill="var(--color-chart)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-panel p-5">
                  <h2 className="mb-3 text-sm font-semibold text-ink">
                    Expenses by Category
                  </h2>
                  <div className="mb-4 flex flex-wrap gap-1.5">
                    {categories.map((c) => (
                      <span
                        key={c.id}
                        className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-copy"
                      >
                        {c.name}
                      </span>
                    ))}
                  </div>
                  {profitLoss.expenseByCategory.length === 0 ? (
                    <p className="text-xs text-muted">
                      No expenses recorded in this date window.
                    </p>
                  ) : (
                    <ul className="divide-y divide-line text-xs">
                      {profitLoss.expenseByCategory.map((item) => (
                        <li key={item.category} className="flex justify-between py-2">
                          <span className="font-medium text-ink">{item.category}</span>
                          <MoneyText
                            paise={item.totalPaise}
                            className="font-semibold text-link"
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </>
          )}

          {/* Expense Ledger Table */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-ink">
              Expense Ledger ({expenses.length})
            </h2>
            {expenses.length === 0 ? (
              <EmptyState
                title="No expenses logged in this range"
                description="Use Record Expense to log rent, utilities, salaries, packaging, or transportation."
              />
            ) : (
              <div className="overflow-hidden rounded-xl border border-line bg-panel">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-surface font-semibold text-copy">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Vendor</th>
                      <th className="px-4 py-3">Payment Mode</th>
                      <th className="px-4 py-3">Notes</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {expenses.map((exp) => (
                      <tr key={exp.id} className="transition-colors hover:bg-surface">
                        <td className="px-4 py-3 text-copy">
                          {formatDateOnly(exp.expenseDate)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-ink">
                          {exp.categoryName}
                        </td>
                        <td className="px-4 py-3 text-copy">{exp.vendorName ?? '—'}</td>
                        <td className="px-4 py-3">
                          <StatusPill tone="slate">{exp.paymentMode}</StatusPill>
                        </td>
                        <td className="px-4 py-3 text-muted">{exp.notes ?? '—'}</td>
                        <td className="px-4 py-3 text-right font-semibold text-link">
                          <MoneyText paise={exp.amountPaise} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Branch Expense">
        <form onSubmit={handleCreateExpense} className="space-y-3 text-xs">
          {formError && <ErrorAlert message={formError} />}
          <div>
            <label className="mb-1 block font-semibold text-copy">Category</label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              required
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-copy">Amount (INR)</label>
              <input
                type="text"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                placeholder="1500.00"
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink placeholder:text-muted tabular-nums focus:border-link focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">Date</label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-copy">Vendor Name</label>
              <input
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">Payment Mode</label>
              <select
                value={paymentMode}
                onChange={(e) =>
                  setPaymentMode(e.target.value as 'CASH' | 'UPI' | 'BANK_TRANSFER')
                }
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">BANK_TRANSFER</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-copy">Notes</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-edge bg-raised px-4 py-2 font-semibold text-ink hover:bg-field"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-action px-4 py-2 font-semibold text-white hover:bg-action-hover"
            >
              {saving ? 'Saving...' : 'Save Expense'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function PnlCard({ label, paise }: { label: string; paise: number }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1.5 text-xl font-bold text-ink">
        <MoneyText paise={paise} />
      </div>
    </div>
  );
}
