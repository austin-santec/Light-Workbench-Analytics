import { useMemo, useRef, useState } from 'react';
import { flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { css } from '../lib/css';
import { Button } from './ui/button';
import { SegmentedControl } from './SegmentedControl';
import { liveUnitLink } from '../lib/routes';
import { formatDuration } from '../lib/presentation';
import type { RecentFinishedUnit, RecentFinishedUnitsConnectedResponse } from '../lib/api/recentFinishedUnits';
import type { RecentTestedUnit, RecentTestedUnitsConnectedResponse } from '../lib/api/recentTestedUnits';
import { PanelStatus } from './LiveStatus';
import type { LiveLoad } from '../lib/liveStatus';

export type RecentUnitsView = 'finished' | 'tested';

const VIEW_OPTIONS = [
  { value: 'finished', label: 'Finished' },
  { value: 'tested', label: 'Recently tested' },
] as const;

const TITLE: Record<RecentUnitsView, string> = { finished: 'Recently finished units', tested: 'Recently tested units' };
const HELP: Record<RecentUnitsView, string> = {
  finished: 'Newest first. Finished means passing, or failing with a current analysis that found no recovery; not a final manufacturing disposition. Local filters affect this table within the summary range/purpose.',
  tested: 'Every unit with a measurement saved in the summary range, finished or not, newest activity first. Status is the unit\'s current state; a run that has started but saved nothing yet does not appear. Local filters affect this table within the summary range/purpose.',
};

/** Pacific "Today 08:12" / "Yesterday 16:40" / "Nov 18 09:05". */
function formatWhen(value: string, extractedAt: string) {
  const date = new Date(value);
  const extracted = new Date(extractedAt);
  const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(date);
  const extractedKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(extracted);
  const prior = new Date(`${extractedKey}T12:00:00Z`);
  prior.setUTCDate(prior.getUTCDate() - 1);
  const priorKey = prior.toISOString().slice(0, 10);
  const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Los_Angeles' }).format(date);
  if (dateKey === extractedKey) return `Today ${time}`;
  if (dateKey === priorKey) return `Yesterday ${time}`;
  return `${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' }).format(date)} ${time}`;
}

type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'muted';
const TONE: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  info: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  warn: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  bad: { bg: 'var(--bad-bg)', fg: 'var(--bad-fg)' },
  muted: { bg: 'var(--panel2)', fg: 'var(--muted)' },
};

function Chip({ tone, label }: { tone: Tone; label: string }) {
  return <span className="result-chip" style={{ background: TONE[tone].bg, color: TONE[tone].fg }}><span aria-hidden="true">●</span>{label}</span>;
}

const RESULT: Record<RecentFinishedUnit['outcome'], { label: string; tone: Tone }> = {
  passed_no_replacement: { label: 'Passed, no replacement', tone: 'ok' },
  passed_after_replacement: { label: 'Passed after replacement', tone: 'info' },
  unrecoverable: { label: 'Unrecoverable', tone: 'bad' },
};

/** Current-state label for a recently tested unit; an open run wins over the saved status. */
function testedStatus(unit: RecentTestedUnit): { label: string; tone: Tone } {
  if (unit.run_in_progress) return { label: 'In progress', tone: 'info' };
  if (unit.finished_outcome === 'passed') return { label: 'Passed · finished', tone: 'ok' };
  if (unit.finished_outcome === 'unrecoverable') return { label: 'Unrecoverable · finished', tone: 'bad' };
  switch (unit.status) {
    case 'passing': return { label: 'Passing', tone: 'ok' };
    case 'failing_recovery_available': return { label: 'Failing · recovery available', tone: 'warn' };
    case 'failing_needs_analysis': return { label: 'Failing · needs analysis', tone: 'warn' };
    case 'failing_no_measured_recovery': return { label: 'Failing · no recovery measured', tone: 'bad' };
    case 'review_required': return { label: 'Review required', tone: 'warn' };
    case 'not_evaluated': return { label: 'Not evaluated', tone: 'muted' };
  }
}

type BaseUnit = Pick<RecentFinishedUnit, 'unit_id' | 'main_board_serial' | 'switch_model' | 'wavelength_mode' | 'channel_count' | 'station_number' | 'worst_il_db' | 'worst_il_wavelength_nm' | 'worst_il_over_limit'>;
type Row<T extends BaseUnit> = T & { configuration: string; station: string };

function baseColumns<T extends BaseUnit>(): ColumnDef<Row<T>>[] {
  return [
    { accessorKey: 'main_board_serial', header: 'Unit', cell: ({ row }) => <a className="lnk font-mono font-semibold" href={liveUnitLink(row.original.unit_id)}>{row.original.main_board_serial}</a> },
    { accessorKey: 'configuration', header: 'Configuration' },
    { accessorKey: 'station', header: 'Station' },
  ];
}

