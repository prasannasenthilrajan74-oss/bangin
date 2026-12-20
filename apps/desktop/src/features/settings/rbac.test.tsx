import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { App } from '../../App';
import { SettingsView } from './SettingsView';
import type {
  DeviceConfigDto,
  SessionDto,
  SyncStatusDto,
} from '../../lib/ipc';

const mockInvoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

const DEVICE_CONFIG: DeviceConfigDto = {
  isEnrolled: true,
  deviceId: 'dev-1',
  branchId: 'branch-1',
  deviceCode: '1',
  deviceName: 'Counter 1',
  apiBaseUrl: 'http://localhost:4000/api/v1',
  printerWidthMm: 80,
  printerMode: 'WINDOWS_SPOOLER',
  printerName: 'POS-80',
  backupFrequencyHours: 24,
};

const SYNC_STATUS: SyncStatusDto = {
  isOnline: false,
  lastSyncAt: null,
  pendingCount: 2,
  failedCount: 0,
  localMenuVersion: 4,
  latestRemoteMenuVersion: null,
  lastError: null,
  failures: [],
};

const CASHIER_SESSION: SessionDto = {
  sessionId: 's-cashier',
  userId: 'u-cashier',
  branchId: 'branch-1',
  username: 'cashier',
  fullName: 'Kiran Cashier',
  role: RoleCode.CASHIER,
  permissions: [
    PermissionCode.BILLING_CREATE,
    PermissionCode.ORDER_MANAGE,
    PermissionCode.INVOICE_ISSUE,
    PermissionCode.INVOICE_VIEW,
    PermissionCode.PAYMENT_RECORD,
    PermissionCode.RECEIPT_PRINT,
    PermissionCode.CASH_SESSION_MANAGE,
    PermissionCode.PRODUCT_READ,
  ],
  maxDiscountBps: 500,
  expiresAt: '2026-12-31T23:59:59Z',
};

const ADMIN_SESSION: SessionDto = {
  sessionId: 's-admin',
  userId: 'u-admin',
  branchId: 'branch-1',
  username: 'admin',
  fullName: 'Store Admin',
  role: RoleCode.ADMIN,
  permissions: Object.values(PermissionCode),
  maxDiscountBps: 10000,
  expiresAt: '2026-12-31T23:59:59Z',
};

