import { useCallback, useEffect, useState } from 'react';
import { Database, Eye, RefreshCw, ShieldCheck } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Drawer } from '../../components/Modal';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import type { AuditLogRecord, DbStorageSummary, EmployeeRecord } from '../../lib/types';

const ACTION_LABELS: Record<string, string> = {
  PRICE_CHANGED: 'Price updated',
  SCHEDULED_PRICE_APPLIED: 'Scheduled price applied',
  LOGIN_SUCCESS: 'Signed in',
  LOGIN_FAILED: 'Sign-in failed',
  ACCOUNT_LOCKED: 'Account locked',
  LOGOUT: 'Signed out',
  ADMIN_PASSWORD_RESET_OTP: 'Password reset (OTP)',
  POS_ADMIN_LOGIN_BLOCKED: 'POS admin login blocked',
  INVOICE_ISSUED: 'Invoice issued',
  INVOICE_CANCELLED: 'Invoice cancelled',
  ORDER_CANCELLED: 'Order cancelled',
  REFUND_ISSUED: 'Refund issued',
  RECEIPT_REPRINT: 'Receipt reprinted',
  DAILY_CLOSING_SUBMITTED: 'Daily closing submitted',
  CASH_SESSION_OPENED: 'Cash shift opened',
  DEVICE_ENROLLED: 'Terminal paired',
  DEVICE_REVOKED: 'Terminal revoked',
  REMOTE_COMMAND_ISSUED: 'Command queued',
  EMPLOYEE_CREATED: 'Staff account created',
  EMPLOYEE_UPDATED: 'Staff account updated',
  PRODUCT_CREATED: 'Product created',
  PRODUCT_UPDATED: 'Product updated',
  CATEGORY_CREATED: 'Category created',
  CATEGORY_UPDATED: 'Category updated',
  TAX_RATE_CREATED: 'Tax rate added',
  SETTINGS_UPDATED: 'Settings updated',
  BACKUP_CREATED: 'Backup created',
  BACKUP_RESTORED: 'Backup restored',
};

