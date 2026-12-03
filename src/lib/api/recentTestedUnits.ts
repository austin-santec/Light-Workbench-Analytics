import type { Purpose } from '../../types';
import { CHANNEL_ACTIVITY_PERIODS, type ChannelActivityPeriodKey } from './channelActivity';
import { RUN_PURPOSES, RunActivityClientError } from './runActivity';
import { appendReportFilters, filterEchoMatches, isReportFilterEcho, NO_FILTERS, type ReportFilterEcho, type ReportFilters } from './reportFilters';

export const UNIT_STATUSES = ['review_required', 'not_evaluated', 'passing', 'failing_recovery_available', 'failing_needs_analysis', 'failing_no_measured_recovery'] as const;
export type CurrentUnitStatus = typeof UNIT_STATUSES[number];

export interface RecentTestedUnit {
  unit_id: number;
  main_board_serial: string;
  switch_model: string;
  wavelength_mode: 'SM' | 'MM';
  channel_count: number | null;
  station_number: number | null;
  last_activity_utc: string;
  latest_run_started_at_utc: string;
  latest_run_ended_at_utc: string | null;
  run_in_progress: boolean;
  qualifying_run_count: number;
  status: CurrentUnitStatus;
  finished_outcome: 'passed' | 'unrecoverable' | null;
  failing_channels: number;
  /** Channels with a too-good reading: a verify-warning that never affects status. */
  too_good_channels: number;
  worst_il_db: string | null;
  worst_il_wavelength_nm: number | null;
  worst_il_over_limit: boolean | null;
}

export interface RecentTestedUnitsConnectedResponse {
  data_source: 'test_database';
  tls: 'verified' | 'encrypted_unverified';
  extracted_at_utc: string;
  timezone: 'America/Los_Angeles';
  period: { key: ChannelActivityPeriodKey; start_utc: string; end_utc: string; partial: boolean };
  filters: ReportFilterEcho;
  units: RecentTestedUnit[];
  truncated: boolean;
  incomplete: boolean;
}

export type RecentTestedUnitsResult = { data_source: 'not_connected' } | RecentTestedUnitsConnectedResponse;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

const nonnegativeInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const positiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const utcTimestamp = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)
  && Number.isFinite(Date.parse(value));
const decimalString = (value: unknown): value is string => typeof value === 'string'
  && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));

function isUnit(value: unknown): value is RecentTestedUnit {
  if (!isRecord(value) || !exactKeys(value, [
    'unit_id', 'main_board_serial', 'switch_model', 'wavelength_mode', 'channel_count', 'station_number',
    'last_activity_utc', 'latest_run_started_at_utc', 'latest_run_ended_at_utc', 'run_in_progress',
    'qualifying_run_count', 'status', 'finished_outcome', 'failing_channels', 'too_good_channels',
    'worst_il_db', 'worst_il_wavelength_nm', 'worst_il_over_limit',
  ])) return false;
  const worstNull = value.worst_il_db === null && value.worst_il_wavelength_nm === null && value.worst_il_over_limit === null;
  const worstKnown = decimalString(value.worst_il_db) && positiveInteger(value.worst_il_wavelength_nm) && typeof value.worst_il_over_limit === 'boolean';
  const finishedConsistent = value.finished_outcome === null
    || (value.finished_outcome === 'passed' && value.status === 'passing')
    || (value.finished_outcome === 'unrecoverable' && value.status === 'failing_no_measured_recovery');
  return positiveInteger(value.unit_id)
    && typeof value.main_board_serial === 'string' && value.main_board_serial.length > 0
    && typeof value.switch_model === 'string' && value.switch_model.length > 0
    && (value.wavelength_mode === 'SM' || value.wavelength_mode === 'MM')
    && (value.channel_count === null || positiveInteger(value.channel_count))
    && (value.station_number === null || positiveInteger(value.station_number))
    && utcTimestamp(value.last_activity_utc)
    && utcTimestamp(value.latest_run_started_at_utc)
    && (value.latest_run_ended_at_utc === null || utcTimestamp(value.latest_run_ended_at_utc))
    && typeof value.run_in_progress === 'boolean'
    && (value.latest_run_ended_at_utc !== null || value.run_in_progress)
    && positiveInteger(value.qualifying_run_count)
    && UNIT_STATUSES.includes(value.status as CurrentUnitStatus)
    && finishedConsistent
    && nonnegativeInteger(value.failing_channels)
    && nonnegativeInteger(value.too_good_channels)
    && (worstNull || worstKnown);
}

