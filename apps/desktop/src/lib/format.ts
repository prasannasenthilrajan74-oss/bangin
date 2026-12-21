import {
  formatBps,
  formatPaise,
  parseRupeesToPaise,
} from '@bangin/shared-contracts';
import type { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import type { SessionDto } from './ipc';

export { formatBps, formatPaise, parseRupeesToPaise };

/**
 * Safely converts a rupee string (e.g. "180.50") to integer paise, returning null on invalid input.
 */
export function tryParseRupeesToPaise(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return 0;
  try {
    const val = parseRupeesToPaise(trimmed);
    return val >= 0 ? val : null;
  } catch {
    return null;
  }
}

export function paiseToRupeeInput(paise: number): string {
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  if (rem === 0) return String(rupees);
  return `${rupees}.${rem.toString().padStart(2, '0')}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'BG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function isAdminRole(session: SessionDto | null): boolean {
  return session?.role === ('ADMIN' as RoleCode);
}

export function hasPermission(session: SessionDto | null, perm: PermissionCode): boolean {
  if (!session) return false;
  if (session.role === 'ADMIN') return true;
  return session.permissions.includes(perm);
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    if ('message' in err && typeof (err as { message?: unknown }).message === 'string') {
      return (err as { message: string }).message;
    }
    if ('error' in err && typeof (err as { error?: unknown }).error === 'string') {
      return (err as { error: string }).error;
    }
  }
  return 'Unexpected error occurred';
}
