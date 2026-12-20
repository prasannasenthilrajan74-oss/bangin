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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-2 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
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
            <div className="flex flex-col gap-3 rounded-xl border border-[#344158] bg-[#1A2539] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/15 p-2 text-[#E7BB58]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-[#F2F5FC]">
                      Loyalty Program Module Readiness
                    </h2>
                    <StatusPill tone={status.loyaltyModuleEnabled ? 'emerald' : 'amber'}>
                      {status.loyaltyModuleEnabled ? 'Enabled' : 'Standby / Optional'}
                    </StatusPill>
                  </div>
                  <p className="mt-1 text-xs text-[#B8C4D9]">{status.note}</p>
                </div>
              </div>
              <div className="text-xs text-[#8295C1]">
                Config flag: <code className="font-mono text-[#B8C4D9]">FEATURE_CUSTOMER_LOYALTY</code>
              </div>
            </div>
          )}

          {customers.length === 0 ? (
            <EmptyState
              title="No customer profiles registered yet"
              description="Customer and loyalty account tables are provisioned and ready for optional activation."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#344158] bg-[#202B40] font-semibold text-[#B8C4D9]">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Tier</th>
                    <th className="px-4 py-3 text-right">Points Balance</th>
                    <th className="px-4 py-3 text-right">Lifetime Points</th>
                    <th className="px-4 py-3">Registered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#344158]">
                  {customers.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-[#202B40]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#F2F5FC]">{c.fullName}</div>
                        <div className="text-[11px] text-[#8295C1]">{c.email ?? 'No email'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#B8C4D9]">{c.phone}</td>
                      <td className="px-4 py-3">
                        <StatusPill tone="sky">
                          <Award className="h-3 w-3" />
                          {c.tier}
                        </StatusPill>
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right font-semibold text-[#E7BB58]">
                        {c.pointsBalance}
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right text-[#B8C4D9]">
                        {c.lifetimePoints}
                      </td>
                      <td className="px-4 py-3 text-[#8295C1]">{formatDateTime(c.createdAt)}</td>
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
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Email (optional)</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {saving ? 'Registering...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
