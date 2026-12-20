import { useCallback, useEffect, useState } from 'react';
import { Eye, RefreshCw, ShieldCheck } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Drawer } from '../../components/Modal';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { AuditLogRecord, EmployeeRecord } from '../../lib/types';

export function AuditsPage() {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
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
      const [auditRows, emps] = await Promise.all([
        api.audits.list({
          action: action.trim() || undefined,
          affectedTable: affectedTable.trim() || undefined,
          userId: userId || undefined,
          from: from ? `${from}T00:00:00.000Z` : undefined,
          to: to ? `${to}T23:59:59.999Z` : undefined,
          limit: 250,
        }),
        api.employees.list().catch(() => [] as EmployeeRecord[]),
      ]);
      setLogs(auditRows);
      setEmployees(emps);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load financial audit logs.');
    } finally {
      setLoading(false);
    }
  }, [action, affectedTable, userId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const userNameMap = new Map(employees.map((e) => [e.id, `${e.fullName} (@${e.username})`]));

  return (
    <div>
      <PageHeader
        title="Financial & Security Audit Explorer"
        description="Append-only immutable trail of price changes, refunds, cancellations, logins, and system edits."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      <div className="mb-6 grid gap-3 rounded-xl border border-[#344158] bg-[#1A2539] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="text"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Exact Action (e.g. PRICE_CHANGED)"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
        />
        <input
          type="text"
          value={affectedTable}
          onChange={(e) => setAffectedTable(e.target.value)}
          placeholder="Table (e.g. invoices, products)"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
        />
        <select
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          aria-label="Filter by actor"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        >
          <option value="">All Actors</option>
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
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        />
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-label="To date"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        />
      </div>

      {error && (
        <div className="mb-6">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading immutable audit logs..." />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No matching audit events"
          description="Try clearing the action/table/date filters."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor &amp; Role</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3 text-right">Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#344158] text-xs">
                {logs.map((log) => (
                  <tr key={log.id} className="transition-colors hover:bg-[#202B40]">
                    <td className="px-4 py-3 whitespace-nowrap text-[#8295C1]">
                      {formatDateTime(log.occurredAt)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#F2F5FC]">
                      {log.action}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[#F2F5FC]">
                        {log.userId
                          ? (userNameMap.get(log.userId) ?? log.userId.slice(0, 8))
                          : 'System'}
                      </div>
                      <StatusPill tone={log.userRole === 'ADMIN' ? 'gold' : 'slate'}>
                        {log.userRole}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#B8C4D9]">
                      {log.affectedTable}:{log.affectedId.slice(0, 14)}
                    </td>
                    <td className="px-4 py-3 text-[#B8C4D9]">{log.reason ?? '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(log)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 font-medium text-[#F2F5FC] hover:bg-[#293750]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect JSON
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
        title={selected ? `Audit Diff — ${selected.action}` : 'Audit Diff'}
        subtitle={
          selected
            ? `${selected.affectedTable} · ${selected.affectedId} · ${formatDateTime(selected.occurredAt)}`
            : undefined
        }
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <div className="flex items-center gap-2 rounded-lg border border-[#344158] bg-[#202B40] p-3">
              <ShieldCheck className="h-4 w-4 text-[#E7BB58]" />
              <div>
                <div className="font-semibold text-[#F2F5FC]">
                  Actor Role: {selected.userRole}
                </div>
                {selected.reason && (
                  <div className="text-[#B8C4D9]">Reason: {selected.reason}</div>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="mb-1.5 font-semibold text-[#B8C4D9]">
                  Previous Value (Before)
                </h3>
                <pre className="max-h-96 overflow-auto rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 font-mono text-[11px] text-rose-100">
                  {selected.previousValueJson !== null
                    ? JSON.stringify(selected.previousValueJson, null, 2)
                    : 'null'}
                </pre>
              </div>
              <div>
                <h3 className="mb-1.5 font-semibold text-[#B8C4D9]">New Value (After)</h3>
                <pre className="max-h-96 overflow-auto rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 font-mono text-[11px] text-emerald-100">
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
