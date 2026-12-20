import { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, CheckCircle2, Eye, RefreshCw } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Drawer } from '../../components/Modal';
import { resolveDeviceSyncState, StatusPill, SyncStatusBadge } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, formatRelativeSyncAge } from '../../lib/format';
import type { SyncOverviewResponse } from '../../lib/types';

export function SyncPage() {
  const [data, setData] = useState<SyncOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolvingAll, setResolvingAll] = useState(false);
  const [inspectedTitle, setInspectedTitle] = useState<string | null>(null);
  const [inspectedPayload, setInspectedPayload] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.sync.overview();
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load synchronization overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleResolve(id: string) {
    setResolvingId(id);
    setError(null);
    try {
      await api.sync.resolveFailure(id, 'Reviewed and resolved in Admin Portal');
      setNotice('Marked failed sync event as resolved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to resolve sync failure.');
    } finally {
      setResolvingId(null);
    }
  }

  async function handleResolveAll() {
    setResolvingAll(true);
    setError(null);
    try {
      const res = await api.sync.resolveAllFailures('Bulk resolved in Admin Portal');
      setNotice(`Resolved ${res.resolvedCount} failed sync event(s).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to resolve all sync failures.');
    } finally {
      setResolvingAll(false);
    }
  }

  const deviceNameMap = new Map(
    (data?.devices ?? []).map((d) => [d.id, `${d.deviceName} (${d.deviceCode})`]),
  );
  const allFailures = data?.failures ?? [];
  const unresolvedCount =
    data?.unresolvedFailuresCount ?? allFailures.filter((f) => !f.resolvedAt).length;
  const visibleFailures = showResolved ? allFailures : allFailures.filter((f) => !f.resolvedAt);

  return (
    <div>
      <PageHeader
        title="Synchronization Monitor"
        description="Track terminal sync health, ingested POS transactions, and failed upload events."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-6">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading && !data ? (
        <LoadingState label="Loading sync events and failure records..." />
      ) : (
        data && (
          <div className="space-y-6">
            {/* KPI Summary */}
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile label="Enrolled Devices" value={data.devices.length} />
              <StatTile
                label="Pending Uploads"
                value={data.devices.reduce((s, d) => s + d.pendingUploadCount, 0)}
              />
              <StatTile label="Recent Ingested Events" value={data.recentEvents.length} />
              <StatTile
                label="Unresolved Failures"
                value={unresolvedCount}
                danger={unresolvedCount > 0}
              />
            </section>

            {/* Device Sync Status */}
            <section className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <h2 className="mb-3 text-sm font-semibold text-[#F2F5FC]">Terminal Sync Health</h2>
              {data.devices.length === 0 ? (
                <EmptyState
                  title="No devices paired"
                  description="Enroll a POS terminal to monitor sync health."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#B8C4D9]">
                      <tr>
                        <th className="py-2">Device</th>
                        <th className="py-2">Sync State</th>
                        <th className="py-2">Last Sync</th>
                        <th className="py-2">Menu Ver.</th>
                        <th className="py-2 text-right">Pending</th>
                        <th className="py-2 text-right">Reported Failed</th>
                        <th className="py-2">DB Integrity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {data.devices.map((d) => {
                        const ageMin = d.lastSyncAt
                          ? Math.floor((Date.now() - new Date(d.lastSyncAt).getTime()) / 60000)
                          : null;
                        const state = resolveDeviceSyncState({
                          status: d.status,
                          isStale: d.status === 'ACTIVE' && (ageMin === null || ageMin > 15),
                          pendingUploadCount: d.pendingUploadCount,
                          failedUploadCount: d.failedUploadCount,
                          lastSyncAt: d.lastSyncAt,
                        });
                        return (
                          <tr key={d.id} className="hover:bg-[#202B40]">
                            <td className="py-2.5 font-semibold text-[#F2F5FC]">
                              {d.deviceName}{' '}
                              <span className="font-mono text-[#8295C1]">({d.deviceCode})</span>
                            </td>
                            <td className="py-2.5">
                              <SyncStatusBadge state={state} />
                            </td>
                            <td className="py-2.5 text-[#B8C4D9]">
                              {formatRelativeSyncAge(d.lastSyncAt)}
                              {d.lastSyncAt ? ` (${formatDateTime(d.lastSyncAt)})` : ''}
                            </td>
                            <td className="py-2.5 font-mono text-[#B8C4D9]">v{d.lastMenuVersion}</td>
                            <td className="tabular-nums py-2.5 text-right font-semibold text-[#F2F5FC]">
                              {d.pendingUploadCount}
                            </td>
                            <td
                              className={`tabular-nums py-2.5 text-right font-semibold ${
                                d.failedUploadCount > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'
                              }`}
                            >
                              {d.failedUploadCount}
                            </td>
                            <td className="py-2.5">
                              <StatusPill tone={d.dbIntegrityOk ? 'emerald' : 'rose'}>
                                {d.dbIntegrityOk ? 'OK' : 'ISSUE'}
                              </StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Failed Sync Events */}
            <section className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <AlertOctagon
                    className={`h-4 w-4 ${unresolvedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
                  />
                  <h2 className="text-sm font-semibold text-[#F2F5FC]">
                    Failed Sync Events ({unresolvedCount} unresolved)
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-[#B8C4D9]">
                    <input
                      type="checkbox"
                      checked={showResolved}
                      onChange={(e) => setShowResolved(e.target.checked)}
                    />
                    Show resolved
                  </label>
                  {unresolvedCount > 0 && (
                    <button
                      type="button"
                      disabled={resolvingAll}
                      onClick={() => void handleResolveAll()}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {resolvingAll ? 'Resolving...' : 'Resolve All'}
                    </button>
                  )}
                </div>
              </div>

              {visibleFailures.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#46536A] bg-[#202B40] p-4 text-xs text-[#8295C1]">
                  {showResolved
                    ? 'No sync failures recorded.'
                    : 'Zero unresolved sync failures. All active queues are healthy.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#B8C4D9]">
                      <tr>
                        <th className="py-2">Created</th>
                        <th className="py-2">Device</th>
                        <th className="py-2">Error Code</th>
                        <th className="py-2">Message</th>
                        <th className="py-2">Status</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {visibleFailures.map((f) => (
                        <tr key={f.id} className={`hover:bg-[#202B40] ${f.resolvedAt ? 'opacity-65' : ''}`}>
                          <td className="py-2 text-[#8295C1]">{formatDateTime(f.createdAt)}</td>
                          <td className="py-2 font-medium text-[#F2F5FC]">
                            {deviceNameMap.get(f.deviceId) ?? f.deviceId}
                          </td>
                          <td className="py-2 font-mono font-semibold text-rose-300">
                            {f.errorCode}
                          </td>
                          <td className="max-w-md py-2 text-[#B8C4D9]">{f.errorMessage}</td>
                          <td className="py-2">
                            {f.resolvedAt ? (
                              <StatusPill tone="emerald">Resolved</StatusPill>
                            ) : (
                              <StatusPill tone="rose">Unresolved</StatusPill>
                            )}
                          </td>
                          <td className="py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectedTitle(`Sync Failure — ${f.errorCode}`);
                                  setInspectedPayload(f.payloadJson);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-[#46536A] bg-[#252F43] px-2 py-1 font-medium text-[#F2F5FC] hover:bg-[#293750]"
                              >
                                <Eye className="h-3 w-3" />
                                Inspect
                              </button>
                              {!f.resolvedAt && (
                                <button
                                  type="button"
                                  disabled={resolvingId === f.id}
                                  onClick={() => void handleResolve(f.id)}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  {resolvingId === f.id ? '...' : 'Resolve'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Recent Ingested Sync Events */}
            <section className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
              <h2 className="mb-3 text-sm font-semibold text-[#F2F5FC]">
                Recent Ingested Events ({data.recentEvents.length})
              </h2>
              {data.recentEvents.length === 0 ? (
                <p className="text-xs text-[#8295C1]">No sync events ingested yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#344158] text-[#B8C4D9]">
                      <tr>
                        <th className="py-2">Received At</th>
                        <th className="py-2">Device</th>
                        <th className="py-2">Seq #</th>
                        <th className="py-2">Event Type</th>
                        <th className="py-2">Aggregate</th>
                        <th className="py-2">Status</th>
                        <th className="py-2 text-right">Payload</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#344158]">
                      {data.recentEvents.map((ev) => (
                        <tr key={ev.id} className="hover:bg-[#202B40]">
                          <td className="py-2 text-[#8295C1]">{formatDateTime(ev.receivedAt)}</td>
                          <td className="py-2 text-[#B8C4D9]">
                            {deviceNameMap.get(ev.deviceId) ?? ev.deviceId.slice(0, 8)}
                          </td>
                          <td className="tabular-nums py-2 font-mono text-[#B8C4D9]">
                            {ev.sequenceNo}
                          </td>
                          <td className="py-2 font-mono font-semibold text-[#F2F5FC]">
                            {ev.eventType}
                          </td>
                          <td className="py-2 font-mono text-[11px] text-[#8295C1]">
                            {ev.aggregateType}:{ev.aggregateId.slice(0, 12)}
                          </td>
                          <td className="py-2">
                            <StatusPill tone="emerald">{ev.status}</StatusPill>
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedTitle(`Sync Event — ${ev.eventType}`);
                                setInspectedPayload(ev.payloadJson);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-[#46536A] bg-[#252F43] px-2 py-1 font-medium text-[#F2F5FC] hover:bg-[#293750]"
                            >
                              <Eye className="h-3 w-3" />
                              Payload
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )
      )}

      <Drawer
        open={inspectedTitle !== null}
        onClose={() => setInspectedTitle(null)}
        title={inspectedTitle ?? 'Payload Inspector'}
      >
        <pre className="overflow-auto rounded-lg border border-[#344158] bg-[#0B1220] p-4 font-mono text-xs text-[#B8C4D9]">
          {JSON.stringify(inspectedPayload, null, 2)}
        </pre>
      </Drawer>
    </div>
  );
}

function StatTile({
  label,
  value,
  danger = false,
}: {
  label: string;
  value: number;
  danger?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        danger
          ? 'border-rose-500/35 bg-rose-500/15'
          : 'border-[#344158] bg-[#1A2539]'
      }`}
    >
      <div className={`text-xs font-medium ${danger ? 'text-rose-200' : 'text-[#8295C1]'}`}>
        {label}
      </div>
      <div
        className={`tabular-nums mt-1.5 text-2xl font-bold ${
          danger ? 'text-rose-300' : 'text-[#F2F5FC]'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
