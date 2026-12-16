import { useState } from 'react';
import type { RunLimits } from '../../lib/api/unitLookup';
import { TRIAL_LIMIT_MAX_DB, trialLimitProblem, type ClassificationCounts, type TrialLimitValues } from '../../lib/trialLimits';
import { SegmentedControl } from '../SegmentedControl';

export type LimitMode = 'saved' | 'custom';

const MODE_OPTIONS: { value: LimitMode; label: string }[] = [{ value: 'saved', label: 'Saved' }, { value: 'custom', label: 'Custom' }];

function parse(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : Number.NaN;
}

function countLine(counts: ClassificationCounts) {
  return `${counts.fail} fail · ${counts.warning} warning · ${counts.too_good} too good · ${counts.pass} pass`;
}

/** Saved/Custom warning and fail limits for this page. Applies only a valid pair; an invalid draft shows why and keeps the last applied pair. */
export function TrialLimits({ mode, onModeChange, values, onValuesChange, saved, counts }: {
  mode: LimitMode;
  onModeChange: (mode: LimitMode) => void;
  values: TrialLimitValues;
  onValuesChange: (values: TrialLimitValues) => void;
  saved: RunLimits | null;
  counts: { saved: ClassificationCounts; trial: ClassificationCounts } | null;
}) {
  const [draft, setDraft] = useState({ warning: values.warning_above_db === null ? '' : String(values.warning_above_db), fail: String(values.fail_above_db) });
  const [applied, setApplied] = useState(values);
  // Values can change from outside (first switch to Custom seeds them from the run); follow them.
  if (applied.warning_above_db !== values.warning_above_db || applied.fail_above_db !== values.fail_above_db) {
    setApplied(values);
    setDraft({ warning: values.warning_above_db === null ? '' : String(values.warning_above_db), fail: String(values.fail_above_db) });
  }
  const parsed = { warning: parse(draft.warning), fail: parse(draft.fail) };
  const problem = saved ? trialLimitProblem(parsed, saved) : null;
  const update = (next: { warning: string; fail: string }) => {
    setDraft(next);
    if (!saved) return;
    const candidate = { warning: parse(next.warning), fail: parse(next.fail) };
    if (trialLimitProblem(candidate, saved) === null && candidate.fail !== null) {
      const applying = { warning_above_db: candidate.warning, fail_above_db: candidate.fail };
      setApplied(applying);
      onValuesChange(applying);
    }
  };
  const savedLine = saved ? `Saved for this run: ${saved.warning_enabled && saved.warning_above_db !== null ? `warning above ${saved.warning_above_db.toFixed(2)} dB, ` : 'no warning, '}fail above ${saved.fail_above_db.toFixed(2)} dB, too good below ${saved.too_good_below_db.toFixed(2)} dB.` : null;
  return <div className="trial-limits">
    <div className="trial-limits-row">
      <SegmentedControl label="Limits" value={mode} onChange={onModeChange} options={MODE_OPTIONS} disabledValues={saved ? [] : ['custom']} describedBy="trial-limits-note" />
      {mode === 'custom' && saved && <span role="group" aria-label="Custom limits" className="trial-limits-inputs">
        <label htmlFor="trial-warning">Warning above</label>
        <input id="trial-warning" type="number" inputMode="decimal" step="0.05" min="0" max={TRIAL_LIMIT_MAX_DB} placeholder="off" value={draft.warning} onChange={event => update({ ...draft, warning: event.target.value })} />
        <label htmlFor="trial-fail">Fail above</label>
        <input id="trial-fail" type="number" inputMode="decimal" step="0.05" min="0" max={TRIAL_LIMIT_MAX_DB} value={draft.fail} onChange={event => update({ ...draft, fail: event.target.value })} />
        <span className="trial-limits-unit">dB</span>
        {problem && <span role="alert" className="trial-limits-problem">{problem}</span>}
      </span>}
    </div>
    <p id="trial-limits-note" className="preview-note">
      {saved ? savedLine : "This run's saved limits could not be validated, so custom limits are unavailable."}
      {mode === 'custom' && saved && ' Custom limits recolor the chart, channel map and tables on this page only. Too good stays from the run. Nothing is saved to the database; leave Warning blank to turn it off.'}
    </p>
    {mode === 'custom' && counts && <p className="trial-limits-counts" data-testid="trial-limits-counts">
      <span><strong>Saved limits:</strong> {countLine(counts.saved)}</span>
      <span><strong>Custom limits:</strong> {countLine(counts.trial)}</span>
    </p>}
  </div>;
}
