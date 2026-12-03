import { NO_FILTERS, validReportFilters, type ReportFilters } from './api/reportFilters';
import { formatCustomPeriod, isPeriodRequest, type CustomPeriod } from './api/period';
import { PURPOSES } from './presentation';
import type { Purpose, TimeRange } from '../types';

// Saved views for Overview and Failures: a named range + run purposes + shared filters, kept only in this browser, one list per page.
export interface OverviewView {
  range: TimeRange;
  /** Pacific inclusive dates; set only when range is custom. */
  custom?: CustomPeriod;
  purposes: Purpose[];
  filters: ReportFilters;
}

export interface SavedView extends OverviewView {
  id: string;
  name: string;
}

export type ViewScope = 'overview' | 'failures';
/** Overview keeps its original key so views saved before Failures had its own list still load. */
export const SAVED_VIEWS_KEYS: Record<ViewScope, string> = { overview: 'lwa-saved-views', failures: 'lwa-saved-views-failures' };
export const SAVED_VIEWS_LIMIT = 12;
const changeEvent = (scope: ViewScope) => `lwa-saved-views-change-${scope}`;
const applyEvent = (scope: ViewScope) => `lwa-apply-saved-view-${scope}`;
const currentEvent = (scope: ViewScope) => `lwa-page-view-${scope}`;
const RANGES: readonly TimeRange[] = ['today', 'yesterday', 'week', 'month', 'custom'];
const RANGE_LABEL: Record<Exclude<TimeRange, 'custom'>, string> = { today: 'Today', yesterday: 'Yesterday', week: 'This week', month: 'Last 30 days' };

function rangeLabel(view: OverviewView): string {
  return view.range === 'custom' ? (view.custom ? formatCustomPeriod(view.custom) : 'Custom range') : RANGE_LABEL[view.range];
}

function validCustom(value: unknown, range: unknown): boolean {
  if (range !== 'custom') return value === undefined;
  return isRecord(value) && Object.keys(value).sort().join(',') === 'end_date,start_date'
    && typeof value.start_date === 'string' && typeof value.end_date === 'string'
    && isPeriodRequest({ start_date: value.start_date, end_date: value.end_date });
}
const PURPOSE_LABEL: Record<Purpose, string> = { production: 'Production', engineering: 'Engineering', training: 'Training', calibration: 'Calibration' };

/** Shown until the user saves or deletes a view; deleting them all keeps the list empty. */
export const SAMPLE_VIEWS: readonly SavedView[] = [
  { id: 'sample-model', name: 'OSX-150 · Last 30 days', range: 'month', purposes: ['production'], filters: { ...NO_FILTERS, switch_model: 'OSX-150' } },
  { id: 'sample-station', name: 'Station 2 · This week', range: 'week', purposes: ['production'], filters: { ...NO_FILTERS, station: 2 } },
  { id: 'sample-purposes', name: 'Production + Engineering · Last 30 days', range: 'month', purposes: ['production', 'engineering'], filters: NO_FILTERS },
];

const memoryViews: Record<ViewScope, SavedView[] | null> = { overview: null, failures: null };
const latestPageView: Record<ViewScope, OverviewView | null> = { overview: null, failures: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizedPurposes(purposes: readonly Purpose[]): Purpose[] {
  return PURPOSES.filter(purpose => purposes.includes(purpose));
}

// Views saved before the operator filter existed have no operator key; they load with operator unset.
function withOperator(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.filters) || 'operator' in value.filters) return value;
  return { ...value, filters: { ...value.filters, operator: null } };
}

function isSavedView(value: unknown): value is SavedView {
  if (!isRecord(value) || !isRecord(value.filters)) return false;
  const filters = value.filters;
  const purposes = value.purposes;
  return typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 64
    && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 120
    && RANGES.includes(value.range as TimeRange)
    && validCustom(value.custom, value.range)
    && Array.isArray(purposes) && purposes.length >= 1 && new Set(purposes).size === purposes.length
    && purposes.every(purpose => PURPOSES.includes(purpose as Purpose))
    && Object.keys(filters).sort().join(',') === Object.keys(NO_FILTERS).sort().join(',')
    && (filters.switch_model === null || typeof filters.switch_model === 'string')
    && (filters.wavelength_mode === null || filters.wavelength_mode === 'SM' || filters.wavelength_mode === 'MM')
    && (filters.channel_count === null || typeof filters.channel_count === 'number')
    && (filters.station === null || typeof filters.station === 'number')
    && (filters.operator === null || typeof filters.operator === 'string')
    && validReportFilters(filters as unknown as ReportFilters);
}

