import { todayIsoDate } from './format';

export interface ReportRange { from: string; to: string }

/** Shift a calendar date without allowing browser timezone or DST to change the day. */
export function offsetDay(day: string, days: number): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Return explicit boundaries so reports include midnight and the final millisecond in India. */
export function reportBounds({ from, to }: ReportRange) {
  return {
    from: from ? from + 'T00:00:00.000+05:30' : undefined,
    to: to ? to + 'T23:59:59.999+05:30' : undefined,
  };
}

/** Reject invalid calendar dates and partial links before passing dates to the API. */
export function validDay(date: string): boolean {
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) && date >= '0001-01-01'
    && Number.isFinite(Date.parse(date)) && offsetDay(date, 0) === date;
}

/** Interpret dashboard and invoice links identically, defaulting to the current store month. */
export function reportRange(search: URLSearchParams, today = todayIsoDate()): ReportRange {
  const from = search.get('from') ?? '';
  const to = search.get('to') ?? '';
  return validDay(from) && validDay(to) && from <= to
    ? { from, to }
    : { from: today.slice(0, 7) + '-01', to: today };
}
