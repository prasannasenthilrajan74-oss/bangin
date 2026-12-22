import React, { useCallback, useEffect, useState } from 'react';
import {
  ShoppingBag,
  ClipboardList,
  FileText,
  CreditCard,
  Wallet,
  Settings,
  LogOut,
  AlertTriangle,
  RefreshCw,
  ArrowUpCircle,
  X,
} from 'lucide-react';
import { OrderType } from '@bangin/shared-contracts';
import { StatusBar } from './components/StatusBar';
import { ShiftOpeningModal, LoginView } from './features/auth/LoginAndShiftView';
import { BillingView } from './features/billing/BillingView';
import { DailyClosingView } from './features/cash-closing/DailyClosingView';
import { InvoicesView } from './features/invoices/InvoicesView';
import { OnboardingView } from './features/onboarding/OnboardingView';
import { OrdersView } from './features/orders/OrdersView';
import { PaymentsView } from './features/payments/PaymentsView';
import { SettingsView } from './features/settings/SettingsView';
import { buildLineKey, type ActiveCartLine } from './lib/cartMath';
import { extractErrorMessage, formatPaise } from './lib/format';
import {
  ipc,
  type AppUpdateInfoDto,
  type CashSessionDto,
  type DeviceConfigDto,
  type MenuCatalogDto,
  type OrderDto,
  type SessionDto,
  type SyncStatusDto,
} from './lib/ipc';

export type NavTab =
  | 'BILLING'
  | 'ORDERS'
  | 'INVOICES'
  | 'PAYMENTS'
  | 'CLOSING'
  | 'SETTINGS';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'BILLING', label: 'Billing', icon: ShoppingBag },
  { id: 'ORDERS', label: 'Orders', icon: ClipboardList },
  { id: 'INVOICES', label: 'Invoices', icon: FileText },
  { id: 'PAYMENTS', label: 'Payments', icon: CreditCard },
  { id: 'CLOSING', label: 'Daily Closing', icon: Wallet },
  { id: 'SETTINGS', label: 'Settings', icon: Settings },
];

