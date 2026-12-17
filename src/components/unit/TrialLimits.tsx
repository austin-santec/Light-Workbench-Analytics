import { useState } from 'react';
import type { RunLimits } from '../../lib/api/unitLookup';
import { formatChannelRanges, TRIAL_LIMIT_MAX_DB, trialLimitProblem, type ClassificationCounts, type TrialLimitValues } from '../../lib/trialLimits';
import { SegmentedControl } from '../SegmentedControl';

export type LimitMode = 'saved' | 'custom';

const MODE_OPTIONS: { value: LimitMode; label: string }[] = [{ value: 'saved', label: 'Saved' }, { value: 'custom', label: 'Custom' }];

function parse(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : Number.NaN;
}

/** Clipboard API where allowed; the plain-http LAN share is not a secure context, so fall back to a hidden selection copy. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fall back below. */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  area.remove();
  return copied;
}

function countLine(counts: ClassificationCounts) {
  return `${counts.fail} fail · ${counts.warning} warning · ${counts.too_good} too good · ${counts.pass} pass`;
}

/** One copy button with its range and status; a status only describes the range it copied. */
function CopyChannelRange({ label, noun, channels, activeLimitsLabel, testId }: { label: string; noun: string; channels: number[]; activeLimitsLabel: string; testId: string }) {
  const range = formatChannelRanges(channels);
  const [copyStatus, setCopyStatus] = useState<{ range: string; copied: boolean } | null>(null);
  const copy = async () => {
    const copied = await copyText(range);
    setCopyStatus({ range, copied });
  };
  const status = copyStatus && copyStatus.range === range ? copyStatus : null;
  return <div className="trial-copy-row">
    <button type="button" className="trial-copy-button" onClick={() => { void copy(); }} disabled={channels.length === 0}>{label}</button>
    {channels.length === 0
      ? <span className="preview-note">No {noun} channels with {activeLimitsLabel}.</span>
      : <span>{channels.length} {noun} with {activeLimitsLabel}: <code data-testid={testId}>{range}</code></span>}
    <span role="status" className="trial-copy-status">{status ? (status.copied ? 'Copied to clipboard.' : 'Could not copy; select the range and copy it.') : ''}</span>
  </div>;
}

/** Saved/Custom warning and fail limits for this page. Applies only a valid pair; an invalid draft shows why and keeps the last applied pair. */
export function TrialLimits({ mode, onModeChange, values, onValuesChange, saved, counts, failing, warningOrFailing, activeLimitsLabel }: {
  mode: LimitMode;
  onModeChange: (mode: LimitMode) => void;
  values: TrialLimitValues;
  onValuesChange: (values: TrialLimitValues) => void;
  saved: RunLimits | null;
  counts: { saved: ClassificationCounts; trial: ClassificationCounts } | null;
  /** Failing logical channels under the active limits; null until the run's channels load. */
  failing: number[] | null;
  /** Logical channels above the warning limit (warning or fail) under the active limits; null until the run's channels load. */
  warningOrFailing: number[] | null;
  activeLimitsLabel: string;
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
    {failing !== null && warningOrFailing !== null && <div className="trial-limits-copy">
      <CopyChannelRange label="Copy failing channel range" noun="failing" channels={failing} activeLimitsLabel={activeLimitsLabel} testId="failing-channel-range" />
      <CopyChannelRange label="Copy warning channel range" noun="warning or failing" channels={warningOrFailing} activeLimitsLabel={activeLimitsLabel} testId="warning-channel-range" />
    </div>}
    {mode === 'custom' && counts && <p className="trial-limits-counts" data-testid="trial-limits-counts">
      <span><strong>Saved limits:</strong> {countLine(counts.saved)}</span>
      <span><strong>Custom limits:</strong> {countLine(counts.trial)}</span>
    </p>}
  </div>;
}
