import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { AppRoutes } from './App';
import { AuthProvider } from './context/AuthContext';
import { clearStoredAuth, saveStoredAuth } from './lib/api';

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockAdminSession() {
  saveStoredAuth({
    accessToken: 'valid-admin-token',
    refreshToken: 'valid-refresh-token',
    user: {
      id: 'u-admin',
      branchId: 'b-1',
      username: 'admin',
      fullName: 'Store Administrator',
      role: RoleCode.ADMIN,
      permissions: Object.values(PermissionCode),
      maxDiscountBps: 10000,
      isActive: true,
    },
  });
}

function setupApiMock() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/health')) {
      return jsonRes({ status: 'ok', service: 'bangin-backend', timestamp: new Date().toISOString() });
    }
    if (url.includes('/cash-closings')) {
      return jsonRes({ closings: [], sessions: [] });
    }
    if (url.includes('/auth/me')) {
      return jsonRes({
        id: 'u-admin',
        branchId: 'b-1',
        username: 'admin',
        fullName: 'Store Administrator',
        role: RoleCode.ADMIN,
        permissions: Object.values(PermissionCode),
        maxDiscountBps: 10000,
        isActive: true,
      });
    }
    if (url.includes('/dashboard/overview')) {
      return jsonRes({
        kpis: {
          todaySalesPaise: 50000,
          yesterdaySalesPaise: 40000,
          weeklySalesPaise: 250000,
          monthlySalesPaise: 900000,
          yearlySalesPaise: 1200000,
          totalInvoices: 5,
          averageOrderValuePaise: 10000,
          totalDiscountsPaise: 0,
          totalRefundsPaise: 0,
          cashCollectionsPaise: 30000,
          upiCollectionsPaise: 20000,
          totalExpensesPaise: 15000,
          estimatedProfitPaise: 885000,
          isProfitEstimated: true,
        },
        categoryWiseSales: [],
        bestSellingProducts: [],
        lowestSellingProducts: [],
        peakSalesHours: Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: 0, salesPaise: 0 })),
        dailyTrend: [],
        dailyClosingStatus: null,
        deviceSyncStatus: [],
      });
    }
    if (url.includes('/sales/invoices')) return jsonRes([]);
    if (url.includes('/sales/breakdowns')) return jsonRes({ cashierWise: [], paymentWise: [], productWise: [] });
    if (url.includes('/orders')) return jsonRes([]);
    if (url.includes('/products')) return jsonRes([]);
    if (url.includes('/menu/snapshot')) {
      return jsonRes({
        menuVersion: 1,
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
      });
    }
    if (url.includes('/categories')) return jsonRes([]);
    if (url.includes('/addons')) return jsonRes([]);
    if (url.includes('/pricing/history')) return jsonRes([]);
    if (url.includes('/gst/tax-categories')) return jsonRes([]);
    if (url.includes('/gst/reports/summary')) {
      return jsonRes({
        periodYm: '2026-12',
        summary: { netTaxablePaise: 0, netCgstPaise: 0, netSgstPaise: 0, netIgstPaise: 0, netTotalTaxPaise: 0 },
        hsnSummary: [],
        invoiceRegister: [],
        creditNotes: [],
        gstr1Preparation: {
          periodYm: '2026-12',
          autoFilingSupported: false,
          disclaimer: 'Preparation summary only.',
          b2cSmallSupplies: { invoiceCount: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 },
          creditNotesCount: 0,
          hsnSummary: [],
        },
        gstr3bPreparation: {
          periodYm: '2026-12',
          autoFilingSupported: false,
          disclaimer: 'Preparation summary only.',
          table3_1_a_outwardTaxable: { taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 },
        },
      });
    }
    if (url.includes('/audits/db-storage')) {
      return jsonRes({
        planLabel: 'Neon Free Tier (512 MB)',
        usedBytes: 12 * 1024 * 1024,
        freeBytes: 500 * 1024 * 1024,
        quotaBytes: 512 * 1024 * 1024,
        usedPercent: 2.34,
        checkedAt: new Date().toISOString(),
        topTables: [{ name: 'invoices', sizeBytes: 64 * 1024, rowCount: 5 }],
      });
    }
    if (url.includes('/audits')) return jsonRes([]);
    if (url.includes('/employees')) return jsonRes([]);
    if (url.includes('/inventory/ingredients')) return jsonRes([]);
    if (url.includes('/inventory/suppliers')) return jsonRes([]);
    if (url.includes('/inventory/recipes')) return jsonRes([]);
    if (url.includes('/inventory/movements')) return jsonRes([]);
    if (url.includes('/expenses/categories')) return jsonRes([]);
    if (url.includes('/expenses')) return jsonRes([]);
    if (url.includes('/analytics/profit-loss')) {
      return jsonRes({
        fromDate: '2026-12-01',
        toDate: '2026-12-13',
        isEstimated: true,
        disclaimer: 'Estimated notice',
        grossSalesPaise: 0,
        netTaxableSalesPaise: 0,
        refundsPaise: 0,
        netRevenuePaise: 0,
        rawMaterialsPurchasesPaise: 0,
        operatingExpensesPaise: 0,
        estimatedGrossProfitPaise: 0,
        estimatedNetProfitPaise: 0,
        expenseByCategory: [],
      });
    }
    if (url.includes('/customers/status')) return jsonRes({ loyaltyModuleEnabled: false, note: 'Standby' });
    if (url.includes('/customers')) return jsonRes([]);
    if (url.includes('/devices')) return jsonRes([]);
    if (url.includes('/sync/overview')) {
      return jsonRes({ devices: [], recentEvents: [], failures: [], unresolvedFailuresCount: 0 });
    }
    if (url.includes('/settings/branch')) {
      return jsonRes({
        id: 'b-1',
        brandName: "Bangin'",
        branchCode: 'S',
        name: 'Main Shop',
        address: 'Chennai',
        phone: '9585195800',
        stateCode: '33',
        gstin: '',
        receiptHeader: '',
        receiptFooter: '',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    if (url.includes('/settings/updates')) return jsonRes([]);
    if (url.includes('/settings/backups')) {
      return jsonRes({
        backupDir: './backups',
        retentionDays: 30,
        storageDriver: 'local',
        pgBackupScript: 'infra/scripts/backup-postgres.sh',
        pgRestoreScript: 'infra/scripts/restore-postgres.sh',
      });
    }
    return jsonRes({});
  });
}