function formatAuditAction(action: string): string {
  return (
    ACTION_LABELS[action] ??
    action
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

function formatRoleLabel(role: string): string {
  if (role === 'ADMIN') return 'Admin';
  if (role === 'CASHIER') return 'Cashier';
  if (role === 'SYSTEM') return 'System';
  return role
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function AuditsPage() {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [dbStorage, setDbStorage] = useState<DbStorageSummary | null>(null);
  const [action, setAction] = useState('');
  const [affectedTable, setAffectedTable] = useState('');
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditLogRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [auditRows, emps, storage] = await Promise.all([
        api.audits.list({
          action: action.trim() || undefined,
          affectedTable: affectedTable.trim() || undefined,
          userId: userId || undefined,
          from: from ? `${from}T00:00:00+05:30` : undefined,
          to: to ? `${to}T23:59:59.999+05:30` : undefined,
          limit: 250,
        }),
        api.employees.list().catch(() => [] as EmployeeRecord[]),
        api.audits.dbStorage().catch(() => null),
      ]);
      setLogs(auditRows);
      setEmployees(emps);
      setDbStorage(storage);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load financial audit logs.');
    } finally {
      setLoading(false);
    }
  }, [action, affectedTable, userId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const userNameMap = new Map(employees.map((e) => [e.id, e.fullName]));
  const storageBarClass =
    !dbStorage
      ? 'bg-secondary'
      : dbStorage.usedPercent >= 85
        ? 'bg-rose-500'
        : dbStorage.usedPercent >= 65
          ? 'bg-action'
          : 'bg-emerald-400';

  return (
    <div>
      <PageHeader
        title="Financial & Security Audits"
        description="Immutable log of price edits, refunds, cancellations, sign-in attempts, and system changes."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-edge bg-raised px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-field"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {dbStorage && (
        <section
          aria-label="Database storage usage"
          className="mb-5 rounded-xl border border-line bg-panel px-5 py-4"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <div className="rounded-lg border border-line bg-surface p-2 text-link">
                <Database className="h-4 w-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Database Storage</h2>
                  <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-copy">
                    {dbStorage.planLabel}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  Live PostgreSQL size checked {formatDateTime(dbStorage.checkedAt)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs">
              <div>
                <div className="text-[11px] text-muted">Free space</div>
                <div className="font-mono text-sm font-bold text-good tabular-nums">
                  {formatBytes(dbStorage.freeBytes)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">Used</div>
                <div className="font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatBytes(dbStorage.usedBytes)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">Usage</div>
                <div className="font-mono text-sm font-semibold text-link tabular-nums">
                  {dbStorage.usedPercent.toFixed(1)}%
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface">
            <div
              className={`h-full rounded-full transition-all ${storageBarClass}`}
              style={{ width: `${Math.max(1.5, Math.min(100, dbStorage.usedPercent))}%` }}
            />
          </div>

          {dbStorage.topTables.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {dbStorage.topTables.map((tbl) => (
                <span
                  key={tbl.name}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] text-copy"
                >
                  <span className="font-mono text-ink">{tbl.name}</span>
                  <span className="text-muted">·</span>
                  <span className="tabular-nums">{tbl.rowCount} rows</span>
                  <span className="text-muted">·</span>
                  <span className="tabular-nums text-muted">{formatBytes(tbl.sizeBytes)}</span>
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="mb-5 grid gap-3 rounded-xl border border-line bg-panel p-4 sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="text"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Action code (e.g. PRICE_CHANGED)"
          className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-link focus:outline-none"
        />
        <input
          type="text"
          value={affectedTable}
          onChange={(e) => setAffectedTable(e.target.value)}
          placeholder="Table (e.g. invoices)"
          className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-link focus:outline-none"
        />
        <select
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          aria-label="Filter by actor"
          className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
        >
          <option value="">All staff</option>
          {employees.map((emp) => (
            <option key={emp.id} value={emp.id}>
              {emp.fullName}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          aria-label="From date"
          className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
        />
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-label="To date"
          className="rounded-lg border border-edge bg-field px-3 py-2 text-xs text-ink focus:border-link focus:outline-none"
        />
      </div>

      {error && (
        <div className="mb-5">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading immutable audit logs..." />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No matching audit events"
          description="Try clearing the action, table, or date filters."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-surface text-xs font-semibold text-copy">
                <tr>
                  <th className="px-4 py-3">Time (IST)</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">By</th>
                  <th className="px-4 py-3">Record</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {logs.map((log) => (
                  <tr key={log.id} className="transition-colors hover:bg-surface">
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {formatDateTime(log.occurredAt)}
                    </td>
                    <td className="px-4 py-3 font-medium text-ink">
                      {formatAuditAction(log.action)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-ink">
                          {log.userId
                            ? (userNameMap.get(log.userId) ?? log.userId.slice(0, 8))
                            : 'System'}
                        </span>
                        <StatusPill tone={log.userRole === 'ADMIN' ? 'gold' : 'slate'}>
                          {formatRoleLabel(log.userRole)}
                        </StatusPill>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-copy">
                      {log.affectedTable}:{log.affectedId.slice(0, 10)}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-copy">
                      {log.reason ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(log)}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-raised px-2.5 py-1 font-medium text-ink transition-colors hover:bg-field"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Drawer
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? formatAuditAction(selected.action) : 'Audit Record'}
        subtitle={
          selected
            ? `${selected.action} · ${selected.affectedTable}:${selected.affectedId} · ${formatDateTime(selected.occurredAt)}`
            : undefined
        }
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <div className="flex items-center gap-2 rounded-lg border border-line bg-surface p-3">
              <ShieldCheck className="h-4 w-4 text-link" />
              <div>
                <div className="font-semibold text-ink">
                  Actor role: {formatRoleLabel(selected.userRole)}
                </div>
                {selected.reason && (
                  <div className="text-copy">Reason: {selected.reason}</div>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="mb-1.5 font-semibold text-copy">Previous Value</h3>
                <pre className="max-h-96 overflow-auto rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 font-mono text-[11px] text-danger">
                  {selected.previousValueJson !== null
                    ? JSON.stringify(selected.previousValueJson, null, 2)
                    : 'null'}
                </pre>
              </div>
              <div>
                <h3 className="mb-1.5 font-semibold text-copy">New Value</h3>
                <pre className="max-h-96 overflow-auto rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 font-mono text-[11px] text-good">
                  {selected.newValueJson !== null
                    ? JSON.stringify(selected.newValueJson, null, 2)
                    : 'null'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
