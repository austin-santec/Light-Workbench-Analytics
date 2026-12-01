import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ScreenId } from '../../types';
import { liveUnitLink, NAV_ITEMS, unitLink } from '../../lib/routes';
import {
  applySavedView,
  createSavedView,
  onSavedViewsChange,
  pageViewStore,
  readSavedViews,
  sameView,
  SAVED_VIEWS_LIMIT,
  writeSavedViews,
  type OverviewView,
  type SavedView,
  type ViewScope,
} from '../../lib/savedViews';

const RECENT_UNITS_KEY = 'lwa-recent-live-units';
const UNIT_CONTEXT_EVENT = 'lwa-unit-context';

interface RecentLiveUnit { unitId: number; serial: string }

function readRecentUnits(): RecentLiveUnit[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RECENT_UNITS_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is RecentLiveUnit => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
      const keys = Object.keys(item).sort();
      const record = item as Record<string, unknown>;
      return keys.length === 2 && keys[0] === 'serial' && keys[1] === 'unitId'
        && Number.isSafeInteger(record.unitId) && (record.unitId as number) > 0
        && typeof record.serial === 'string' && record.serial.length > 0;
    }).slice(0, 5);
  } catch { return []; }
}

function NavigationIcon({ screen }: { screen: ScreenId }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round">
    {screen === 'overview' && <><rect x="3" y="3" width="7.5" height="9" rx="1.6" /><rect x="13.5" y="3" width="7.5" height="5" rx="1.6" /><rect x="3" y="15" width="7.5" height="6" rx="1.6" /><rect x="13.5" y="11" width="7.5" height="10" rx="1.6" /></>}
    {screen === 'failures' && <path d="M4 8h13l-3-3.2M20 16H7l3 3.2" />}
    {screen === 'unit' && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></>}
    {screen === 'queries' && <path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" />}
  </svg>;
}

const VIEW_COLORS = ['var(--o1)', 'var(--o3)', 'var(--o2)'];

function SavedViews({ scope }: { scope: ViewScope }) {
  const [views, setViews] = useState<SavedView[]>(() => readSavedViews(scope));
  const store = pageViewStore(scope);
  const current: OverviewView | null = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => onSavedViewsChange(scope, () => setViews(readSavedViews(scope))), [scope]);
  const alreadySaved = current !== null && views.some(view => sameView(view, current));
  const full = views.length >= SAVED_VIEWS_LIMIT;
  const save = () => { if (current && !alreadySaved && !full) writeSavedViews(scope, [...views, createSavedView(current)]); };
  const remove = (id: string) => writeSavedViews(scope, views.filter(view => view.id !== id));
  return <nav aria-label="Saved views" className="saved-views">
    <span className="navigation-heading">Saved views</span>
    {views.length === 0 && <span className="saved-views-empty">No saved views yet.</span>}
    {views.map((view, index) => <div key={view.id} className="saved-view-row">
      <button type="button" className="saved-view" aria-pressed={current !== null && sameView(view, current)} onClick={() => applySavedView(scope, view)} title={`Apply ${view.name}`}>
        <span style={{ background: VIEW_COLORS[index % VIEW_COLORS.length] }} aria-hidden="true" />{view.name}
      </button>
      <button type="button" className="saved-view-delete" aria-label={`Delete saved view ${view.name}`} title="Delete saved view" onClick={() => remove(view.id)}>×</button>
    </div>)}
    <button type="button" className="saved-view-save" onClick={save} disabled={current === null || alreadySaved || full}>
      {alreadySaved ? 'Current view is saved' : full ? `Limit of ${SAVED_VIEWS_LIMIT} views reached` : 'Save current view'}
    </button>
    <span className="saved-views-note">Range, run purposes and filters, kept in this browser.</span>
  </nav>;
}

export function DemoStatus() {
  return <div className="demo-status">
    <div className="demo-status-title"><span className="offline-dot" aria-hidden="true" />Development data sources</div>
    <div className="demo-status-detail">Demo fixtures always available<br />Live test-database panels:<br />connected, off, or backend not reachable</div>
    <span className="sample-badge">Demo + live panels</span>
  </div>;
}

export function Sidebar({ active }: { active?: ScreenId }) {
  const [liveUnits, setLiveUnits] = useState(false);
  const [recentUnits, setRecentUnits] = useState<RecentLiveUnit[]>(readRecentUnits);
  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<{ connected?: unknown }>).detail;
      if (typeof detail?.connected === 'boolean') setLiveUnits(detail.connected);
      setRecentUnits(readRecentUnits());
    };
    window.addEventListener(UNIT_CONTEXT_EVENT, update);
    return () => window.removeEventListener(UNIT_CONTEXT_EVENT, update);
  }, []);
  return <aside className="app-sidebar">
    <div className="app-brand">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#e60013" /><path d="M6 20.5h6.5L16 10l3.5 10.5H26" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <div><span>Light Workbench</span><small>Analytics</small></div>
    </div>
    <nav aria-label="Main" className="main-navigation">
      <span className="navigation-heading">Analyze</span>
      {NAV_ITEMS.map(item => <a key={item.id} href={`#${item.path}`} className="nav-a" aria-current={active === item.id ? 'page' : undefined}>
        <NavigationIcon screen={item.id} />{item.label}
      </a>)}
    </nav>
    {active === 'overview' && <SavedViews key="overview" scope="overview" />}
    {active === 'failures' && <SavedViews key="failures" scope="failures" />}
    {active === 'unit' && (liveUnits ? <nav aria-label="Recently viewed live units" className="example-units">
      <span className="navigation-heading">Recently viewed live units</span>
      {recentUnits.length === 0 && <span className="recent-units-empty">Open a unit to add it here.</span>}
      {recentUnits.map(item => <a key={item.unitId} href={liveUnitLink(item.unitId)} className="nav-a">{item.serial}<span style={{ background: 'var(--accent)' }} aria-hidden="true" /></a>)}
    </nav> : <nav aria-label="Example units" className="example-units">
      <span className="navigation-heading">Example units</span>
      {['DEMO-18793', 'DEMO-18801', 'DEMO-18761'].map((serial, i) => <a key={serial} href={unitLink(serial)} className="nav-a">{serial}<span style={{ background: i === 1 ? 'var(--o2)' : 'var(--o3)' }} aria-hidden="true" /></a>)}
    </nav>)}
    <DemoStatus />
  </aside>;
}
