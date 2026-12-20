import type { ReactNode } from 'react';
import type { PriceSyncSummary } from '../lib/types';

export type SyncHealthState = 'SYNCED' | 'PENDING_SHOP_SYNC' | 'OFFLINE_STALE';

export function resolveDeviceSyncState(params: {
  status: string;
  isStale: boolean;
  pendingUploadCount: number;
  failedUploadCount?: number;
  lastSyncAt: string | null;
}): SyncHealthState {
  if (
    params.status !== 'ACTIVE' ||
    params.isStale ||
    !params.lastSyncAt ||
    (params.failedUploadCount ?? 0) > 0
  ) {
    return 'OFFLINE_STALE';
  }
  if (params.pendingUploadCount > 0) {
    return 'PENDING_SHOP_SYNC';
  }
  return 'SYNCED';
}

export function SyncStatusBadge({
  state,
  label,
}: {
  state: SyncHealthState;
  label?: string;
}) {
  if (state === 'SYNCED') {
    return (
      <span
        data-testid="sync-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        {label ?? 'Synced'}
      </span>
    );
  }
  if (state === 'PENDING_SHOP_SYNC') {
    return (
      <span
        data-testid="sync-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-2.5 py-0.5 text-xs font-medium text-[#E7BB58]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#E7BB58]" />
        {label ?? 'Pending Shop Sync'}
      </span>
    );
  }
  return (
    <span
      data-testid="sync-status-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
      {label ?? 'Offline/Stale'}
    </span>
  );
}

export function PriceAckBadge({ summary }: { summary: PriceSyncSummary }) {
  if (summary === 'ACKNOWLEDGED_ALL') {
    return (
      <span
        data-testid="price-ack-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        ACKNOWLEDGED_ALL
      </span>
    );
  }
  if (summary === 'PENDING_SHOP_SYNC') {
    return (
      <span
        data-testid="price-ack-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-2.5 py-0.5 text-xs font-semibold text-[#E7BB58]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#E7BB58]" />
        PENDING_SHOP_SYNC
      </span>
    );
  }
  if (summary === 'SCHEDULED') {
    return (
      <span
        data-testid="price-ack-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#46536A] bg-[#243E8C]/35 px-2.5 py-0.5 text-xs font-semibold text-[#B8C4D9]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#8295C1]" />
        SCHEDULED
      </span>
    );
  }
  return (
    <span
      data-testid="price-ack-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#344158] bg-[#202B40] px-2.5 py-0.5 text-xs font-semibold text-[#B8C4D9]"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[#8295C1]" />
      NO_ACTIVE_DEVICE
    </span>
  );
}

type PillTone = 'emerald' | 'amber' | 'rose' | 'slate' | 'sky' | 'gold';

const TONE_CLASSES: Record<PillTone, string> = {
  emerald: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  amber: 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]',
  rose: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
  slate: 'border-[#344158] bg-[#202B40] text-[#B8C4D9]',
  sky: 'border-[#46536A] bg-[#243E8C]/35 text-[#B8C4D9]',
  gold: 'border-[#E7BB58]/40 bg-[#E7BB58]/15 text-[#E7BB58]',
};

export function StatusPill({
  tone = 'slate',
  children,
  className = '',
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function invoiceStatusTone(status: string): PillTone {
  switch (status) {
    case 'COMPLETED':
    case 'PAID':
      return 'emerald';
    case 'WAITING':
      return 'amber';
    case 'CANCELLED':
    case 'REFUNDED':
      return 'rose';
    default:
      return 'slate';
  }
}

export function foodTypeTone(foodType: string): PillTone {
  switch (foodType) {
    case 'VEG':
      return 'emerald';
    case 'NON_VEG':
      return 'rose';
    case 'EGGETARIAN':
      return 'amber';
    case 'BEVERAGE':
      return 'sky';
    default:
      return 'slate';
  }
}
