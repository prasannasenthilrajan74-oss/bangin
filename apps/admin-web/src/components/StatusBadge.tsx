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
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-good"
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
        className="inline-flex items-center gap-1.5 rounded-full border border-link/35 bg-tint px-2.5 py-0.5 text-xs font-medium text-link"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-action" />
        {label ?? 'Pending Shop Sync'}
      </span>
    );
  }
  return (
    <span
      data-testid="sync-status-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-danger"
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
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-good"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        Synced to all
      </span>
    );
  }
  if (summary === 'PENDING_SHOP_SYNC') {
    return (
      <span
        data-testid="price-ack-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-link/35 bg-tint px-2.5 py-0.5 text-xs font-medium text-link"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-action" />
        Pending sync
      </span>
    );
  }
  if (summary === 'SCHEDULED') {
    return (
      <span
        data-testid="price-ack-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-edge bg-surface px-2.5 py-0.5 text-xs font-medium text-copy"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-muted" />
        Scheduled
      </span>
    );
  }
  return (
    <span
      data-testid="price-ack-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-medium text-copy"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-muted" />
      No active terminal
    </span>
  );
}

type PillTone = 'emerald' | 'amber' | 'rose' | 'slate' | 'sky' | 'gold';

const TONE_CLASSES: Record<PillTone, string> = {
  emerald: 'border-emerald-500/30 bg-emerald-500/15 text-good',
  amber: 'border-link/35 bg-tint text-link',
  rose: 'border-rose-500/30 bg-rose-500/15 text-danger',
  slate: 'border-line bg-surface text-copy',
  sky: 'border-edge bg-surface text-copy',
  gold: 'border-link/40 bg-tint text-link',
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
