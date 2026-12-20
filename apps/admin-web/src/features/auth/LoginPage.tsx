import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Lock, ShieldAlert, Store } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';

export function LoginPage() {
  const { isAuthenticated, isAdmin, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as { from?: string } | null)?.from || '/';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated && isAdmin) {
    return <Navigate to={redirectTo} replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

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
            Sign in with an <span className="font-semibold text-[#E7BB58]">ADMIN</span> account to manage catalog, GST, pricing, and POS terminals.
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
          </form>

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