function worstColumn<T extends BaseUnit>(): ColumnDef<Row<T>> {
  return { id: 'worst', accessorFn: row => row.worst_il_db === null ? -Infinity : Number(row.worst_il_db), header: 'Worst IL', cell: ({ row }) => row.original.worst_il_db === null ? '—' : <span className="font-mono" style={{ color: row.original.worst_il_over_limit ? 'var(--bad-fg)' : undefined }} title={`${row.original.worst_il_wavelength_nm} nm${row.original.worst_il_over_limit ? ' · over saved limit' : ''}`}>{Number(row.original.worst_il_db).toFixed(2)} dB</span> };
}

function ViewToggle({ view, onViewChange }: { view: RecentUnitsView; onViewChange: (view: RecentUnitsView) => void }) {
  return <SegmentedControl label="Recent units view" options={VIEW_OPTIONS} value={view} onChange={onViewChange} />;
}

function Heading({ view, onViewChange, live }: { view: RecentUnitsView; onViewChange: (view: RecentUnitsView) => void; live: boolean }) {
  return <div style={css("display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap")}>
    <h2 id="recent-title">{TITLE[view]}</h2>
    {live && <span className="live-unit-badge">Live · test database</span>}
    <ViewToggle view={view} onViewChange={onViewChange} />
  </div>;
}

