import { useState } from 'react';
import { CalendarDays, Check, ChevronDown } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { formatDateOnly, todayIsoDate } from '../../lib/format';
import { offsetDay, validDay, type ReportRange } from '../../lib/reporting';

/** Keep draft dates local until both boundaries form a usable range. */
export function RangePicker({ range, apply }: { range: ReportRange; apply: (range: ReportRange) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  const today = todayIsoDate();
  const presets = [
    { label: 'Today', from: today },
    { label: 'Last 7 days', from: offsetDay(today, -6) },
    { label: 'This month', from: today.slice(0, 7) + '-01' },
    { label: 'This year', from: today.slice(0, 4) + '-01-01' },
  ];
  const single = range.from === range.to;
  const start = formatDateOnly(range.from);
  const end = formatDateOnly(range.to);
  const invalid = !validDay(draft.from) || !validDay(draft.to) || draft.from > draft.to;
  return (
    <>
      <button type="button" className="report-button" onClick={() => { setDraft(range); setOpen(true); }}>
        <CalendarDays size={16} />
        {single ? start : (start.slice(-4) === end.slice(-4) ? start.slice(0, -5) : start) + ' – ' + end}
        <ChevronDown size={15} />
      </button>
      <Modal open={open} title="Reporting period" subtitle="All dates use Indian Standard Time." onClose={() => setOpen(false)}>
        <form onSubmit={event => {
          event.preventDefault();
          if (invalid) return;
          setOpen(false);
          apply(draft);
        }}>
          <div className="grid grid-cols-2 gap-2">
            {presets.map(({ label, from }) => {
              const selected = draft.from === from && draft.to === today;
              return (
                <button key={label} type="button" className="report-button" aria-pressed={selected}
                  onClick={() => setDraft({ from, to: today })}>
                  {label} {selected && <Check size={15} />}
                </button>
              );
            })}
          </div>
          <div className="my-5 grid gap-3 sm:grid-cols-2">
            {(['from', 'to'] as const).map(key => (
              <label key={key} className="text-sm font-medium capitalize">
                {key}
                <input className="mt-1 block w-full rounded-lg border border-edge bg-field px-3" required
                  type="date" value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
              </label>
            ))}
          </div>
          {invalid && <p role="alert" className="mb-4 text-sm text-danger">Enter both dates, with the start on or before the end.</p>}
          <button className="w-full rounded-lg bg-action p-3 font-semibold text-white disabled:opacity-50" type="submit" disabled={invalid}>
            Apply dates
          </button>
        </form>
      </Modal>
    </>
  );
}
