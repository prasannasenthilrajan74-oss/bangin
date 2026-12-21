import React, { useState } from 'react';
import { Lock, LogIn, Wallet, LogOut, AlertCircle, Wifi, WifiOff } from 'lucide-react';
import {
  ipc,
  type CashSessionDto,
  type DeviceConfigDto,
  type SessionDto,
  type SyncStatusDto,
} from '../../lib/ipc';
import {
  extractErrorMessage,
  formatPaise,
  tryParseRupeesToPaise,
} from '../../lib/format';
import { StatusPill } from '../../components/ui';

export function LoginView({
  deviceConfig,
  syncStatus,
  onLoggedIn,
  onBackToOnboarding,
}: {
  deviceConfig: DeviceConfigDto;
  syncStatus: SyncStatusDto | null;
  onLoggedIn: (session: SessionDto) => void;
  onBackToOnboarding?: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }
    setSubmitting(true);
    try {
      const session = await ipc.login({
        username: username.trim(),
        password,
      });
      onLoggedIn(session);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#111827] p-6 text-[#F2F5FC]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#344158] bg-[#1A2539] shadow-2xl">
        <div className="border-b border-[#344158] bg-[#0B1220] px-6 py-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E7BB58]/40 bg-[#243E8C] text-lg font-black text-[#E7BB58]">
                B&apos;
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#F2F5FC]">Bangin&apos; POS Sign In</h1>
                <p className="text-xs text-[#8295C1]">
                  {deviceConfig.deviceName ?? 'POS Terminal'} ({deviceConfig.deviceCode ?? 'LOCAL'})
                </p>
              </div>
            </div>
            {syncStatus && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  syncStatus.isOnline
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                    : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
                }`}
              >
                {syncStatus.isOnline ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                {syncStatus.isOnline ? 'Online' : 'Offline Ready'}
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="flex items-center gap-2 rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2 text-xs text-[#B8C4D9]">
            <Lock className="h-4 w-4 shrink-0 text-[#E7BB58]" />
            <span>
              Cashier accounts only. Administrators use the Web Admin Portal for management.
            </span>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2.5 text-sm text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <label className="block text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter cashier username"
              autoFocus
              className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3.5 py-3 text-base font-medium text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </label>

          <label className="block text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3.5 py-3 text-base font-medium text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#243E8C] px-5 py-3.5 text-base font-bold text-[#F2F5FC] shadow-sm transition hover:bg-[#2E4FA8] disabled:opacity-60"
          >
            <LogIn className="h-5 w-5" />
            {submitting ? 'Signing In...' : 'Sign In to Counter'}
          </button>

          {!deviceConfig.isEnrolled && onBackToOnboarding && (
            <button
              type="button"
              onClick={onBackToOnboarding}
              className="w-full text-center text-xs font-semibold text-[#8295C1] underline hover:text-[#E7BB58]"
            >
              Offline Mode · Enroll with Cloud Server
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

const FLOAT_CHIPS_PAISE = [0, 50000, 100000, 200000, 500000];

export function ShiftOpeningModal({
  session,
  onOpened,
  onLogout,
}: {
  session: SessionDto;
  onOpened: (cashSession: CashSessionDto) => void;
  onLogout: () => void;
}) {
  const [floatInput, setFloatInput] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedPaise = tryParseRupeesToPaise(floatInput);

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (parsedPaise === null || parsedPaise < 0) {
      setError('Enter a valid non-negative opening cash float.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await ipc.openCashSession(parsedPaise);
      onOpened(created);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/75 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Open Cash Shift"
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#344158] bg-[#1A2539] text-[#F2F5FC] shadow-2xl"
      >
        <div className="border-b border-[#344158] bg-[#0B1220] px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]">
                <Wallet className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#F2F5FC]">Open Counter Cash Shift</h2>
                <p className="text-xs text-[#8295C1]">
                  Signed in as <span className="font-semibold text-[#B8C4D9]">{session.fullName}</span>
                </p>
              </div>
            </div>
            <StatusPill
              label={session.role}
              tone={session.role === 'ADMIN' ? 'warning' : 'info'}
            />
          </div>
        </div>

        <form onSubmit={handleOpenShift} className="space-y-4 p-6">
          <p className="text-sm text-[#B8C4D9]">
            No active cash drawer session is open. Count the cash drawer float and enter the
            opening balance before starting billing.
          </p>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-sm text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-[#8295C1]">
              Opening Cash Float (₹)
              <input
                type="text"
                inputMode="decimal"
                value={floatInput}
                onChange={(e) => setFloatInput(e.target.value)}
                autoFocus
                className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3.5 py-3 text-xl font-bold tabular-nums text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {FLOAT_CHIPS_PAISE.map((paise) => (
                <button
                  key={paise}
                  type="button"
                  onClick={() => setFloatInput(String(paise / 100))}
                  className="rounded-lg border border-[#344158] bg-[#252F43] px-3 py-1.5 text-xs font-bold tabular-nums text-[#F2F5FC] transition hover:border-[#E7BB58] hover:bg-[#293750]"
                >
                  {formatPaise(paise)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#202B40] px-3.5 py-2.5 text-xs text-[#B8C4D9]">
            <span>Opening Drawer Balance:</span>
            <span className="text-sm font-bold tabular-nums text-[#E7BB58]">
              {parsedPaise !== null ? formatPaise(parsedPaise) : 'Invalid'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-3 text-sm font-semibold text-[#B8C4D9] transition hover:bg-[#293750] hover:text-[#F2F5FC]"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
            <button
              type="submit"
              disabled={submitting || parsedPaise === null}
              className="flex-1 rounded-xl bg-[#E7BB58] px-5 py-3 text-sm font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:opacity-60"
            >
              {submitting ? 'Opening Shift...' : 'Start Shift & Open Billing'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