function UnitsTable<T extends BaseUnit>({ view, onViewChange, response, columns, emptyAll, emptyFiltered }: {
  view: RecentUnitsView; onViewChange: (view: RecentUnitsView) => void;
  response: { units: T[]; truncated: boolean; incomplete: boolean };
  columns: ColumnDef<Row<T>>[]; emptyAll: string; emptyFiltered: string;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [model, setModel] = useState('all');
  const [station, setStation] = useState('all');
  const [sorting, setSorting] = useState<SortingState>([]);
  const models = useMemo(() => [...new Set(response.units.map(unit => unit.switch_model))].sort(), [response.units]);
  const stations = useMemo(() => [...new Set(response.units.map(unit => unit.station_number).filter((value): value is number => value !== null))].sort((a, b) => a - b), [response.units]);
  const rows = useMemo<Row<T>[]>(() => response.units.map(unit => ({
    ...unit,
    configuration: `${unit.switch_model} · ${unit.wavelength_mode} · ${unit.channel_count ?? '—'}`,
    station: unit.station_number === null ? '—' : `St ${unit.station_number}`,
  })).filter(row => (model === 'all' || row.switch_model === model) && (station === 'all' || String(row.station_number) === station)), [model, response.units, station]);
  const table = useReactTable({
    data: rows, columns, state: { globalFilter: search, sorting },
    onGlobalFilterChange: setSearch, onSortingChange: setSorting,
    globalFilterFn: (row, _columnId, value: string) => row.original.main_board_serial.toLowerCase().includes(value.trim().toLowerCase()),
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(),
  });
  const reset = () => { setSearch(''); setModel('all'); setStation('all'); setSorting([]); searchInput.current?.focus(); };
  const count = table.getRowModel().rows.length;
  return <section className="recent-activity" aria-labelledby="recent-title">
    <div className="activity-heading">
      <div>
        <Heading view={view} onViewChange={onViewChange} live />
        <p id="activity-help">{HELP[view]}</p>
      </div>
      <label className="activity-search">Find a unit<input ref={searchInput} type="search" aria-describedby="activity-help" placeholder="Find serial" value={search} onChange={event => setSearch(event.target.value)} /></label>
    </div>
    <div className="activity-filters">
      <label>Activity model <select value={model} aria-describedby="activity-help" onChange={event => setModel(event.target.value)}><option value="all">All models</option>{models.map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Activity station <select value={station} aria-describedby="activity-help" onChange={event => setStation(event.target.value)}><option value="all">All stations</option>{stations.map(value => <option key={value} value={value}>St {value}</option>)}</select></label>
      {(search || model !== 'all' || station !== 'all' || sorting.length > 0) && <Button variant="outline" size="sm" onClick={reset}>Reset activity filters</Button>}
      <span role="status">{count} {count === 1 ? 'unit' : 'units'}</span>
    </div>
    <div className="table-scroll" role="region" aria-label="Recent activity table, scroll horizontally on narrow screens" tabIndex={0}>
      <table aria-label={TITLE[view]}><caption className="sr-only">{view === 'finished' ? 'Finished units' : 'Recently tested units'} from the connected test database. Column buttons sort the visible results.</caption>
        <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>{group.headers.map(header => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === 'asc' ? 'ascending' : header.column.getIsSorted() === 'desc' ? 'descending' : undefined}>{header.column.getCanSort() ? <button onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === 'asc' ? ' ↑' : header.column.getIsSorted() === 'desc' ? ' ↓' : ''}</button> : flexRender(header.column.columnDef.header, header.getContext())}</th>)}</tr>)}</thead>
        <tbody>{table.getRowModel().rows.map(row => <tr key={row.original.unit_id}>{row.getVisibleCells().map(cell => <td key={cell.id} style={css('font-variant-numeric:tabular-nums')}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody>
      </table>
      {count === 0 && <p className="empty-state" role="status">{response.units.length === 0 ? emptyAll : emptyFiltered}</p>}
    </div>
    {(response.truncated || response.incomplete) && <div style={css("display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:11.5px;color:var(--warn-fg)")}>{response.truncated && <span>Showing the newest 100 units.</span>}{response.incomplete && <span>Bounded cohort is incomplete.</span>}</div>}
  </section>;
}

function FinishedTable({ response, onViewChange }: { response: RecentFinishedUnitsConnectedResponse; onViewChange: (view: RecentUnitsView) => void }) {
  const columns = useMemo<ColumnDef<Row<RecentFinishedUnit>>[]>(() => [
    ...baseColumns<RecentFinishedUnit>(),
    { id: 'finished', accessorFn: row => Date.parse(row.finished_at_utc), header: 'Finished', cell: ({ row }) => formatWhen(row.original.finished_at_utc, response.extracted_at_utc) },
    { id: 'duration', accessorFn: row => row.total_ms ?? -1, header: 'Duration', cell: ({ row }) => row.original.total_ms === null ? <span title="No known duration">—</span> : formatDuration(row.original.total_ms / 1000) },
    { id: 'failed', accessorFn: row => row.failed_channels ?? -1, header: 'Failed', cell: ({ row }) => row.original.failed_unknown ? <span title="Unknown criteria">—</span> : row.original.failed_channels },
    { accessorKey: 'replaced_channels', header: 'Replaced' },
    worstColumn<RecentFinishedUnit>(),
    { accessorKey: 'outcome', header: 'Result', cell: ({ row }) => <Chip {...RESULT[row.original.outcome]} /> },
  ], [response.extracted_at_utc]);
  return <UnitsTable view="finished" onViewChange={onViewChange} response={response} columns={columns} emptyAll="No finished units in this range." emptyFiltered="No finished units match these filters." />;
}

function TestedTable({ response, onViewChange }: { response: RecentTestedUnitsConnectedResponse; onViewChange: (view: RecentUnitsView) => void }) {
  const columns = useMemo<ColumnDef<Row<RecentTestedUnit>>[]>(() => [
    ...baseColumns<RecentTestedUnit>(),
    { id: 'last_run', accessorFn: row => Date.parse(row.latest_run_ended_at_utc ?? row.last_activity_utc), header: 'Last run', cell: ({ row }) => row.original.latest_run_ended_at_utc === null
      ? <span title={`Started ${formatWhen(row.original.latest_run_started_at_utc, response.extracted_at_utc)}`}>In progress</span>
      : <span title={`Started ${formatWhen(row.original.latest_run_started_at_utc, response.extracted_at_utc)}`}>{formatWhen(row.original.latest_run_ended_at_utc, response.extracted_at_utc)}</span> },
    { accessorKey: 'qualifying_run_count', header: 'Runs' },
    { id: 'status', accessorFn: row => testedStatus(row).label, header: 'Status', cell: ({ row }) => <span style={css('display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap')}>
      <Chip {...testedStatus(row.original)} />
      {row.original.too_good_channels > 0 && <span style={css('font-size:11.5px;color:var(--warn-fg);white-space:nowrap')} title="Readings below the saved too-good limit. A verify reminder only; it does not affect the status.">{row.original.too_good_channels} too good · verify</span>}
    </span> },
    { accessorKey: 'failing_channels', header: 'Failing', cell: ({ row }) => <span title="Channels failing now">{row.original.failing_channels}</span> },
    worstColumn<RecentTestedUnit>(),
  ], [response.extracted_at_utc]);
  return <UnitsTable view="tested" onViewChange={onViewChange} response={response} columns={columns} emptyAll="No units tested in this range." emptyFiltered="No tested units match these filters." />;
}

export function RecentActivity({ view, onViewChange, finished, tested }: {
  view: RecentUnitsView; onViewChange: (view: RecentUnitsView) => void;
  finished: LiveLoad<RecentFinishedUnitsConnectedResponse>; tested: LiveLoad<RecentTestedUnitsConnectedResponse>;
}) {
  const state = view === 'finished' ? finished : tested;
  if (state.kind === 'connected') {
    return view === 'finished' && finished.kind === 'connected'
      ? <FinishedTable key="finished" response={finished.data} onViewChange={onViewChange} />
      : tested.kind === 'connected' ? <TestedTable key="tested" response={tested.data} onViewChange={onViewChange} /> : null;
  }
  return <section className="recent-activity" aria-labelledby="recent-title">
    <div className="activity-heading"><div><Heading view={view} onViewChange={onViewChange} live={false} /></div></div>
    <PanelStatus state={state} />
  </section>;
}