export function isRecentTestedUnitsConnectedResponse(value: unknown): value is RecentTestedUnitsConnectedResponse {
  if (!isRecord(value) || !exactKeys(value, ['data_source', 'tls', 'extracted_at_utc', 'timezone', 'period', 'filters', 'units', 'truncated', 'incomplete'])) return false;
  if (value.data_source !== 'test_database' || !['verified', 'encrypted_unverified'].includes(value.tls as string) || !utcTimestamp(value.extracted_at_utc) || value.timezone !== 'America/Los_Angeles' || typeof value.truncated !== 'boolean' || typeof value.incomplete !== 'boolean') return false;
  if (!isRecord(value.period) || !exactKeys(value.period, ['key', 'start_utc', 'end_utc', 'partial']) || !CHANNEL_ACTIVITY_PERIODS.includes(value.period.key as ChannelActivityPeriodKey) || !utcTimestamp(value.period.start_utc) || !utcTimestamp(value.period.end_utc) || typeof value.period.partial !== 'boolean') return false;
  const period = value.period;
  if (!isReportFilterEcho(value.filters)) return false;
  if (!Array.isArray(value.units) || value.units.length > 100 || !value.units.every(isUnit)) return false;
  const units = value.units as RecentTestedUnit[];
  if (value.truncated && units.length !== 100) return false;
  const at = (unit: RecentTestedUnit) => Date.parse(unit.last_activity_utc);
  return new Set(units.map(unit => unit.unit_id)).size === units.length
    && units.every(unit => at(unit) >= Date.parse(period.start_utc as string) && at(unit) < Date.parse(period.end_utc as string))
    && units.every((unit, index) => index === 0 || at(units[index - 1]) > at(unit) || (at(units[index - 1]) === at(unit) && units[index - 1].unit_id < unit.unit_id));
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { throw new RunActivityClientError('invalid_response'); }
}

export async function loadRecentTestedUnits(period: ChannelActivityPeriodKey, purposes: readonly Purpose[], signal: AbortSignal, filters: ReportFilters = NO_FILTERS): Promise<RecentTestedUnitsResult> {
  if (!CHANNEL_ACTIVITY_PERIODS.includes(period) || purposes.length < 1 || purposes.length > RUN_PURPOSES.length || new Set(purposes).size !== purposes.length || purposes.some(purpose => !RUN_PURPOSES.includes(purpose))) throw new RunActivityClientError('invalid_response');
  const query = new URLSearchParams({ period });
  purposes.forEach(purpose => query.append('purpose', purpose));
  appendReportFilters(query, filters);
  const response = await fetch(`/api/v1/reporting/recent-tested-units?${query}`, { signal, headers: { Accept: 'application/json' } });
  const body = await readJson(response);
  if (response.status === 503) {
    const code = isRecord(body) && exactKeys(body, ['code']) && typeof body.code === 'string' && /^[a-z0-9_]{1,64}$/.test(body.code) ? body.code : undefined;
    if (!code) throw new RunActivityClientError('invalid_response');
    throw new RunActivityClientError('database', code);
  }
  if (!response.ok) throw new RunActivityClientError(response.status >= 500 ? 'unreachable' : 'request_failed');
  if (isRecord(body) && exactKeys(body, ['data_source']) && body.data_source === 'not_connected') return { data_source: 'not_connected' };
  if (!isRecentTestedUnitsConnectedResponse(body) || body.period.key !== period || !filterEchoMatches(body.filters, purposes, filters)) throw new RunActivityClientError('invalid_response');
  return body;
}
