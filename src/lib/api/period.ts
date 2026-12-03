import { CHANNEL_ACTIVITY_PERIODS, type ChannelActivityPeriodKey } from './channelActivity';

/** Pacific local dates, both inclusive (owner request 2026-12-03). The backend allows at most 366 dates. */
export interface CustomPeriod { start_date: string; end_date: string }
/** What a page asks for: a fixed period key or a custom date range. */
export type PeriodRequest = ChannelActivityPeriodKey | CustomPeriod;
export type PeriodEchoKey = ChannelActivityPeriodKey | 'custom';

/** The period object every single-period reporting response echoes. */
export interface PeriodEcho {
  key: PeriodEchoKey;
  start_utc: string;
  end_utc: string;
  partial: boolean;
  start_date: string | null;
  end_date: string | null;
}

export const MAX_CUSTOM_DATES = 366;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const utcTimestamp = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)
  && Number.isFinite(Date.parse(value));

/** Strict YYYY-MM-DD that is a real calendar date. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Inclusive number of dates from start to end. */
export function customDateCount(range: CustomPeriod): number {
  return Math.round((Date.parse(`${range.end_date}T00:00:00Z`) - Date.parse(`${range.start_date}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Today's Pacific local date as YYYY-MM-DD. */
export function pacificToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
}

/** Default custom range: the last 7 Pacific dates including today. */
export function defaultCustomRange(): CustomPeriod {
  const end = pacificToday();
  const start = new Date(`${end}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 6);
  return { start_date: start.toISOString().slice(0, 10), end_date: end };
}

export function isCustomPeriod(value: PeriodRequest): value is CustomPeriod {
  return typeof value === 'object';
}

/** Client-side shape check; the backend still validates against its own Pacific today. */
export function isPeriodRequest(value: PeriodRequest): boolean {
  if (!isCustomPeriod(value)) return CHANNEL_ACTIVITY_PERIODS.includes(value);
  return isIsoDate(value.start_date) && isIsoDate(value.end_date) && value.start_date <= value.end_date && customDateCount(value) <= MAX_CUSTOM_DATES;
}

export function periodRequestKey(value: PeriodRequest): PeriodEchoKey {
  return isCustomPeriod(value) ? 'custom' : value;
}

/** Query string for a single-period endpoint: `period=...` plus custom dates. */
export function periodParams(value: PeriodRequest): URLSearchParams {
  const query = new URLSearchParams({ period: periodRequestKey(value) });
  if (isCustomPeriod(value)) {
    query.set('start_date', value.start_date);
    query.set('end_date', value.end_date);
  }
  return query;
}

/** Custom dates only, for the all-periods endpoints (channel activity, failure rate, replacement activity). */
export function appendCustomDates(query: URLSearchParams, value: CustomPeriod | null) {
  if (value === null) return;
  query.set('start_date', value.start_date);
  query.set('end_date', value.end_date);
}

export function isPeriodEcho(value: unknown): value is PeriodEcho {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort().join(',');
  if (keys !== 'end_date,end_utc,key,partial,start_date,start_utc') return false;
  const custom = value.key === 'custom';
  if (!custom && !CHANNEL_ACTIVITY_PERIODS.includes(value.key as ChannelActivityPeriodKey)) return false;
  if (custom ? !(isIsoDate(value.start_date) && isIsoDate(value.end_date) && value.start_date <= value.end_date) : !(value.start_date === null && value.end_date === null)) return false;
  return utcTimestamp(value.start_utc) && utcTimestamp(value.end_utc) && typeof value.partial === 'boolean'
    && Date.parse(value.start_utc) <= Date.parse(value.end_utc);
}

export function periodEchoMatches(echo: PeriodEcho, request: PeriodRequest): boolean {
  if (!isCustomPeriod(request)) return echo.key === request;
  return echo.key === 'custom' && echo.start_date === request.start_date && echo.end_date === request.end_date;
}

/** Short label such as "Nov 3 – Nov 20, 2026" or "Nov 3, 2026". */
export function formatCustomPeriod(range: CustomPeriod): string {
  const format = (value: string, year: boolean) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
  if (range.start_date === range.end_date) return format(range.start_date, true);
  const sameYear = range.start_date.slice(0, 4) === range.end_date.slice(0, 4);
  return `${format(range.start_date, !sameYear)} – ${format(range.end_date, true)}`;
}
