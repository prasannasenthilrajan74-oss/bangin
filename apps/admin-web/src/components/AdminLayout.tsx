import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  CornerDownLeft, Moon, PanelLeft, Search, Store, Sun,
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
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

import { DialogSurface } from './Modal';

interface NavItem {
  keywords?: string;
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
      { to: '/sales', label: 'Sales & Invoices', icon: CreditCard, keywords: 'refund closing payments' },
      { to: '/orders', label: 'Orders', icon: ShoppingBag },
    ],
  },
  {
    label: 'Catalog & Pricing',
    items: [
      { to: '/products', label: 'Products', icon: Package, keywords: 'menu add-ons combos' },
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
      { to: '/settings', label: 'Settings', icon: Settings, keywords: 'shop profile receipt branch' },
    ],
  },
];

interface LiveStatus {
  apiOnline: boolean | null;
  syncAvailable: boolean;
  unresolvedFailures: number;
  staleDevices: number;
  pendingUploads: number;
  branchLabel: string;
}

/** Read optional display preferences without making storage a sign-in requirement. */
function readPreference(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

/** Keep display preferences usable for this session when persistence is unavailable. */
function usePreference(key: string): [boolean, () => void] {
  const [value, setValue] = useState(() => readPreference(key));
  /** Persist only explicit changes so a failed read cannot overwrite a preference. */
  function toggle(): void {
    setValue(!value);
    try {
      localStorage.setItem(key, String(!value));
    } catch {
      console.warn('Display preference is only available for this session.');
    }
  }
  return [value, toggle];
}

/** Keep status requests sequential and pause them when the tab is in the background. */
function useStoreStatus() {
  const [loyalty, setLoyalty] = useState(false);
  const [status, setStatus] = useState<LiveStatus>({
    apiOnline: null, syncAvailable: false, unresolvedFailures: 0,
    staleDevices: 0, pendingUploads: 0, branchLabel: 'Store',
  });
  useEffect(() => {
    let active = true;
    let pending = false;
    /** A health check alone cannot establish the freshness of the terminal queue. */
    async function poll(): Promise<void> {
      if (pending || document.hidden) return;
      pending = true;
      try {
        await api.health();
        if (!active) return;
        const [sync, branch, customer] = await Promise.allSettled([
          api.sync.overview(), api.settings.getBranch(), api.customers.status(),
        ]);
        if (!active) return;
        if (customer.status === 'fulfilled') setLoyalty(customer.value.loyaltyModuleEnabled);
        const data = sync.status === 'fulfilled' ? sync.value : null;
        const devices = data?.devices.filter(d => d.status === 'ACTIVE') ?? [];
        const cutoff = Date.now() - 15 * 60_000;
        setStatus(prev => ({
          apiOnline: true,
          syncAvailable: !!data,
          branchLabel: branch.status === 'fulfilled' ? branch.value.name : prev.branchLabel,
          unresolvedFailures: data?.unresolvedFailuresCount ?? data?.failures.filter(f => !f.resolvedAt).length ?? 0,
          staleDevices: devices.filter(d => !d.lastSyncAt || Date.parse(d.lastSyncAt) < cutoff).length,
          pendingUploads: devices.reduce((sum, d) => sum + d.pendingUploadCount, 0),
        }));
      } catch {
        if (active) setStatus(prev => ({ ...prev, apiOnline: false }));
      } finally {
        pending = false;
      }
    }
    void poll();
    const timer = window.setInterval(poll, 30_000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, []);
  return { status, loyalty };
}

/** Show real connectivity separately from unresolved upload problems. */
function Connection({ status }: { status: LiveStatus }) {
  const { apiOnline, syncAvailable, unresolvedFailures, staleDevices, pendingUploads } = status;
  if (apiOnline === null) return <span className="connection text-muted">Connecting…</span>;
  const issue = !apiOnline ? 'Server offline'
    : !syncAvailable ? 'Sync unavailable'
    : unresolvedFailures ? `${unresolvedFailures} sync errors`
    : staleDevices ? `${staleDevices} POS offline`
    : pendingUploads ? `${pendingUploads} pending` : '';
  return (
    <Link to={staleDevices && !unresolvedFailures ? '/devices' : '/sync'}
      className={`connection ${issue ? 'text-link' : 'text-good'}`} title={issue || 'View sync status'}>
      {issue ? <AlertTriangle size={15} /> : <span className="connection-dot" />}
      <span>{issue || 'Online'}</span>
    </Link>
  );
}

/** Search only the sections visible to this account, with full keyboard navigation. */
function SectionSearch({ items, close }: { items: NavItem[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const matches = items.filter(item =>
    (item.label + ' ' + item.to + ' ' + (item.keywords ?? '')).toLowerCase().includes(query.trim().toLowerCase()),
  );
  /** Update the focused option and keep it visible in a long result list. */
  function move(delta: number): void {
    if (!matches.length) return;
    const index = (active + delta + matches.length) % matches.length;
    setActive(index);
    document.getElementById('page-' + index)?.scrollIntoView?.({ block: 'nearest' });
  }
  /** Close the dialog before routing so focus can return to the page. */
  function choose(item: NavItem): void {
    close();
    navigate(item.to);
  }
  return (
    <DialogSurface open onClose={close} title="Find a page" className="center-dialog page-search max-w-lg">
      <div className="flex items-center gap-3 border-b border-line p-4">
        <Search size={20} className="text-muted" />
        <input data-initial-focus role="combobox" aria-label="Find a page" aria-controls="page-options"
          aria-expanded="true" aria-autocomplete="list" aria-activedescendant={matches.length ? 'page-' + active : undefined}
          className="min-w-0 flex-1" placeholder="Search pages…" value={query}
          onChange={event => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              move(event.key === 'ArrowDown' ? 1 : -1);
            }
            if (event.key === 'Enter' && matches[active]) choose(matches[active]);
          }}
        />
        <button className="icon-button" aria-label="Close search" onClick={close}><X size={18} /></button>
      </div>
      <div role="listbox" id="page-options" aria-label="Pages" className="max-h-[48dvh] overflow-y-auto p-2">
        {matches.map(({ label, icon: Icon, to }, index) => (
          <button type="button" key={to} role="option" aria-selected={index === active} tabIndex={-1}
            id={'page-' + index} className="nav-link w-full" onClick={() => choose(matches[index])}>
            <Icon className="size-4" /> {label}
            {active === index && <CornerDownLeft className="ml-auto size-4" />}
          </button>
        ))}
      </div>
      {!matches.length && <p role="status" className="px-4 pb-6 text-sm text-muted">No matching pages. Try “sales” or “menu”.</p>}
    </DialogSurface>
  );
}

/** Give every protected route a consistent shell, including a compact desktop rail. */
export function AdminLayout() {
  const { user, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [search, setSearch] = useState(false);
  const [dark, toggleDark] = usePreference('bangin.web.dark');
  const [compact, toggleCompact] = usePreference('bangin.web.compact');
  const { status, loyalty } = useStoreStatus();
  const groups = NAV_GROUPS.map(group => ({
    ...group, items: group.items.filter(item => !item.optionalLoyalty || loyalty),
  }));
  const pages = groups.flatMap(group => group.items);
  const name = user?.fullName?.trim() || user?.username || 'Administrator';
  const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const alerts = status.unresolvedFailures || status.pendingUploads;
  const { pathname } = useLocation();
  const section = pages.find(item => item.to === pathname)?.label;
  useEffect(() => {
    document.title = `${section ?? 'Store'} · Bangin’ Admin`;
    document.documentElement.scrollTop = 0;
    return () => { document.title = 'Bangin’ Admin Portal'; };
  }, [section]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    return () => { delete document.documentElement.dataset.theme; };
  }, [dark]);
  useEffect(() => {
    /** Avoid opening page search over a form that still has unsaved edits. */
    function shortcut(event: KeyboardEvent): void {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!document.querySelector('dialog[open]')) setSearch(true);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const sidebar = (
    <div className="side-content">
      <div className="brand-row">
        <span className="brand-icon" aria-hidden="true" />
        <span className="brand-text">Bangin’</span>
        <button className="icon-button ml-auto lg:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close navigation menu"><X size={18} /></button>
      </div>
      <nav aria-label="Admin Navigation">
        {groups.map(group => (
          <div key={group.label} className="nav-group">
            <div className="nav-title">{group.label}</div>
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} onClick={() => setSidebarOpen(false)} className="nav-link" title={label} aria-label={label}>
                <Icon className="size-[18px] shrink-0" />
                <span className="nav-caption">{label}</span>
                {to === '/sync' && alerts > 0 && <span className="nav-count">{alerts}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="account-row">
        <div className="avatar" aria-hidden="true">{initials}</div>
        <div className="identity"><strong>{name}</strong><span>{user?.username ? '@' + user.username : 'Store admin'}</span></div>
        <button className="icon-button" title="Sign out" aria-label="Sign out" onClick={() => void logout()}><LogOut size={17} /></button>
      </div>
    </div>
  );

  return (
    <div className="workspace" data-compact={compact}>
      <a href="#workspace-main" className="skip-nav">Skip to content</a>
      <aside className="rail">{sidebar}</aside>
      <DialogSurface open={sidebarOpen} onClose={() => setSidebarOpen(false)} title="Site navigation" className="nav-dialog">
        {sidebar}
      </DialogSurface>
      {search && <SectionSearch items={pages} close={() => setSearch(false)} />}
      <div className="min-w-0">
        <header className="store-bar">
          <button type="button" className="icon-button lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open navigation menu">
            <Menu size={19} />
          </button>
          <button type="button" className="icon-button hidden lg:inline-flex" aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleCompact}>
            <PanelLeft size={18} />
          </button>
          <span className="bar-separator" />
          <Link className="branch-link" to="/settings" title="Store settings">
            <Store size={18} /><span>{status.branchLabel}</span>
          </Link>
          <div className="flex-1" />
          <button type="button" className="search-trigger" aria-label="Find a page" aria-keyshortcuts="Control+k Meta+k" onClick={() => setSearch(true)}>
            <Search size={17} /><span>Find a page</span><kbd>Ctrl K</kbd>
          </button>
          <Connection status={status} />
          <button className="icon-button" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={toggleDark}>
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </header>
        <main id="workspace-main" tabIndex={-1}><Outlet /></main>
      </div>
    </div>
  );
}