describe('Admin Portal routing & navigation', () => {
  beforeEach(() => {
    localStorage.clear();
    clearStoredAuth();
  });

  it('redirects unauthenticated visitors from protected routes to /login', async () => {
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/gst']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Bangin' Central Admin Portal/i)).toBeTruthy();
    });
  });

  it('blocks CASHIER sessions stored in localStorage and redirects to /login', async () => {
    saveStoredAuth({
      accessToken: 'cashier-token',
      refreshToken: 'cashier-refresh',
      user: {
        id: 'u-cashier',
        branchId: 'b-1',
        username: 'cashier1',
        fullName: 'Cashier One',
        role: RoleCode.CASHIER,
        permissions: [PermissionCode.BILLING_CREATE],
        maxDiscountBps: 0,
        isActive: true,
      },
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pricing']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Bangin' Central Admin Portal/i)).toBeTruthy();
    });
  });

  it(
    'renders all 15 authenticated navigation links and navigates across modules cleanly',
    async () => {
      mockAdminSession();
      setupApiMock();

      render(
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>,
      );

      await waitFor(
        () => {
          expect(screen.getByRole('heading', { name: 'Store overview' })).toBeTruthy();
        },
        { timeout: 10000 },
      );

      const expectedRoutes = [
        ['Dashboard', '/'],
        ['Sales & Invoices', '/sales'],
        ['Orders', '/orders'],
        ['Products', '/products'],
        ['Categories', '/categories'],
        ['Pricing & Sync', '/pricing'],
        ['GST Reports', '/gst'],
        ['Financial Audits', '/audits'],
        ['Employees', '/employees'],
        ['Inventory & Recipes', '/inventory'],
        ['Expenses & P&L', '/expenses'],
        ['POS Devices', '/devices'],
        ['Synchronization', '/sync'],
        ['Settings', '/settings'],
      ] as const;

      for (const [label, href] of expectedRoutes) {
        const link = screen.getByRole('link', { name: label });
        expect(link.getAttribute('href')).toBe(href);
      }

      // Optional standby Customers (Loyalty) link stays hidden while FEATURE_CUSTOMER_LOYALTY=false
      expect(screen.queryByRole('link', { name: 'Customers' })).toBeNull();

      fireEvent.click(screen.getByRole('link', { name: 'GST Reports' }));
      await waitFor(
        () => {
          expect(screen.getByText('GST Reports & Configurable Tax Rules')).toBeTruthy();
        },
        { timeout: 10000 },
      );

      fireEvent.click(screen.getByRole('link', { name: 'Synchronization' }));
      await waitFor(
        () => {
          expect(screen.getByText('Synchronization Monitor')).toBeTruthy();
        },
        { timeout: 10000 },
      );

      fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
      await waitFor(
        () => {
          expect(screen.getByText('Brand, Shop & Receipt Profile')).toBeTruthy();
        },
        { timeout: 10000 },
      );
    },
    20000,
  );
});