describe('RBAC UI Boundaries & App Onboarding/Shift Flows', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue(null);
  });

  it('hides all system-config, backup/restore, audit, and menu import/export controls from Cashiers in SettingsView', () => {
    render(
      <SettingsView
        session={CASHIER_SESSION}
        deviceConfig={DEVICE_CONFIG}
        syncStatus={SYNC_STATUS}
        syncing={false}
        onDeviceConfigUpdated={vi.fn()}
        onTriggerSync={vi.fn()}
        onCatalogUpdated={vi.fn()}
      />,
    );

    expect(screen.getByText(/CASHIER READ-ONLY/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sync Now/i })).toBeTruthy();

    // Must render ZERO system-config, backup, or menu import/export buttons
    expect(screen.queryByRole('button', { name: /Save System Config/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Import Local Menu JSON/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Export Menu JSON/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Create Verified Backup/i })).toBeNull();
    expect(screen.queryByText(/Append-Only Local Audit Trail/i)).toBeNull();
  });

  it('shows system-config, menu import/export, backup/restore, and audit trail to Admin in SettingsView', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_backups') return [];
      if (cmd === 'list_audit_logs') return [];
      return null;
    });

    render(
      <SettingsView
        session={ADMIN_SESSION}
        deviceConfig={DEVICE_CONFIG}
        syncStatus={SYNC_STATUS}
        syncing={false}
        onDeviceConfigUpdated={vi.fn()}
        onTriggerSync={vi.fn()}
        onCatalogUpdated={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/ADMIN ACCESS/i)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /Save System Config/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Import Local Menu JSON/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Export Menu JSON/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Create Verified Backup/i })).toBeTruthy();
    expect(screen.getByText(/Append-Only Local Audit Trail/i)).toBeTruthy();
  });

  it('shows OnboardingView when device is not enrolled yet', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_device_config') {
        return { ...DEVICE_CONFIG, isEnrolled: false, deviceId: null };
      }
      if (cmd === 'get_current_session') return null;
      if (cmd === 'get_sync_status') return SYNC_STATUS;
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Bangin' POS — Terminal Setup/i)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /Enroll with Admin Server/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Offline Initial Setup/i })).toBeTruthy();
  });

  it('prompts Cashier to open a Cash Shift on login when no active shift exists', async () => {
    let shiftOpen = false;
    mockInvoke.mockImplementation(async (cmd: string, payload?: { input?: { openingCashPaise?: number } }) => {
      if (cmd === 'get_device_config') return DEVICE_CONFIG;
      if (cmd === 'get_current_session') return CASHIER_SESSION;
      if (cmd === 'get_sync_status') return SYNC_STATUS;
      if (cmd === 'get_menu_catalog') {
        return {
          menuVersion: 1,
          branch: {
            id: 'branch-1',
            brandName: "Bangin'",
            branchCode: 'S',
            name: 'Main Store',
            address: '123 Road',
            phone: '',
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
        };
      }
      if (cmd === 'get_active_cash_session') {
        return shiftOpen
          ? {
              id: 'cs-1',
              branchId: 'branch-1',
              deviceId: 'dev-1',
              openedBy: CASHIER_SESSION.userId,
              openedByName: CASHIER_SESSION.fullName,
              openedAt: '2026-12-13T09:00:00Z',
              openingCashPaise: 100000,
              status: 'OPEN',
            }
          : null;
      }
      if (cmd === 'open_cash_session') {
        shiftOpen = true;
        return {
          id: 'cs-1',
          branchId: 'branch-1',
          deviceId: 'dev-1',
          openedBy: CASHIER_SESSION.userId,
          openedByName: CASHIER_SESSION.fullName,
          openedAt: '2026-12-13T09:00:00Z',
          openingCashPaise: payload?.input?.openingCashPaise ?? 100000,
          status: 'OPEN',
        };
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Open Counter Cash Shift/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '₹1,000.00' }));
    fireEvent.click(screen.getByRole('button', { name: /Start Shift & Open Billing/i }));

    await waitFor(() => {
      expect(screen.queryByText(/Open Counter Cash Shift/i)).toBeNull();
      expect(screen.getByText(/Float ₹1,000\.00/i)).toBeTruthy();
    });

    // Bottom status bar displays Cashier name, role, auto-reconnect label, and menu version
    expect(screen.getByText('Kiran Cashier')).toBeTruthy();
    expect(screen.getByText('CASHIER')).toBeTruthy();
    expect(screen.getByText('Offline · Reconnecting...')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy();

    // Cashier sees zero price-edit or system-config buttons on billing workspace
    expect(screen.queryByRole('button', { name: /Edit Price/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Save System Config/i })).toBeNull();
  });

  it('transitions from Offline Initial Setup to LoginView even when cloud device enrollment is pending', async () => {
    window.localStorage.clear();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_device_config') {
        return { ...DEVICE_CONFIG, isEnrolled: false, deviceId: null };
      }
      if (cmd === 'get_current_session') return null;
      if (cmd === 'get_sync_status') return SYNC_STATUS;
      if (cmd === 'bootstrap_offline_demo_setup') {
        return { ...DEVICE_CONFIG, isEnrolled: false, deviceId: null };
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Offline Initial Setup/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Offline Initial Setup/i }));
    fireEvent.change(screen.getByPlaceholderText('Street, City, State'), {
      target: { value: '100 Main Road' },
    });
    fireEvent.change(screen.getByPlaceholderText('Admin password (min 6 chars)'), {
      target: { value: 'adminpass' },
    });
    fireEvent.change(screen.getByPlaceholderText('Cashier password (min 6 chars)'), {
      target: { value: 'cashierpass' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Complete Offline Initial Setup/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Bangin' POS Sign In/i)).toBeTruthy();
    });
  });
});
