import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PricingPage } from './PricingPage';

describe('PricingPage', () => {
  it('renders ACKNOWLEDGED_ALL and PENDING_SHOP_SYNC badges accurately with per-device status', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/pricing/history')) {
        return new Response(
          JSON.stringify([
            {
              id: 'ph-1',
              branchId: 'b-1',
              entityType: 'PRODUCT',
              entityId: 'prod-1',
              entityNameSnapshot: 'Fried Chicken Popcorn',
              oldPricePaise: 18000,
              newPricePaise: 20000,
              changedBy: 'u-admin',
              reason: 'Cost update',
              scheduledFor: null,
              appliedAt: '2026-12-13T12:00:00Z',
              status: 'APPLIED',
              menuVersion: 5,
              createdAt: '2026-12-13T12:00:00Z',
              syncSummary: 'PENDING_SHOP_SYNC',
              deviceStatuses: [
                {
                  deviceId: 'dev-1',
                  deviceName: 'Counter POS 1',
                  deviceCode: '1',
                  acknowledged: false,
                  deviceMenuVersion: 4,
                  lastSyncAt: '2026-12-13T11:45:00Z',
                },
              ],
            },
            {
              id: 'ph-2',
              branchId: 'b-1',
              entityType: 'PRODUCT',
              entityId: 'prod-2',
              entityNameSnapshot: 'Blue Lagoon Mojito',
              oldPricePaise: 8000,
              newPricePaise: 9000,
              changedBy: 'u-admin',
              reason: 'Seasonal revision',
              scheduledFor: null,
              appliedAt: '2026-12-12T10:00:00Z',
              status: 'APPLIED',
              menuVersion: 4,
              createdAt: '2026-12-12T10:00:00Z',
              syncSummary: 'ACKNOWLEDGED_ALL',
              deviceStatuses: [
                {
                  deviceId: 'dev-1',
                  deviceName: 'Counter POS 1',
                  deviceCode: '1',
                  acknowledged: true,
                  deviceMenuVersion: 4,
                  lastSyncAt: '2026-12-13T11:45:00Z',
                },
              ],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          menuVersion: 5,
          checksumSha256: 'abc',
          branch: {
            id: 'b-1',
            brandName: "Bangin'",
            branchCode: 'S',
            name: 'Main Shop',
            address: 'Chennai',
            phone: '9585195800',
            stateCode: '33',
            gstin: null,
            receiptHeader: null,
            receiptFooter: null,
          },
          taxCategories: [],
          categories: [],
          products: [],
          addons: [],
          combos: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<PricingPage />);

    await waitFor(() => {
      expect(screen.getByText('Fried Chicken Popcorn')).toBeTruthy();
    });

    const badges = screen.getAllByTestId('price-ack-badge');
    expect(badges[0].textContent).toContain('PENDING_SHOP_SYNC');
    expect(badges[1].textContent).toContain('ACKNOWLEDGED_ALL');
    expect(screen.getByText('₹180.00')).toBeTruthy();
    expect(screen.getByText('₹200.00')).toBeTruthy();
  });
});
