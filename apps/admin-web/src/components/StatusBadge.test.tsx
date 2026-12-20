import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  invoiceStatusTone,
  PriceAckBadge,
  resolveDeviceSyncState,
  SyncStatusBadge,
} from './StatusBadge';

describe('Sync staleness and price acknowledgement badges', () => {
  it('resolves device sync health states accurately without masking stale or queued devices', () => {
    expect(
      resolveDeviceSyncState({
        status: 'ACTIVE',
        isStale: false,
        pendingUploadCount: 0,
        failedUploadCount: 0,
        lastSyncAt: new Date().toISOString(),
      }),
    ).toBe('SYNCED');

    expect(
      resolveDeviceSyncState({
        status: 'ACTIVE',
        isStale: false,
        pendingUploadCount: 4,
        failedUploadCount: 0,
        lastSyncAt: new Date().toISOString(),
      }),
    ).toBe('PENDING_SHOP_SYNC');

    expect(
      resolveDeviceSyncState({
        status: 'ACTIVE',
        isStale: true,
        pendingUploadCount: 0,
        failedUploadCount: 0,
        lastSyncAt: new Date().toISOString(),
      }),
    ).toBe('OFFLINE_STALE');

    expect(
      resolveDeviceSyncState({
        status: 'ACTIVE',
        isStale: false,
        pendingUploadCount: 0,
        failedUploadCount: 1,
        lastSyncAt: new Date().toISOString(),
      }),
    ).toBe('OFFLINE_STALE');
  });

  it('renders Synced (emerald), Pending Shop Sync (gold), and Offline/Stale (rose) badges', () => {
    const { rerender } = render(<SyncStatusBadge state="SYNCED" />);
    const syncedBadge = screen.getByTestId('sync-status-badge');
    expect(syncedBadge.textContent).toContain('Synced');
    expect(syncedBadge.className).toContain('emerald');

    rerender(<SyncStatusBadge state="PENDING_SHOP_SYNC" />);
    const pendingBadge = screen.getByTestId('sync-status-badge');
    expect(pendingBadge.textContent).toContain('Pending Shop Sync');
    expect(pendingBadge.className).toContain('#E7BB58');

    rerender(<SyncStatusBadge state="OFFLINE_STALE" />);
    const staleBadge = screen.getByTestId('sync-status-badge');
    expect(staleBadge.textContent).toContain('Offline/Stale');
    expect(staleBadge.className).toContain('rose');
  });

  it('renders PriceAckBadge distinctly for ACKNOWLEDGED_ALL vs PENDING_SHOP_SYNC', () => {
    const { rerender } = render(<PriceAckBadge summary="ACKNOWLEDGED_ALL" />);
    expect(screen.getByTestId('price-ack-badge').textContent).toContain('ACKNOWLEDGED_ALL');
    expect(screen.getByTestId('price-ack-badge').className).toContain('emerald');

    rerender(<PriceAckBadge summary="PENDING_SHOP_SYNC" />);
    expect(screen.getByTestId('price-ack-badge').textContent).toContain('PENDING_SHOP_SYNC');
    expect(screen.getByTestId('price-ack-badge').className).toContain('#E7BB58');

    rerender(<PriceAckBadge summary="SCHEDULED" />);
    expect(screen.getByTestId('price-ack-badge').textContent).toContain('SCHEDULED');
  });

  it('maps updated billing statuses to dark-surface semantic tones', () => {
    expect(invoiceStatusTone('COMPLETED')).toBe('emerald');
    expect(invoiceStatusTone('PAID')).toBe('emerald');
    expect(invoiceStatusTone('WAITING')).toBe('amber');
    expect(invoiceStatusTone('CANCELLED')).toBe('rose');
    expect(invoiceStatusTone('REFUNDED')).toBe('rose');
    expect(invoiceStatusTone('UNKNOWN')).toBe('slate');
  });
});
