import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Eye, EyeOff, ArrowRight, Monitor, UserRound,
  Store,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError, getApiBaseUrl } from '../../lib/api';

type Mode = 'LOGIN' | 'OTP_REQUEST' | 'OTP_CONFIRM';

/** Show API outages separately from password errors and recover automatically. */
function ConnectionStatus() {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    /** Keep the indicator current even when the API starts after the browser. */
    async function check(): Promise<void> {
      try {
        const response = await fetch(`${getApiBaseUrl()}/health`, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        const healthy = response.ok && (await response.json()).status === 'ok';
        if (!controller.signal.aborted) setOnline(healthy);
      } catch {
        if (!controller.signal.aborted) setOnline(false);
      }
    }
    const initial = window.setTimeout(check, 350);
    const timer = window.setInterval(check, 30000);
    return () => {
      controller.abort();
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, []);
  return <span className="portal-health" data-online={String(online)} aria-live="polite">
    {online === null ? 'Connecting…' : online ? 'Server online' : 'Server unavailable'}
  </span>;
}

/** Keep sign-in and recovery in one place so users retain their username. */
export function LoginPage() {
  const [visible, setVisible] = useState<boolean>(false);
  const { isAuthenticated, isAdmin, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from: unknown = location.state?.from;
  const redirectTo = typeof from === 'string' && /^\/(?![\/\\])/.test(from) ? from : '/';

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

  /** Validate this step before sending credentials and surface any server errors. */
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
      if (err instanceof TypeError) {
        setError('Could not reach the server. Check your connection and try again.');
      } else if (err instanceof ApiError) {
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

  /** Validate this step before sending credentials and surface any server errors. */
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

  /** Validate this step before sending credentials and surface any server errors. */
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
    <main className="access admin-access">
      <ConnectionStatus />
      <div className="access-art" aria-hidden="true">
        <span className="access-brand">Bangin’</span>
      </div>
      <section className="access-panel">
        <div className="access-tag">
          <Store size={18} />
          <span>Admin portal</span>
        </div>
        <h1>{mode === 'LOGIN' ? 'Welcome back' : 'Reset password'}</h1>
        <p>
          {mode === 'LOGIN' ? 'Sign in to manage orders, sales and your menu.' : mode === 'OTP_REQUEST'
            ? 'Enter your recovery email to receive a six-digit code.'
            : 'Enter the code from your email and choose a new password.'}
        </p>
        {error && (
          <div role="alert">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div role="status">
            <CheckCircle2 size={18} />
            <span>{notice}</span>
          </div>
        )}

        {mode === 'LOGIN' && (
          <form onSubmit={handleSubmit}>
            <div>
              <label htmlFor="username">Username</label>
              <div className="relative">
                <UserRound />
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password">Password</label>
              <div className="relative">
                <Lock />
                <input
                  id="password"
                  name="password"
                  type={visible ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  className="reveal"
                  aria-label={visible ? 'Hide characters' : 'Show characters'}
                  aria-controls="password"
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign in'}
              <ArrowRight size={19} />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setPassword('');
                setError(null);
                setNotice(null);
                setResetUsername(username.trim() || 'admin');
                setVisible(false);
                setMode('OTP_REQUEST');
              }}
              className="secondary"
            >
              Forgot admin password?
            </button>
          </form>
        )}

        {mode === 'OTP_REQUEST' && (
          <form onSubmit={handleRequestOtp}>
            <div>
              <label htmlFor="reset-username">Admin Username</label>
              <div className="relative">
                <Store />
                <input
                  id="reset-username"
                  type="text"
                  value={resetUsername}
                  onChange={(e) => setResetUsername(e.target.value)}
                  placeholder="admin"
                />
              </div>
            </div>

            <div>
              <label htmlFor="reset-email">Registered Recovery Gmail</label>
              <div className="relative">
                <Mail />
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="owner@gmail.com"
                />
              </div>
            </div>

            <button type="submit" disabled={submitting}>
              {submitting ? 'Sending OTP...' : 'Send 6-Digit OTP'}
            </button>

            <button
              type="button"
              className="secondary"
              onClick={() => {
                setError(null);
                setNotice(null);
                setMode('LOGIN');
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </button>
          </form>
        )}

        {mode === 'OTP_CONFIRM' && (
          <form onSubmit={handleConfirmOtp}>
            <div>
              <label htmlFor="otp-code">6-Digit OTP Code</label>
              <div className="relative">
                <KeyRound />
                <input
                  id="otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                />
              </div>
            </div>

            <div>
              <label htmlFor="new-password">New Password (8+ chars, upper/lower/number)</label>
              <div className="relative">
                <Lock />
                <input
                  id="new-password"
                  autoComplete="new-password"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New strong password"
                />
              </div>
            </div>

            <div>
              <label htmlFor="confirm-password">Confirm New Password</label>
              <div className="relative">
                <Lock />
                <input
                  id="confirm-password"
                  autoComplete="new-password"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                />
              </div>
            </div>

            <button type="submit" disabled={submitting}>
              {submitting ? 'Verifying...' : 'Verify OTP & Update Password'}
            </button>

            <button
              type="button"
              className="secondary"
              onClick={() => {
                setError(null);
                setOtpCode('');
                setNewPassword('');
                setConfirmPassword('');
                setMode('OTP_REQUEST');
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Resend / Change Email
            </button>
          </form>
        )}
        <footer><Monitor size={18} /> Cashiers sign in at the POS terminal.</footer>
      </section>
    </main>
  );
}
