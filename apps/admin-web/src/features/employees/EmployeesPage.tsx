import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RoleCode } from '@bangin/shared-contracts';
import { Activity, Pencil, Plus } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Drawer, Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatBps, formatDateTime } from '../../lib/format';
import type { EmployeeActivityResponse, EmployeeRecord } from '../../lib/types';

export function EmployeesPage() {
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeRecord | null>(null);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleCode, setRoleCode] = useState<RoleCode>(RoleCode.CASHIER);
  const [maxDiscountPct, setMaxDiscountPct] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [activityTarget, setActivityTarget] = useState<EmployeeRecord | null>(null);
  const [activityData, setActivityData] = useState<EmployeeActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.employees.list();
      setEmployees(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load staff roster.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setUsername('');
    setFullName('');
    setPhone('');
    setEmail('');
    setPassword('');
    setRoleCode(RoleCode.CASHIER);
    setMaxDiscountPct('0');
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(emp: EmployeeRecord) {
    setEditing(emp);
    setUsername(emp.username);
    setFullName(emp.fullName);
    setPhone(emp.phone ?? '');
    setEmail(emp.email ?? '');
    setPassword('');
    setRoleCode((emp.role as RoleCode) || RoleCode.CASHIER);
    setMaxDiscountPct(String(emp.maxDiscountBps / 100));
    setIsActive(emp.isActive);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const maxDiscountBps = Math.min(10000, Math.max(0, Math.round(Number(maxDiscountPct) * 100)));

    setSaving(true);
    try {
      if (editing) {
        await api.employees.update(editing.id, {
          fullName: fullName.trim(),
          phone: phone.trim() || null,
          email: email.trim() || null,
          roleCode,
          maxDiscountBps,
          isActive,
          resetPassword: password ? password : undefined,
        });
        setNotice(`Updated employee "${fullName.trim()}".`);
      } else {
        await api.employees.create({
          username: username.trim(),
          fullName: fullName.trim(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          password,
          roleCode,
          maxDiscountBps,
        });
        setNotice(`Created employee "@${username.trim().toLowerCase()}".`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to save employee.');
    } finally {
      setSaving(false);
    }
  }

  async function openActivityDrawer(emp: EmployeeRecord) {
    setActivityTarget(emp);
    setActivityData(null);
    setActivityLoading(true);
    try {
      const res = await api.employees.activity(emp.id);
      setActivityData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load employee activity.');
      setActivityTarget(null);
    } finally {
      setActivityLoading(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Employees, Roles & Cashier Metrics"
        description="Manage ADMIN and CASHIER accounts, discount caps, password resets, deactivation commands, and sales accountability."
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-action px-3.5 py-2 text-xs font-semibold text-white hover:bg-action-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Staff Member
          </button>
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

      {loading ? (
        <LoadingState label="Loading employees & sales metrics..." />
      ) : employees.length === 0 ? (
        <EmptyState
          title="No staff records found"
          description="Add cashiers or administrators to enable POS terminal and admin authentication."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-surface text-xs font-semibold text-copy">
                <tr>
                  <th className="px-4 py-3">Staff Member</th>
                  <th className="px-4 py-3">Role &amp; Status</th>
                  <th className="px-4 py-3 text-right">Max Discount</th>
                  <th className="px-4 py-3 text-right">Invoices</th>
                  <th className="px-4 py-3 text-right">Sales Total</th>
                  <th className="px-4 py-3 text-right">Discounts Given</th>
                  <th className="px-4 py-3 text-right">Refunds / Cancels</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {employees.map((emp) => (
                  <tr
                    key={emp.id}
                    className={`transition-colors hover:bg-surface ${!emp.isActive ? 'opacity-65' : ''}`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{emp.fullName}</div>
                      <div className="text-[11px] text-muted">
                        @{emp.username}
                        {emp.phone ? ` · ${emp.phone}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <StatusPill tone={emp.role === 'ADMIN' ? 'gold' : 'sky'}>
                          {emp.role}
                        </StatusPill>
                        <StatusPill tone={emp.isActive ? 'emerald' : 'rose'}>
                          {emp.isActive ? 'Active' : 'Deactivated'}
                        </StatusPill>
                      </div>
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right font-medium text-copy">
                      {formatBps(emp.maxDiscountBps)}
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right font-semibold text-ink">
                      {emp.metrics.invoiceCount}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-link">
                      <MoneyText paise={emp.metrics.totalSalesPaise} />
                    </td>
                    <td className="px-4 py-3 text-right text-copy">
                      <MoneyText paise={emp.metrics.totalDiscountsPaise} />
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right text-copy">
                      {emp.metrics.refundsCount} / {emp.metrics.cancelledCount}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openActivityDrawer(emp)}
                          className="inline-flex items-center gap-1 rounded-lg border border-edge bg-raised px-2.5 py-1 font-medium text-ink hover:bg-field"
                        >
                          <Activity className="h-3 w-3" />
                          Activity
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(emp)}
                          className="inline-flex items-center gap-1 rounded-lg border border-edge bg-raised px-2.5 py-1 font-medium text-ink hover:bg-field"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Staff — @${editing.username}` : 'Create Staff Member'}
      >
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {formError && <ErrorAlert message={formError} />}

          {!editing && (
            <div>
              <label className="mb-1 block font-semibold text-copy">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="cashier1"
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink placeholder:text-muted focus:border-link focus:outline-none"
                required
              />
            </div>
          )}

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

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-copy">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">Role</label>
              <select
                value={roleCode}
                onChange={(e) => setRoleCode(e.target.value as RoleCode)}
                className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              >
                <option value={RoleCode.CASHIER}>CASHIER</option>
                <option value={RoleCode.ADMIN}>ADMIN</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-copy">
              Max Discount Cap (%)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={maxDiscountPct}
              onChange={(e) => setMaxDiscountPct(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink tabular-nums focus:border-link focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-copy">
              Recovery Gmail (Optional — for Admin OTP Password Reset)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@gmail.com"
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink placeholder:text-muted focus:border-link focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-copy">
              {editing ? 'Reset Password (leave blank to keep current)' : 'Initial Password (min 8 chars)'}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={editing && !password ? undefined : 8}
              required={!editing}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
            />
          </div>

          {editing && (
            <label className="flex items-center gap-2 font-medium text-copy">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Account Active (deactivating queues DEACTIVATE_USER to POS terminals)
            </label>
          )}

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
              {saving ? 'Saving...' : editing ? 'Save Staff Changes' : 'Create Employee'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Employee Activity Drawer */}
      <Drawer
        open={activityTarget !== null}
        onClose={() => setActivityTarget(null)}
        title={activityTarget ? `Activity — ${activityTarget.fullName}` : 'Employee Activity'}
        subtitle={activityTarget ? `@${activityTarget.username}` : undefined}
      >
        {activityLoading && <LoadingState label="Loading staff permissions & activity..." />}
        {activityData && (
          <div className="space-y-5 text-xs">
            <div>
              <h3 className="mb-2 font-semibold uppercase tracking-wide text-muted">
                Role &amp; Effective Permissions ({activityData.role ?? '—'})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {activityData.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-copy"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-semibold uppercase tracking-wide text-muted">
                Recent Audit Activity ({activityData.activityLogs.length})
              </h3>
              <div className="divide-y divide-line rounded-lg border border-line bg-surface">
                {activityData.activityLogs.length === 0 ? (
                  <div className="p-4 text-center text-muted">No logged actions yet.</div>
                ) : (
                  activityData.activityLogs.map((log) => (
                    <div key={log.id} className="px-3 py-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-ink">
                          {log.action}
                        </span>
                        <span className="text-[11px] text-muted">
                          {formatDateTime(log.occurredAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        {log.affectedTable}:{log.affectedId}
                        {log.reason ? ` · ${log.reason}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
