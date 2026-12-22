import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BadgeIndianRupee,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  Package,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  UserCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  optionalLoyalty?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/sales', label: 'Sales & Invoices', icon: CreditCard },
      { to: '/orders', label: 'Orders', icon: ShoppingBag },
    ],
  },
  {
    label: 'Catalog & Pricing',
    items: [
      { to: '/products', label: 'Products', icon: Package },
      { to: '/categories', label: 'Categories', icon: FolderTree },
      { to: '/pricing', label: 'Pricing & Sync', icon: BadgeIndianRupee },
    ],
  },
  {
    label: 'Finance & Control',
    items: [
      { to: '/gst', label: 'GST Reports', icon: FileSpreadsheet },
      { to: '/audits', label: 'Financial Audits', icon: ShieldCheck },
      { to: '/employees', label: 'Employees', icon: Users },
      { to: '/inventory', label: 'Inventory & Recipes', icon: ClipboardList },
      { to: '/expenses', label: 'Expenses & P&L', icon: Wallet },
      { to: '/customers', label: 'Customers', icon: UserCheck, optionalLoyalty: true },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/devices', label: 'POS Devices', icon: MonitorSmartphone },
      { to: '/sync', label: 'Synchronization', icon: RefreshCw },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

interface LiveStatus {
  apiOnline: boolean;
  unresolvedFailures: number;
  staleDevices: number;
  pendingUploads: number;
  branchLabel: string;
}

export function AdminLayout() {
  const { user, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>({
    apiOnline: true,
    unresolvedFailures: 0,
    staleDevices: 0,
    pendingUploads: 0,
    branchLabel: "Bangin' · Main Shop",
  });

  const pollStatus = useCallback(async () => {
    try {
      await api.health();
      const [syncRes, branchRes, custStatus] = await Promise.all([
        api.sync.overview().catch(() => null),
        api.settings.getBranch().catch(() => null),
        api.customers.status().catch(() => null),
      ]);

      if (custStatus) {
        setLoyaltyEnabled(Boolean(custStatus.loyaltyModuleEnabled));
      }

      const unresolved =
        syncRes?.unresolvedFailuresCount ??
        (syncRes?.failures.filter((f) => !f.resolvedAt).length ?? 0);
      const now = Date.now();
      const stale =
        syncRes?.devices.filter((d) => {
          if (d.status !== 'ACTIVE') return false;
          if (!d.lastSyncAt) return true;
          return now - new Date(d.lastSyncAt).getTime() > 15 * 60 * 1000;
        }).length ?? 0;
      const pending =
        syncRes?.devices.reduce((s, d) => s + (d.pendingUploadCount || 0), 0) ?? 0;

      setLiveStatus({
        apiOnline: true,
        unresolvedFailures: unresolved,
        staleDevices: stale,
        pendingUploads: pending,
        branchLabel: branchRes ? `${branchRes.brandName} · ${branchRes.name}` : "Bangin' · Main Shop",
      });
    } catch {
      setLiveStatus((prev) => ({ ...prev, apiOnline: false }));
    }
  }, []);

  useEffect(() => {
    void pollStatus();
    const timer = window.setInterval(() => void pollStatus(), 30000);
    return () => window.clearInterval(timer);
  }, [pollStatus]);

  const navContent = (
    <div className="flex h-full flex-col bg-[#0B1220]">
      <div className="flex h-14 items-center justify-between border-b border-[#344158] px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#cc3811] text-base font-black italic text-[#fff3d6] shadow-xs">
            B&apos;
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-[#F2F5FC]">Bangin&apos; Admin</div>
            <div className="text-[11px] font-medium text-[#8295C1]">Store Management</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="rounded-md p-1 text-[#8295C1] hover:bg-[#202B40] hover:text-[#F2F5FC] lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4" aria-label="Admin Navigation">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (item) => !item.optionalLoyalty || loyaltyEnabled,
          );
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label}>
              <div className="mb-1.5 px-2.5 text-xs font-semibold uppercase tracking-wider text-[#a7b6cf]">
                {group.label}
              </div>
              <ul className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const showSyncAlert =
                    item.to === '/sync' &&
                    (liveStatus.unresolvedFailures > 0 || liveStatus.pendingUploads > 0);
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        onClick={() => setSidebarOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-sm font-medium transition-colors ${
                            isActive
                              ? 'border-[#ff9966]/25 bg-[#fa5027]/15 text-[#ffbc91]'
                              : 'border-transparent text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <span className="flex min-w-0 items-center gap-2.5">
                              <Icon
                                className={`h-4 w-4 shrink-0 ${
                                  isActive ? 'text-[#ff9966]' : 'text-[#8295C1]'
                                }`}
                              />
                              <span className="truncate">{item.label}</span>
                            </span>
                            {showSyncAlert && (
                              <span
                                className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                  liveStatus.unresolvedFailures > 0
                                    ? 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                                    : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
                                }`}
                              >
                                {liveStatus.unresolvedFailures > 0
                                  ? liveStatus.unresolvedFailures
                                  : liveStatus.pendingUploads}
                              </span>
                            )}
                          </>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-[#344158] bg-[#0B1220] p-3">
        <div className="mb-2 flex items-center gap-2 px-1">
          {liveStatus.apiOnline ? (
            <>
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-xs font-medium text-[#B8C4D9]">Server Online</span>
            </>
          ) : (
            <>
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
              <span className="text-xs font-medium text-rose-300">Server Unreachable</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:border-[#46536A] hover:bg-[#293750]"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#111827] text-[#F2F5FC]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-[#344158] bg-[#0B1220] lg:block">
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {/* Mobile Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0B1220]/75 backdrop-blur-[1px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 border-r border-[#344158] bg-[#0B1220]">
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#344158] bg-[#0B1220]/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-[#344158] bg-[#252F43] p-1.5 text-[#B8C4D9] hover:border-[#46536A] hover:text-[#F2F5FC] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-[#F2F5FC]">{liveStatus.branchLabel}</span>
            {liveStatus.unresolvedFailures > 0 && (
              <Link
                to="/sync"
                className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25"
              >
                <AlertTriangle className="h-3 w-3" />
                {liveStatus.unresolvedFailures} sync failure(s)
              </Link>
            )}
            {liveStatus.unresolvedFailures === 0 && liveStatus.staleDevices > 0 && (
              <Link
                to="/devices"
                className="inline-flex items-center gap-1 rounded-full border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#E7BB58] hover:bg-[#E7BB58]/25"
              >
                <RefreshCw className="h-3 w-3" />
                {liveStatus.staleDevices} POS offline
              </Link>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold text-[#F2F5FC]">
                {user?.fullName ?? 'Administrator'}
              </div>
              <div className="text-[11px] text-[#8295C1]">
                @{user?.username} · {user?.role}
              </div>
            </div>
            <span className="inline-flex items-center rounded-md border border-[#E7BB58]/40 bg-[#E7BB58]/15 px-2 py-0.5 text-[11px] font-semibold text-[#E7BB58]">
              ADMIN
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
