import type { ReactNode } from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-[#344158] pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#F2F5FC]">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-[#8295C1]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function LoadingState({ label = 'Loading operational data...' }: { label?: string }) {
  return (
    <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-8 text-center">
      <div className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-[#344158] border-t-[#E7BB58]" />
      <p className="text-sm font-medium text-[#B8C4D9]">{label}</p>
    </div>
  );
}

export function ErrorAlert({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-3 text-rose-200 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
        <p className="text-sm">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-[#252F43] px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-[#46536A] bg-[#1A2539] px-6 py-10 text-center">
      <Inbox className="mx-auto mb-2.5 h-8 w-8 text-[#8295C1]" />
      <h3 className="text-sm font-semibold text-[#F2F5FC]">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-xs text-[#8295C1]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
