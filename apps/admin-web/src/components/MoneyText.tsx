import { formatPaise } from '../lib/format';

export function MoneyText({
  paise,
  className = '',
}: {
  paise: number;
  className?: string;
}) {
  return <span className={`tabular-nums ${className}`}>{formatPaise(paise)}</span>;
}
