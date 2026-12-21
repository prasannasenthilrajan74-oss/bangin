import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
  Store,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError } from '../../lib/api';

type Mode = 'LOGIN' | 'OTP_REQUEST' | 'OTP_CONFIRM';

export function LoginPage() {
  const { isAuthenticated, isAdmin, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as { from?: string } | null)?.from || '/';

  const [mode, setMode] = useState<Mode>('LOGIN');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Admin OTP password reset state
  const [resetUsername, setResetUsername] = useState('admin');
  const [resetEmail, setResetEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  if (isAuthenticated && isAdmin) {
    return <Navigate to={redirectTo} replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!username.trim() || !password) {
      setError('Enter both administrator username and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to authenticate. Check your network connection and API URL.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!resetEmail.trim()) {
      setError('Enter the registered administrator recovery Gmail address.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.auth.requestPasswordResetOtp({
        username: resetUsername.trim() || 'admin',
        email: resetEmail.trim(),
      });
      setNotice(res.message);
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setMode('OTP_CONFIRM');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send verification OTP.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setError('Enter the 6-digit numeric OTP from your email.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setError('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.auth.confirmPasswordResetOtp({
        username: resetUsername.trim() || 'admin',
        email: resetEmail.trim(),
        otp: otpCode.trim(),
        newPassword,
      });
      setUsername(resetUsername.trim() || 'admin');
      setPassword('');
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(res.message);
      setMode('LOGIN');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#111827] px-4 py-12 text-[#F2F5FC] sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#E7BB58] text-lg font-bold text-[#0B1220] shadow-md">
            B&apos;
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F2F5FC]">
            Bangin&apos; Central Admin Portal
          </h1>
          <p className="mt-1 text-sm text-[#8295C1]">
            {mode === 'LOGIN' ? (
              <>
                Sign in with an <span className="font-semibold text-[#E7BB58]">ADMIN</span> account to manage catalog, GST, pricing, and POS terminals.
              </>
            ) : (
              'Reset your Administrator password via a 6-digit email OTP.'
            )}
          </p>
        </div>

        <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-6 shadow-xl sm:p-8">
          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3.5 py-3 text-sm text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-3 text-sm text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <span>{notice}</span>
            </div>
          )}

          {mode === 'LOGIN' && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="username"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  Username
                </label>
                <div className="relative">
                  <Store className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:ring-2 focus:ring-[#E7BB58]/25 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:ring-2 focus:ring-[#E7BB58]/25 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="mt-2 flex w-full items-center justify-center rounded-lg bg-[#E7BB58] px-4 py-2.5 text-sm font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? 'Signing in...' : 'Sign In to Admin Portal'}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setResetUsername(username.trim() || 'admin');
                    setMode('OTP_REQUEST');
                  }}
                  className="text-xs font-semibold text-[#E7BB58] transition-colors hover:text-[#ECC66E] hover:underline"
                >
                  Forgot Admin Password? Reset via Email OTP
                </button>
              </div>
            </form>
          )}

          {mode === 'OTP_REQUEST' && (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="reset-username"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  Admin Username
                </label>
                <div className="relative">
                  <Store className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="reset-username"
                    type="text"
                    value={resetUsername}
                    onChange={(e) => setResetUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reset-email"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  Registered Recovery Gmail
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="owner@gmail.com"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center rounded-lg bg-[#E7BB58] px-4 py-2.5 text-sm font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E] disabled:opacity-60"
              >
                {submitting ? 'Sending OTP...' : 'Send 6-Digit OTP'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setMode('LOGIN');
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 text-xs font-semibold text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Sign In
              </button>
            </form>
          )}

          {mode === 'OTP_CONFIRM' && (
            <form onSubmit={handleConfirmOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="otp-code"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  6-Digit OTP Code
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="otp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 font-mono text-base font-bold tracking-[0.35em] text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="new-password"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  New Password (8+ chars, upper/lower/number)
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="new-password"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New strong password"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="confirm-password"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#B8C4D9]"
                >
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
                  <input
                    id="confirm-password"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-sm text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center rounded-lg bg-[#E7BB58] px-4 py-2.5 text-sm font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E] disabled:opacity-60"
              >
                {submitting ? 'Verifying...' : 'Verify OTP & Update Password'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('OTP_REQUEST');
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 text-xs font-semibold text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Resend / Change Email
              </button>
            </form>
          )}

          <div className="mt-6 flex items-start gap-2 rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2.5 text-xs text-[#B8C4D9]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#E7BB58]" />
            <span>
              Cashier accounts are restricted to shop POS billing terminals and cannot access the web administration portal.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
