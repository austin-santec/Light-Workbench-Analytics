import { NO_FILTERS, validReportFilters, type ReportFilters } from './api/reportFilters';
import { PURPOSES } from '../mock/presentation';
import type { Purpose, TimeRange } from '../types';

// Overview saved views: a named range + run purposes + shared filters, kept only in this browser.
export interface OverviewView {
  range: TimeRange;
  purposes: Purpose[];
  filters: ReportFilters;
}

export interface SavedView extends OverviewView {
  id: string;
  name: string;
}

export const SAVED_VIEWS_KEY = 'lwa-saved-views';
export const SAVED_VIEWS_LIMIT = 12;
const CHANGE_EVENT = 'lwa-saved-views-change';
const APPLY_EVENT = 'lwa-apply-saved-view';
const CURRENT_EVENT = 'lwa-overview-view';
const RANGES: readonly TimeRange[] = ['today', 'yesterday', 'week', 'month'];
const RANGE_LABEL: Record<TimeRange, string> = { today: 'Today', yesterday: 'Yesterday', week: 'This week', month: 'Last 30 days' };
const PURPOSE_LABEL: Record<Purpose, string> = { production: 'Production', engineering: 'Engineering', training: 'Training', calibration: 'Calibration' };

/** Shown until the user saves or deletes a view; deleting them all keeps the list empty. */
export const SAMPLE_VIEWS: readonly SavedView[] = [
  { id: 'sample-model', name: 'OSX-150 · Last 30 days', range: 'month', purposes: ['production'], filters: { ...NO_FILTERS, switch_model: 'OSX-150' } },
  { id: 'sample-station', name: 'Station 2 · This week', range: 'week', purposes: ['production'], filters: { ...NO_FILTERS, station: 2 } },
  { id: 'sample-purposes', name: 'Production + Engineering · Last 30 days', range: 'month', purposes: ['production', 'engineering'], filters: NO_FILTERS },
];

let memoryViews: SavedView[] | null = null;
let latestOverviewView: OverviewView | null = null;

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

export function readSavedViews(): SavedView[] {
  if (memoryViews) return memoryViews;
  try {
    const raw = localStorage.getItem(SAVED_VIEWS_KEY);
    if (raw === null) return [...SAMPLE_VIEWS];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(withOperator).filter(isSavedView).slice(0, SAVED_VIEWS_LIMIT)
      .map(view => ({ ...view, purposes: normalizedPurposes(view.purposes) }));
  } catch {
    return [...SAMPLE_VIEWS];
  }
}

export function writeSavedViews(views: SavedView[]): void {
  try {
    localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views));
    memoryViews = null;
  } catch {
    // Storage unavailable (private window, blocked site data): keep the list for this page session only.
    memoryViews = views;
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function sameView(a: OverviewView, b: OverviewView): boolean {
  const purposesA = normalizedPurposes(a.purposes);
  const purposesB = normalizedPurposes(b.purposes);
  return a.range === b.range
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
  return [...parts, RANGE_LABEL[view.range]].join(' · ');
}

export function createSavedView(view: OverviewView): SavedView {
  const id = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return { id, name: viewName(view), range: view.range, purposes: normalizedPurposes(view.purposes), filters: { ...view.filters } };
}

export function onSavedViewsChange(listener: () => void): () => void {
  const storage = (event: StorageEvent) => { if (event.key === SAVED_VIEWS_KEY) listener(); };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(CHANGE_EVENT, listener); window.removeEventListener('storage', storage); };
}

/** Overview publishes its current range, purposes and filters so the sidebar can save or highlight them. */
export function publishOverviewView(view: OverviewView | null): void {
  latestOverviewView = view;
  window.dispatchEvent(new CustomEvent(CURRENT_EVENT));
}

export function currentOverviewView(): OverviewView | null {
  return latestOverviewView;
}

export function onOverviewViewChange(listener: () => void): () => void {
  window.addEventListener(CURRENT_EVENT, listener);
  return () => window.removeEventListener(CURRENT_EVENT, listener);
}

export function applySavedView(view: OverviewView): void {
  window.dispatchEvent(new CustomEvent<OverviewView>(APPLY_EVENT, { detail: { range: view.range, purposes: [...view.purposes], filters: { ...view.filters } } }));
}

export function onApplySavedView(listener: (view: OverviewView) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<OverviewView>).detail);
  window.addEventListener(APPLY_EVENT, handler);
  return () => window.removeEventListener(APPLY_EVENT, handler);
}
