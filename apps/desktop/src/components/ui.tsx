import React, { useEffect } from 'react';
import { X, ShieldAlert } from 'lucide-react';

export function FoodTypeBadge({
  foodType,
}: {
  foodType: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';
}) {
  const colorClass =
    foodType === 'VEG'
      ? 'border-emerald-400 text-emerald-400'
      : foodType === 'BEVERAGE'
        ? 'border-sky-400 text-sky-400'
        : foodType === 'EGGETARIAN'
          ? 'border-[#E7BB58] text-[#E7BB58]'
          : 'border-rose-400 text-rose-400';

  const dotClass =
    foodType === 'VEG'
      ? 'bg-emerald-400'
      : foodType === 'BEVERAGE'
        ? 'bg-sky-400'
        : foodType === 'EGGETARIAN'
          ? 'bg-[#E7BB58]'
          : 'bg-rose-400';

  return (
    <span
      title={foodType}
      aria-label={foodType}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] bg-[#0B1220] ${colorClass}`}
    >
      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
    </span>
  );
}

export function StatusPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
}) {
  const styles: Record<string, string> = {
    neutral: 'bg-[#243E8C]/35 text-[#B8C4D9] border-[#46536A]',
    success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    warning: 'bg-[#E7BB58]/15 text-[#E7BB58] border-[#E7BB58]/35',
    danger: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    info: 'bg-[#243E8C]/35 text-[#B8C4D9] border-[#46536A]',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold tracking-tight ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539] text-[#F2F5FC] shadow-2xl ${maxWidthClass}`}
      >
        <div className="flex items-start justify-between border-b border-[#344158] bg-[#0B1220] px-5 py-3.5">
          <div>
            <h2 className="text-base font-bold text-[#F2F5FC]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#8295C1]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#8295C1] transition hover:bg-[#252F43] hover:text-[#F2F5FC]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function AdminCredentialsFields({
  username,
  password,
  onUsernameChange,
  onPasswordChange,
  heading = 'Admin Authorization Required',
  description = 'Enter an Administrator username and password to authorize this action.',
}: {
  username: string;
  password: string;
  onUsernameChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  heading?: string;
  description?: string;
}) {
  return (
    <div className="rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 p-3.5">
      <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#E7BB58]">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span>{heading}</span>
      </div>
      <p className="mb-3 text-xs text-[#B8C4D9]">{description}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-[#F2F5FC]">
          Admin Username
          <input
            type="text"
            value={username}
            onChange={(e) => onUsernameChange(e.target.value)}
            placeholder="admin"
            autoComplete="off"
            className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold text-[#F2F5FC]">
          Admin Password
          <input
            type="password"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder="••••••••"
            autoComplete="off"
            className="mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
          />
        </label>
      </div>
    </div>
  );
}
