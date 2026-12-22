import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './DashboardPage';
import { offsetDay, reportBounds, reportRange } from '../../lib/reporting';

describe('DashboardPage', () => {
  it('keeps IST date bounds and validates report links before querying', () => {
    expect(offsetDay('2026-01-01', -1)).toBe('2025-12-31');
    expect(reportBounds({ from: '2026-12-13', to: '2026-12-14' })).toEqual({
      from: '2026-12-13T00:00:00.000+05:30',
      to: '2026-12-14T23:59:59.999+05:30',
    });
    expect(reportRange(new URLSearchParams('from=2026-12-14&to=2026-12-13'), '2026-12-22')).toEqual({
      from: '2026-12-01', to: '2026-12-22',
    });
  });
  it('renders live API KPIs, estimated profit badge, and device sync freshness warnings', async () => {
    const staleDate = new Date(Date.now() - 45 * 60000).toISOString();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          kpis: {
            todaySalesPaise: 36000,
            yesterdaySalesPaise: 18000,
            weeklySalesPaise: 120000,
            monthlySalesPaise: 450000,
            yearlySalesPaise: 950000,
            totalInvoices: 12,
            averageOrderValuePaise: 30000,
            totalDiscountsPaise: 1500,
            totalRefundsPaise: 0,
            cashCollectionsPaise: 20000,
            upiCollectionsPaise: 16000,
            totalExpensesPaise: 50000,
            estimatedProfitPaise: 400000,
            isProfitEstimated: true,
          },
          categoryWiseSales: [{ name: 'Fried Chicken', revenuePaise: 36000, qty: 2 }],
          bestSellingProducts: [{ name: 'Fried Chicken Popcorn', qty: 2, revenuePaise: 36000 }],
          lowestSellingProducts: [{ name: 'Blue Lagoon Mojito', qty: 1, revenuePaise: 8000 }],
          peakSalesHours: Array.from({ length: 24 }, (_, hour) => ({
            hour,
            invoices: hour === 13 ? 4 : 0,
            salesPaise: hour === 13 ? 36000 : 0,
          })),
          dailyTrend: [{ date: '2026-12-13', salesPaise: 36000, invoices: 12 }],
          dailyClosingStatus: null,
          deviceSyncStatus: [
            {
              deviceId: 'dev-1',
              deviceName: 'Counter POS 1',
              deviceCode: '1',
              status: 'ACTIVE',
              lastSyncAt: staleDate,
              pendingUploadCount: 3,
              failedUploadCount: 0,
              lastMenuVersion: 4,
              isStale: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('₹360.00').length).toBeGreaterThanOrEqual(1);
    });

    expect(screen.getByText('₹4,000.00')).toBeTruthy();
    expect(screen.getByText('Estimated — not audited statutory profit')).toBeTruthy();
    expect(screen.getByText(/Sync Freshness Warning:/i)).toBeTruthy();
    expect(screen.getByText('Counter POS 1')).toBeTruthy();
    expect(screen.getByTestId('sync-status-badge').textContent).toContain('Offline/Stale');
    expect(screen.getByText('Fried Chicken Popcorn')).toBeTruthy();
  });
});