export function readSavedViews(scope: ViewScope): SavedView[] {
  const memory = memoryViews[scope];
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(SAVED_VIEWS_KEYS[scope]);
    if (raw === null) return [...SAMPLE_VIEWS];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(withOperator).filter(isSavedView).slice(0, SAVED_VIEWS_LIMIT)
      .map(view => ({ ...view, purposes: normalizedPurposes(view.purposes) }));
  } catch {
    return [...SAMPLE_VIEWS];
  }
}

export function writeSavedViews(scope: ViewScope, views: SavedView[]): void {
  try {
    localStorage.setItem(SAVED_VIEWS_KEYS[scope], JSON.stringify(views));
    memoryViews[scope] = null;
  } catch {
    // Storage unavailable (private window, blocked site data): keep the list for this page session only.
    memoryViews[scope] = views;
  }
  window.dispatchEvent(new CustomEvent(changeEvent(scope)));
}

export function sameView(a: OverviewView, b: OverviewView): boolean {
  const purposesA = normalizedPurposes(a.purposes);
  const purposesB = normalizedPurposes(b.purposes);
  return a.range === b.range
    && a.custom?.start_date === b.custom?.start_date && a.custom?.end_date === b.custom?.end_date
    && purposesA.length === purposesB.length && purposesA.every((purpose, index) => purpose === purposesB[index])
    && (Object.keys(NO_FILTERS) as (keyof ReportFilters)[]).every(key => a.filters[key] === b.filters[key]);
}

export function viewName(view: OverviewView): string {
  const purposes = normalizedPurposes(view.purposes);
  const parts = [
    view.filters.switch_model,
    view.filters.wavelength_mode,
    view.filters.channel_count === null ? null : `${view.filters.channel_count} ch`,
    view.filters.station === null ? null : `Station ${view.filters.station}`,
    view.filters.operator,
    purposes.length === 1 && purposes[0] === 'production' ? null
      : purposes.length === PURPOSES.length ? 'All purposes' : purposes.map(purpose => PURPOSE_LABEL[purpose]).join(' + '),
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) parts.push('Production');
  return [...parts, rangeLabel(view)].join(' · ');
}

export function createSavedView(view: OverviewView): SavedView {
  const id = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return { id, name: viewName(view), range: view.range, ...(view.range === 'custom' && view.custom ? { custom: { ...view.custom } } : {}), purposes: normalizedPurposes(view.purposes), filters: { ...view.filters } };
}

export function onSavedViewsChange(scope: ViewScope, listener: () => void): () => void {
  const storage = (event: StorageEvent) => { if (event.key === SAVED_VIEWS_KEYS[scope]) listener(); };
  window.addEventListener(changeEvent(scope), listener);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(changeEvent(scope), listener); window.removeEventListener('storage', storage); };
}

/** The page publishes its current range, purposes and filters so the sidebar can save or highlight them. */
export function publishPageView(scope: ViewScope, view: OverviewView | null): void {
  latestPageView[scope] = view;
  window.dispatchEvent(new CustomEvent(currentEvent(scope)));
}

/** Stable subscribe/getSnapshot pairs for useSyncExternalStore, one per page. */
const pageViewStores = (['overview', 'failures'] as const).reduce((stores, scope) => ({
  ...stores,
  [scope]: {
    subscribe: (listener: () => void) => {
      window.addEventListener(currentEvent(scope), listener);
      return () => window.removeEventListener(currentEvent(scope), listener);
    },
    getSnapshot: () => latestPageView[scope],
  },
}), {} as Record<ViewScope, { subscribe: (listener: () => void) => () => void; getSnapshot: () => OverviewView | null }>);

export function pageViewStore(scope: ViewScope) {
  return pageViewStores[scope];
}

export function applySavedView(scope: ViewScope, view: OverviewView): void {
  window.dispatchEvent(new CustomEvent<OverviewView>(applyEvent(scope), { detail: { range: view.range, ...(view.custom ? { custom: { ...view.custom } } : {}), purposes: [...view.purposes], filters: { ...view.filters } } }));
}

export function onApplySavedView(scope: ViewScope, listener: (view: OverviewView) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<OverviewView>).detail);
  window.addEventListener(applyEvent(scope), handler);
  return () => window.removeEventListener(applyEvent(scope), handler);
}
