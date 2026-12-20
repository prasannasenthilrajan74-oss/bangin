import React from 'react';
import { RefreshCw, Wifi, WifiOff, AlertTriangle } from 'lucide-react';
import type { SessionDto, SyncStatusDto } from '../lib/ipc';
import { formatDateTime } from '../lib/format';

export function StatusBar({
  session,
  activeOrderNumber,
  syncStatus,
  syncing,
  localMenuVersion,
  onTriggerSync,
}: {
  session: SessionDto;
  activeOrderNumber: string | null;
  syncStatus: SyncStatusDto | null;
  syncing: boolean;
  localMenuVersion: number;
  onTriggerSync: () => void;
}) {
  const isOnline = syncStatus?.isOnline ?? false;
  const pending = syncStatus?.pendingCount ?? 0;
  const failed = syncStatus?.failedCount ?? 0;
  const menuVersion = syncStatus?.localMenuVersion ?? localMenuVersion;

  return (
    <footer className="flex h-10 shrink-0 items-center justify-between border-t border-[#344158] bg-[#0B1220] px-4 text-xs text-[#B8C4D9]">
      <div className="flex items-center gap-3 overflow-hidden">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="font-bold text-[#F2F5FC]">{session.fullName}</span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              session.role === 'ADMIN'
                ? 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
                : 'border-[#46536A] bg-[#243E8C]/35 text-[#B8C4D9]'
            }`}
          >
            {session.role}
          </span>
        </div>

        <span className="text-[#344158]">|</span>

        <span className="whitespace-nowrap text-[#8295C1]">
          Order:{' '}
          <strong className="font-mono text-[#F2F5FC]">
            {activeOrderNumber ?? 'New Order'}
          </strong>
        </span>

        <span className="hidden text-[#344158] md:inline">|</span>

        <span
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            isOnline
              ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
              : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
          }`}
        >
          {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
          {isOnline ? 'Online · Auto-Sync' : 'Offline · Reconnecting...'}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden items-center gap-2 whitespace-nowrap sm:flex tabular-nums">
          <span className="text-[#8295C1]">
            Pending: <strong className="text-[#F2F5FC]">{pending}</strong>
          </span>
          <span className="text-[#344158]">|</span>
          <span
            className={
              failed > 0
                ? 'flex items-center gap-1 font-bold text-rose-300'
                : 'text-[#8295C1]'
            }
          >
            {failed > 0 && <AlertTriangle className="h-3.5 w-3.5 text-rose-300" />}
            Failed: <strong className={failed > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'}>{failed}</strong>
          </span>
        </div>

        <span className="hidden text-[#344158] lg:inline">|</span>

        <span className="hidden whitespace-nowrap text-[#8295C1] lg:inline">
          Last Sync:{' '}
          <strong className="text-[#B8C4D9]">
            {formatDateTime(syncStatus?.lastSyncAt)}
          </strong>
        </span>

        <span className="hidden text-[#344158] md:inline">|</span>

        <span className="whitespace-nowrap text-[#8295C1] tabular-nums">
          Menu <strong className="text-[#F2F5FC]">v{menuVersion}</strong>
        </span>

        <button
          type="button"
          onClick={onTriggerSync}
          disabled={syncing}
          aria-label="Sync now"
          title="Force sync"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#344158] bg-[#252F43] text-[#B8C4D9] transition hover:border-[#46536A] hover:bg-[#243E8C] hover:text-[#F2F5FC] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </footer>
  );
}
