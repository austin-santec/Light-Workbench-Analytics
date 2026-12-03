import { useState } from 'react';
import { css } from '../lib/css';
import { customDateCount, isIsoDate, MAX_CUSTOM_DATES, pacificToday, type CustomPeriod } from '../lib/api/period';

const INPUT_STYLE = 'min-height:40px;padding:0 8px;border-radius:8px;border:1px solid var(--line);background:var(--panel);font-size:13.5px;color:var(--ink)';
const LABEL_STYLE = 'font-size:12.5px;color:var(--muted)';
// Keeps each label beside its input when the filter bar wraps.
const PAIR_STYLE = 'display:inline-flex;align-items:center;gap:6px;white-space:nowrap';

function problem(draft: CustomPeriod, today: string): string | null {
  if (!isIsoDate(draft.start_date) || !isIsoDate(draft.end_date)) return 'Pick both dates.';
  if (draft.start_date > draft.end_date) return 'From must be on or before To.';
  if (draft.end_date > today) return 'To cannot be after today.';
  if (customDateCount(draft) > MAX_CUSTOM_DATES) return `Pick at most ${MAX_CUSTOM_DATES} days.`;
  return null;
}

/** From/To Pacific dates (inclusive). Applies only a valid range; an invalid draft shows why and keeps the last applied range. */
export function CustomRangeInputs({ value, onChange, idPrefix }: { value: CustomPeriod; onChange: (range: CustomPeriod) => void; idPrefix: string }) {
  const [draft, setDraft] = useState<CustomPeriod>(value);
  const [applied, setApplied] = useState<CustomPeriod>(value);
  // A saved view or another control can change the applied range; follow it.
  if (applied.start_date !== value.start_date || applied.end_date !== value.end_date) {
    setApplied(value);
    setDraft(value);
  }
  const today = pacificToday();
  const message = problem(draft, today);
  const update = (next: CustomPeriod) => {
    setDraft(next);
    if (problem(next, today) === null) { setApplied(next); onChange(next); }
  };
  return <span role="group" aria-label="Custom date range" style={css('display:inline-flex;align-items:center;gap:6px 10px;flex-wrap:wrap')}>
    <span style={css(PAIR_STYLE)}>
      <label htmlFor={`${idPrefix}-from`} style={css(LABEL_STYLE)}>From</label>
      <input id={`${idPrefix}-from`} type="date" value={draft.start_date} max={draft.end_date || today} onChange={event => update({ ...draft, start_date: event.target.value })} style={css(INPUT_STYLE)} />
    </span>
    <span style={css(PAIR_STYLE)}>
      <label htmlFor={`${idPrefix}-to`} style={css(LABEL_STYLE)}>To</label>
      <input id={`${idPrefix}-to`} type="date" value={draft.end_date} min={draft.start_date || undefined} max={today} onChange={event => update({ ...draft, end_date: event.target.value })} style={css(INPUT_STYLE)} />
    </span>
    {message && <span role="alert" style={css('font-size:12px;color:var(--warn-fg)')}>{message}</span>}
  </span>;
}
