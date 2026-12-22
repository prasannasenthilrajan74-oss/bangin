import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Award, Plus, Sparkles } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { CustomerModuleStatus, CustomerRecord } from '../../lib/types';

export function CustomersPage() {
  const [status, setStatus] = useState<CustomerModuleStatus | null>(null);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [st, list] = await Promise.all([api.customers.status(), api.customers.list()]);
      setStatus(st);
      setCustomers(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load customer loyalty data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.customers.create({
        phone: phone.trim(),
        fullName: fullName.trim(),
        email: email.trim() || undefined,
      });
      setModalOpen(false);
      setPhone('');
      setFullName('');
      setEmail('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create customer.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Customers & Optional Loyalty Module"
        description="Loyalty readiness preview, customer directory, and points balances."
        actions={
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-action px-3.5 py-2 text-xs font-semibold text-white hover:bg-action-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Customer
          </button>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading && !status ? (
        <LoadingState label="Checking customer loyalty module status..." />
      ) : (
        <div className="space-y-6">
          {status && (
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-lg border border-link/35 bg-tint p-2 text-link">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-ink">
                      Loyalty Program Module Readiness
                    </h2>
                    <StatusPill tone={status.loyaltyModuleEnabled ? 'emerald' : 'amber'}>
                      {status.loyaltyModuleEnabled ? 'Enabled' : 'Standby / Optional'}
                    </StatusPill>
                  </div>
                  <p className="mt-1 text-xs text-copy">{status.note}</p>
                </div>
              </div>
              <div className="text-xs text-muted">
                Config flag: <code className="font-mono text-copy">FEATURE_CUSTOMER_LOYALTY</code>
              </div>
            </div>
          )}

          {customers.length === 0 ? (
            <EmptyState
              title="No customer profiles registered yet"
              description="Customer and loyalty account tables are provisioned and ready for optional activation."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-panel">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface font-semibold text-copy">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Tier</th>
                    <th className="px-4 py-3 text-right">Points Balance</th>
                    <th className="px-4 py-3 text-right">Lifetime Points</th>
                    <th className="px-4 py-3">Registered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {customers.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-surface">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{c.fullName}</div>
                        <div className="text-[11px] text-muted">{c.email ?? 'No email'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-copy">{c.phone}</td>
                      <td className="px-4 py-3">
                        <StatusPill tone="sky">
                          <Award className="h-3 w-3" />
                          {c.tier}
                        </StatusPill>
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right font-semibold text-link">
                        {c.pointsBalance}
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right text-copy">
                        {c.lifetimePoints}
                      </td>
                      <td className="px-4 py-3 text-muted">{formatDateTime(c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register Customer">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-copy">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-copy">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-copy">Email (optional)</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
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
              {saving ? 'Registering...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