export function App() {
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [deviceConfig, setDeviceConfig] = useState<DeviceConfigDto | null>(null);
  const [offlineBootstrapped, setOfflineBootstrapped] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('bangin_offline_bootstrapped') === '1';
    } catch {
      return false;
    }
  });
  const [session, setSession] = useState<SessionDto | null>(null);
  const [activeCashSession, setActiveCashSession] =
    useState<CashSessionDto | null>(null);
  const [cashSessionChecked, setCashSessionChecked] = useState(false);
  const [catalog, setCatalog] = useState<MenuCatalogDto | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDto | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfoDto | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('BILLING');

  // Shared active billing cart state (survives tab switching & supports resuming orders)
  const [cartLines, setCartLines] = useState<ActiveCartLine[]>([]);
  const [orderType, setOrderType] = useState<OrderType>(OrderType.DINE_IN);
  const [activeOrder, setActiveOrder] = useState<OrderDto | null>(null);
  const [orderNotes, setOrderNotes] = useState('');

  const refreshCatalogAndSync = useCallback(async () => {
    const [menu, sync] = await Promise.all([
      ipc.getMenuCatalog().catch(() => null),
      ipc.getSyncStatus().catch(() => null),
    ]);
    if (menu) setCatalog(menu);
    if (sync) setSyncStatus(sync);
  }, []);

  const loadPostLoginState = useCallback(async () => {
    setCashSessionChecked(false);
    const [menu, cs, sync] = await Promise.all([
      ipc.getMenuCatalog().catch(() => null),
      ipc.getActiveCashSession().catch(() => null),
      ipc.getSyncStatus().catch(() => null),
    ]);
    setCatalog(menu);
    setActiveCashSession(cs);
    setSyncStatus(sync);
    setCashSessionChecked(true);
  }, []);

  const bootstrapApp = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const [cfg, currentSess, sync] = await Promise.all([
        ipc.getDeviceConfig(),
        ipc.getCurrentSession().catch(() => null),
        ipc.getSyncStatus().catch(() => null),
      ]);
      setDeviceConfig(cfg);
      setSession(currentSess);
      setSyncStatus(sync);
      const canEnter =
        cfg.isEnrolled ||
        window.localStorage.getItem('bangin_offline_bootstrapped') === '1';
      if (canEnter && currentSess) {
        await loadPostLoginState();
      }
    } catch (err) {
      setBootError(extractErrorMessage(err));
    } finally {
      setBooting(false);
    }
  }, [loadPostLoginState]);

  useEffect(() => {
    void bootstrapApp();
  }, [bootstrapApp]);

  // Automatic silent update check on startup and whenever browser comes back online
  useEffect(() => {
    const checkUpdates = () => {
      void ipc
        .checkForAppUpdate()
        .then((info) => {
          if (info) setAppUpdate(info);
        })
        .catch(() => undefined);
    };
    checkUpdates();
    window.addEventListener('online', checkUpdates);
    return () => window.removeEventListener('online', checkUpdates);
  }, []);

  const handleInstallUpdate = async () => {
    setUpdatingApp(true);
    setUpdateError(null);
    try {
      await ipc.downloadAndInstallAppUpdate(true);
    } catch (err) {
      setUpdateError(extractErrorMessage(err));
    } finally {
      setUpdatingApp(false);
    }
  };

  // Automatic silent sync on window online / focus when enrolled & authenticated
  useEffect(() => {
    if (!session || !deviceConfig?.isEnrolled) return;
    const handleAutoSync = () => {
      void ipc
        .triggerSyncNow()
        .then((nextSync) => {
          if (nextSync) setSyncStatus(nextSync);
        })
        .catch(() => undefined)
        .finally(() => {
          void refreshCatalogAndSync();
        });
    };
    window.addEventListener('online', handleAutoSync);
    window.addEventListener('focus', handleAutoSync);
    return () => {
      window.removeEventListener('online', handleAutoSync);
      window.removeEventListener('focus', handleAutoSync);
    };
  }, [deviceConfig?.isEnrolled, refreshCatalogAndSync, session]);

  // Fast local SQLite sync status poll (every 3s) when authenticated
  useEffect(() => {
    if (!session || (!deviceConfig?.isEnrolled && !offlineBootstrapped)) return;
    const timer = window.setInterval(() => {
      void ipc
        .getSyncStatus()
        .then((nextSync) => {
          if (!nextSync) return;
          setSyncStatus((prev) => {
            if (prev && nextSync.localMenuVersion !== prev.localMenuVersion) {
              void ipc.getMenuCatalog().then(setCatalog).catch(() => undefined);
            }
            if (prev && !prev.isOnline && nextSync.isOnline) {
              void ipc.checkForAppUpdate().then((u) => {
                if (u) setAppUpdate(u);
              }).catch(() => undefined);
            }
            return nextSync;
          });
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [deviceConfig?.isEnrolled, offlineBootstrapped, session]);

  const handleTriggerSync = async () => {
    setSyncing(true);
    try {
      const next = await ipc.triggerSyncNow();
      if (next) setSyncStatus(next);
      const menu = await ipc.getMenuCatalog().catch(() => null);
      if (menu) setCatalog(menu);
    } catch {
      // Surface via syncStatus
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = async () => {
    try {
      await ipc.logout();
    } finally {
      setSession(null);
      setActiveCashSession(null);
      setCashSessionChecked(false);
      setCartLines([]);
      setActiveOrder(null);
      setOrderNotes('');
      setActiveTab('BILLING');
    }
  };

  const handleResumeOrderInBilling = (order: OrderDto) => {
    const addonCatalogMap = new Map(
      (catalog?.addons ?? []).map((a) => [a.id, a]),
    );

    const restoredLines: ActiveCartLine[] = order.items.map((item) => {
      let parsedAddons: Array<{ id: string; name: string; pricePaise: number }> = [];
      try {
        const raw = JSON.parse(item.addonsJson || '[]');
        if (Array.isArray(raw)) {
          parsedAddons = raw.map(
            (a: {
              id?: string;
              addonId?: string;
              name?: string;
              pricePaise?: number;
            }) => {
              const aid = a.id ?? a.addonId ?? '';
              const fromCat = addonCatalogMap.get(aid);
              return {
                id: aid,
                name: a.name ?? fromCat?.name ?? 'Addon',
                pricePaise: a.pricePaise ?? fromCat?.pricePaise ?? 0,
              };
            },
          );
        }
      } catch {
        parsedAddons = [];
      }

      return {
        lineKey: buildLineKey(
          item.productId,
          item.variantId,
          parsedAddons.map((a) => a.id),
          item.notes,
        ),
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName,
        variantName: item.variantName,
        unitPricePaise: item.unitPricePaise,
        addons: parsedAddons,
        quantity: item.quantity,
        itemDiscountPaise: 0,
        notes: item.notes,
      };
    });

    setCartLines(restoredLines);
    setOrderType(order.orderType);
    setOrderNotes(order.notes ?? '');
    setActiveOrder(order);
    setActiveTab('BILLING');
  };

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#111827] text-sm font-semibold text-[#B8C4D9]">
        Initializing Bangin&apos; POS...
      </div>
    );
  }

  if (bootError || !deviceConfig) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#111827] p-6">
        <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[#1A2539] p-6 text-center shadow-2xl">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-rose-300" />
          <h1 className="text-base font-bold text-[#F2F5FC]">
            Unable to Connect to POS Core
          </h1>
          <p className="mt-1 text-xs text-[#B8C4D9]">
            {bootError ?? 'Tauri backend did not return device configuration.'}
          </p>
          <button
            type="button"
            onClick={() => void bootstrapApp()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#243E8C] px-4 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Startup
          </button>
        </div>
      </div>
    );
  }

  if (!deviceConfig.isEnrolled && !offlineBootstrapped) {
    return (
      <OnboardingView
        initialConfig={deviceConfig}
        onEnrolled={(cfg) => {
          setDeviceConfig(cfg);
          void ipc.getSyncStatus().then(setSyncStatus).catch(() => undefined);
        }}
        onOfflineBootstrapped={(cfg) => {
          try {
            window.localStorage.setItem('bangin_offline_bootstrapped', '1');
          } catch {
            // ignore storage errors
          }
          setOfflineBootstrapped(true);
          setDeviceConfig(cfg);
          void ipc.getSyncStatus().then(setSyncStatus).catch(() => undefined);
        }}
      />
    );
  }

  if (!session) {
    return (
      <LoginView
        deviceConfig={deviceConfig}
        syncStatus={syncStatus}
        onLoggedIn={(sess) => {
          setSession(sess);
          void loadPostLoginState();
        }}
        onBackToOnboarding={() => {
          try {
            window.localStorage.removeItem('bangin_offline_bootstrapped');
          } catch {
            // ignore
          }
          setOfflineBootstrapped(false);
        }}
      />
    );
  }

  return (
    <div className="pos-shell flex h-screen flex-col overflow-hidden bg-[#171613] text-[#FFF3DD]">
      {/* Top Navigation Bar */}
      <header className="pos-topbar flex h-[60px] shrink-0 items-center justify-between border-b border-[#464239] bg-[#211F1A] px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E4481B] text-base font-black italic text-[#FFF3DD]">
            B&apos;
          </div>
          <div className="hidden sm:block">
            <div className="text-sm font-black leading-none text-[#F2F5FC]">
              {catalog?.branch?.brandName ?? "Bangin'"}
            </div>
            <div className="mt-0.5 text-[11px] font-medium text-[#8295C1]">
              {catalog?.branch?.name ?? deviceConfig.deviceName ?? 'POS Counter'}
            </div>
          </div>
        </div>

        <nav
          className="flex items-center gap-1 overflow-x-auto"
          aria-label="Main POS Navigation"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`pos-nav-button flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-[#E4481B] text-white shadow-sm'
                    : 'text-[#C9C2B6] hover:bg-[#343028] hover:text-[#FFF3DD]'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-[#ff9966]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5">
          {activeCashSession && (
            <span className="hidden rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 md:inline-block tabular-nums">
              Float {formatPaise(activeCashSession.openingCashPaise)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs font-bold text-[#B8C4D9] transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
          >
            <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Automatic PC Update Banner */}
      {appUpdate?.updateAvailable && (appUpdate.isMandatory || !updateBannerDismissed) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E7BB58]/40 bg-[#202B40] px-4 py-2 text-xs text-[#F2F5FC]">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="h-4 w-4 shrink-0 text-[#E7BB58]" />
            <span>
              <strong>Update Available: v{appUpdate.latestVersion}</strong>
              <span className="ml-1.5 text-[#B8C4D9]">
                (Current: v{appUpdate.currentVersion})
              </span>
              {appUpdate.releaseNotes && (
                <span className="ml-2 hidden text-[#8295C1] md:inline">
                  — {appUpdate.releaseNotes}
                </span>
              )}
            </span>
            {appUpdate.isMandatory && (
              <span className="rounded-full border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-300">
                Required
              </span>
            )}
            {updateError && (
              <span className="ml-2 text-rose-300">{updateError}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={updatingApp}
              onClick={() => void handleInstallUpdate()}
              className="rounded-lg bg-[#E7BB58] px-3 py-1 text-[11px] font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-60"
            >
              {updatingApp ? 'Downloading...' : 'Download & Update Now'}
            </button>
            {!appUpdate.isMandatory && (
              <button
                type="button"
                aria-label="Dismiss update banner"
                onClick={() => setUpdateBannerDismissed(true)}
                className="rounded-lg p-1 text-[#8295C1] hover:bg-[#293750] hover:text-[#F2F5FC]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="min-h-0 flex-1 overflow-hidden bg-[#111827]">
        {activeTab === 'BILLING' && (
          <BillingView
            session={session}
            deviceConfig={deviceConfig}
            catalog={catalog}
            cartLines={cartLines}
            setCartLines={setCartLines}
            orderType={orderType}
            setOrderType={setOrderType}
            activeOrder={activeOrder}
            setActiveOrder={setActiveOrder}
            orderNotes={orderNotes}
            setOrderNotes={setOrderNotes}
            onOrderOrInvoiceCommitted={() => {
              void refreshCatalogAndSync();
            }}
          />
        )}

        {activeTab === 'ORDERS' && (
          <OrdersView
            onResumeOrderInBilling={handleResumeOrderInBilling}
            onRefreshTrigger={() => void refreshCatalogAndSync()}
          />
        )}

        {activeTab === 'INVOICES' && (
          <InvoicesView
            deviceConfig={deviceConfig}
            onMutated={() => void refreshCatalogAndSync()}
          />
        )}

        {activeTab === 'PAYMENTS' && <PaymentsView />}

        {activeTab === 'CLOSING' && (
          <DailyClosingView
            activeCashSession={activeCashSession}
            onShiftClosed={() => {
              setActiveCashSession(null);
              void refreshCatalogAndSync();
            }}
            onShiftOpened={(cs) => {
              setActiveCashSession(cs);
              void refreshCatalogAndSync();
            }}
          />
        )}

        {activeTab === 'SETTINGS' && (
          <SettingsView
            session={session}
            deviceConfig={deviceConfig}
            syncStatus={syncStatus}
            syncing={syncing}
            onDeviceConfigUpdated={setDeviceConfig}
            onTriggerSync={() => void handleTriggerSync()}
            onCatalogUpdated={() => void refreshCatalogAndSync()}
          />
        )}
      </main>

      {/* Bottom POS Status Bar */}
      <StatusBar
        session={session}
        activeOrderNumber={activeOrder?.orderNumber ?? null}
        syncStatus={syncStatus}
        syncing={syncing}
        localMenuVersion={catalog?.menuVersion ?? 0}
        onTriggerSync={() => void handleTriggerSync()}
      />

      {/* Shift Opening Prompt if no active cash session exists */}
      {cashSessionChecked && !activeCashSession && activeTab !== 'CLOSING' && (
        <ShiftOpeningModal
          session={session}
          onOpened={(cs) => {
            setActiveCashSession(cs);
            void refreshCatalogAndSync();
          }}
          onLogout={() => void handleLogout()}
        />
      )}
    </div>
  );
}
export default App;
