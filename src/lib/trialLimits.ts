import type { ChannelAttempt, Classification, RunChannelsConnectedResponse, RunLimits } from './api/unitLookup';

/** Owner-entered what-if limits for the unit page. Presentation only: never saved, never validated production analytics. */
export interface TrialLimitValues {
  warning_above_db: number | null;
  fail_above_db: number;
}

export const TRIAL_RULE = 'trial limits on this page only (strict >, too good from the run snapshot); not saved';
export const TRIAL_LIMIT_MAX_DB = 100;

/** Same order as the backend `classify_losses`: fail, then too good, then warning, else pass. */
export function classifyWithLimits(first: number, second: number, limits: RunLimits): Classification {
  const losses = [first, second];
  if (losses.some(loss => loss > limits.fail_above_db)) return 'fail';
  if (losses.some(loss => loss < limits.too_good_below_db)) return 'too_good';
  if (limits.warning_enabled && limits.warning_above_db !== null && losses.some(loss => loss > (limits.warning_above_db as number))) return 'warning';
  return 'pass';
}

/** Saved run limits with the trial warning/fail values; too good stays from the snapshot. */
export function trialRunLimits(saved: RunLimits, values: TrialLimitValues): RunLimits {
  return { ...saved, warning_enabled: values.warning_above_db !== null, warning_above_db: values.warning_above_db, fail_above_db: values.fail_above_db };
}

/** Why the values cannot apply to these saved limits, or null when they can. */
export function trialLimitProblem(values: { warning: number | null; fail: number | null }, saved: RunLimits): string | null {
  const { warning, fail } = values;
  if (fail === null || !Number.isFinite(fail)) return 'Enter a fail limit.';
  if (fail < 0 || fail > TRIAL_LIMIT_MAX_DB) return `Fail must be 0–${TRIAL_LIMIT_MAX_DB} dB.`;
  if (fail <= saved.too_good_below_db) return `Fail must be above too good (${saved.too_good_below_db.toFixed(2)} dB).`;
  if (warning === null) return null;
  if (!Number.isFinite(warning) || warning < 0) return 'Warning must be a number of 0 dB or more.';
  if (warning <= saved.too_good_below_db) return `Warning must be above too good (${saved.too_good_below_db.toFixed(2)} dB).`;
  if (warning >= fail) return 'Warning must be below fail.';
  return null;
}

function reclassify(item: ChannelAttempt, limits: RunLimits): ChannelAttempt {
  if (!item.is_current) return item;
  return { ...item, classification: classifyWithLimits(item.wavelength_1_il_db, item.wavelength_2_il_db, limits), classification_rule: TRIAL_RULE };
}

/** Current attempts reclassified with trial limits; superseded attempts keep their null classification. */
export function applyTrialLimits(channels: RunChannelsConnectedResponse, limits: RunLimits): RunChannelsConnectedResponse {
  return { ...channels, logical_channels: channels.logical_channels.map(item => reclassify(item, limits)), extra_candidates: channels.extra_candidates.map(item => reclassify(item, limits)) };
}

/** Channel numbers as ascending ranges, e.g. [3, 5, 7, 8, 9, 10, 19] -> "3, 5, 7-10, 19". */
export function formatChannelRanges(channels: readonly number[]): string {
  const sorted = [...new Set(channels)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let start = 0; start < sorted.length;) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    parts.push(end === start ? String(sorted[start]) : `${sorted[start]}-${sorted[end]}`);
    start = end + 1;
  }
  return parts.join(', ');
}

/** Logical channels whose current attempt is above the warning limit: classified warning or fail. */
export function warningOrFailingChannels(channels: RunChannelsConnectedResponse): number[] {
  return channels.logical_channels.filter(item => item.is_current && (item.classification === 'warning' || item.classification === 'fail') && item.logical_channel !== null).map(item => item.logical_channel as number);
}
/** Logical channels whose current attempt is classified fail. */
export function failingChannels(channels: RunChannelsConnectedResponse): number[] {
  return channels.logical_channels.filter(item => item.is_current && item.classification === 'fail' && item.logical_channel !== null).map(item => item.logical_channel as number);
}

export type ClassificationCounts = Record<Classification, number>;

export function countCurrent(channels: RunChannelsConnectedResponse): ClassificationCounts {
  const counts: ClassificationCounts = { pass: 0, warning: 0, fail: 0, too_good: 0, unknown: 0 };
  for (const item of channels.logical_channels) if (item.is_current) counts[item.classification ?? 'unknown'] += 1;
  return counts;
}
