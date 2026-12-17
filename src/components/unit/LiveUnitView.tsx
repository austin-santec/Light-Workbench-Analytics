import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadAssignmentHardware,
  loadRunChannels,
  loadUnitDetail,
  searchUnits,
  UnitLookupClientError,
  type AssignmentHardwareConnectedResponse,
  type ChannelAttempt,
  type Classification,
  type ReplacementAnalysisItem,
  type RunChannelsConnectedResponse,
  type UnitAssignment,
  type UnitDetailConnectedResponse,
  type UnitRun,
  type UnitSearchConnectedResponse,
  type RunLimits,
} from '../../lib/api/unitLookup';
import type { UnitHashRoute } from '../../lib/routes';
import type { Choice, LiveWavelength, Purpose } from '../../types';
import { latestMapRuns, mergeLatestReadings, withoutStalePorts, type LatestReadings, type LatestSource } from '../../lib/latestReadings';
import { SegmentedControl } from '../SegmentedControl';
import { applyTrialLimits, classifyWithLimits, countCurrent, failingChannels, trialLimitProblem, warningOrFailingChannels, trialRunLimits, type TrialLimitValues } from '../../lib/trialLimits';
import { TrialLimits, type LimitMode } from './TrialLimits';

const TRIAL_LIMITS_KEY = 'lwa-unit-trial-limits';

function storedTrialLimits(): TrialLimitValues | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(TRIAL_LIMITS_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const { warning_above_db: warning, fail_above_db: fail } = value as Record<string, unknown>;
    if (typeof fail !== 'number' || !Number.isFinite(fail)) return null;
    if (warning !== null && (typeof warning !== 'number' || !Number.isFinite(warning))) return null;
    return { warning_above_db: warning, fail_above_db: fail };
  } catch { return null; }
}

type AsyncState<T> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; data: T }
  | { kind: 'not_found' }
  | { kind: 'failed'; message: string };

interface KeyedState<T> { key: number | null; state: AsyncState<T> }

interface LiveUnitViewProps {
  route: UnitHashRoute;
  onNavigate: (unitId: number | null, runId: number | null, mode?: 'push' | 'replace') => void;
}

interface RecentLiveUnit { unitId: number; serial: string }

function rememberLiveUnit(unitId: number, serial: string): void {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem('lwa-recent-live-units') ?? '[]');
    const recent = Array.isArray(parsed) ? parsed.filter((item): item is RecentLiveUnit => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
      const record = item as Record<string, unknown>;
      return Number.isSafeInteger(record.unitId) && (record.unitId as number) > 0 && typeof record.serial === 'string' && record.serial.length > 0;
    }) : [];
    localStorage.setItem('lwa-recent-live-units', JSON.stringify([{ unitId, serial }, ...recent.filter(item => item.unitId !== unitId)].slice(0, 5)));
    window.dispatchEvent(new CustomEvent('lwa-unit-context', { detail: { connected: true } }));
  } catch { /* Recent-unit history is optional. */ }
}

const purposeLabels: Record<Purpose, string> = {
  production: 'production', engineering: 'engineering', training: 'training', calibration: 'calibration',
};
const classificationLabels: Record<Classification, string> = {
  pass: 'Pass', warning: 'Warning', fail: 'Fail', too_good: 'Too good', unknown: 'Unknown',
};

function LiveBadge() {
  return <span className="live-unit-badge">Live · test database</span>;
}

function localDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function localTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(value));
}

function Time({ value, compact = false }: { value: string; compact?: boolean }) {
  return <time dateTime={value} title={`${value} (UTC)`}>{compact ? localTime(value) : localDate(value)}</time>;
}

function formatSeconds(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${String(seconds).padStart(2, '0')}s`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

function humanize(value: string): string {
  return value.replace(/^fail_/, '').replaceAll('_', ' ');
}

function savedAnalysisLabel(value: string): string {
  return value === 'fail_no_viable_recovery' ? 'no viable recovery' : humanize(value);
}

/** A run in the most-recent map could not be read; its message is fixed text, safe to show. */
class LatestLoadError extends Error {}

function requestFailure(error: unknown): string {
  if (error instanceof UnitLookupClientError) {
    if (error.kind === 'database') return `Database check failed (${error.code ?? 'reporting_error'}).`;
    if (error.kind === 'invalid_response') return 'The live response was not recognized.';
    if (error.kind === 'request_failed') return 'The live request could not be completed.';
  }
  return 'Backend not reachable on 127.0.0.1:8000.';
}

function StateMessage({ state, empty }: { state: AsyncState<unknown>; empty?: string }) {
  if (state.kind === 'loading') return <div className="live-unit-state" role="status">Loading live test-database data…</div>;
  if (state.kind === 'failed') return <div className="live-unit-state" role="status">{state.message}</div>;
  if (state.kind === 'not_found') return <div className="live-unit-state" role="status">Not found.</div>;
  if (state.kind === 'idle' && empty) return <div className="live-unit-state">{empty}</div>;
  return null;
}

function Panel({ title, detail, children, className = '' }: { title: string; detail?: string; children: React.ReactNode; className?: string }) {
  return <section className={`live-unit-panel ${className}`}>
    <div className="live-unit-panel-heading">
      <div><LiveBadge /><h2>{title}</h2>{detail && <p>{detail}</p>}</div>
    </div>
    {children}
  </section>;
}

function SearchResults({ state, runnable, onOpen }: { state: AsyncState<UnitSearchConnectedResponse>; runnable: boolean; onOpen: (unitId: number) => void }) {
  if (!runnable) return null;
  if (state.kind !== 'ready') return <StateMessage state={state} />;
  if (state.data.items.length === 0) return <div className="live-unit-state" role="status">No units match.</div>;
  return <div className="live-unit-search-results" role="list" aria-label="Matching live units">
    {state.data.items.map(item => <button type="button" role="listitem" key={item.unit_id} onClick={() => onOpen(item.unit_id)}>
      <span><strong>{item.main_board_serial}</strong><small>{item.part_number ?? 'Part —'} · {item.unit_model ?? 'Model —'}</small></span>
      <span><strong>{item.current_switch_serial ?? 'Switch —'}</strong><small>{item.current_switch_model ?? 'Model —'}</small></span>
      <span><strong>{item.last_run_started_at_utc ? <Time value={item.last_run_started_at_utc} /> : 'No runs'}</strong><small>{item.run_count} {item.run_count === 1 ? 'run' : 'runs'}</small></span>
    </button>)}
    {state.data.has_more && <p role="status">More than 20 matches; refine your search.</p>}
  </div>;
}

const VISIBLE_RUNS = 3;

function RunSelector({ detail, selectedRun, onSelect }: { detail: UnitDetailConnectedResponse; selectedRun: UnitRun | null; onSelect: (runId: number) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  // Show three runs at a time: cap the list at the bottom of the third row (rows grow when text wraps), then scroll.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const fit = () => {
      const rows = list.querySelectorAll<HTMLElement>(':scope > button');
      if (rows.length <= VISIBLE_RUNS) { list.style.maxHeight = ''; return; }
      // The list is the rows' offset parent (position: relative), so offsetTop is measured from its top.
      list.style.maxHeight = `${rows[VISIBLE_RUNS - 1].offsetTop + rows[VISIBLE_RUNS - 1].offsetHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(list);
    return () => observer.disconnect();
  }, [detail.runs]);
  // Keep the selected run in view inside the list without moving the page.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop;
  }, [selectedRun]);
  return <Panel title="Runs" detail={`Newest first · ${detail.runs.length > VISIBLE_RUNS ? `${detail.runs.length} runs, scroll for more · ` : ''}select a run to update all run-scoped evidence.`}>
    {detail.runs.length === 0 ? <div className="live-unit-state">This unit has no runs.</div> : <div ref={listRef} className="live-unit-run-list" role="list" aria-label="Unit runs">
      {detail.runs.map(run => <button type="button" role="listitem" key={run.run_id} aria-current={selectedRun?.run_id === run.run_id ? 'true' : undefined} onClick={() => onSelect(run.run_id)}>
        <span><strong>Run {run.run_number}</strong><small><Time value={run.run_started_at_utc} /></small></span>
        <span><strong>{humanize(run.run_purpose)}</strong><small>{humanize(run.completion_status)}</small></span>
        <span><strong>{humanize(run.analysis_status)}{run.void_info ? ' · voided' : ''}</strong><small>{humanize(run.timing.quality)}</small></span>
        <span><strong>{run.counts.failing_channels ?? '—'} fail · {run.counts.warning_channels ?? '—'} warn</strong><small>{run.void_info?.reason ?? (run.superseded_by_run_id ? `Superseded by run ID ${run.superseded_by_run_id}` : 'Current recorded state')}</small></span>
      </button>)}
    </div>}
    {detail.has_more && <p className="live-unit-warning" role="status">The 200-run cap was reached; older runs are not shown.</p>}
  </Panel>;
}

function HeaderCard({ detail, selectedRun, hardware }: { detail: UnitDetailConnectedResponse; selectedRun: UnitRun | null; hardware: AsyncState<AssignmentHardwareConnectedResponse> }) {
  const activeAssignment = detail.assignments.find(assignment => assignment.removed_at_utc === null) ?? null;
  const counts = Object.fromEntries((['production', 'engineering', 'training', 'calibration'] as Purpose[]).map(purpose => [purpose, detail.runs.filter(run => run.run_purpose === purpose).length])) as Record<Purpose, number>;
  const latestAnalysis = hardware.kind === 'ready' ? hardware.data.analyses[0] ?? null : null;
  return <section className="live-unit-header">
    <div className="live-unit-header-top">
      <div><LiveBadge /><h1>{detail.unit.main_board_serial}</h1><p>{detail.unit.part_number ?? 'Part number —'} · {detail.unit.unit_model ?? 'Model —'} · {detail.unit.front_panel_channel_count ?? '—'} front-panel channels</p></div>
    </div>
    {latestAnalysis && <div className="live-unit-analysis-note"><strong>Saved analysis: {savedAnalysisLabel(latestAnalysis.result_status)}</strong><span>This is historical analysis evidence, not a final manufacturing disposition.</span></div>}
    <dl className="live-unit-summary">
      <div><dt>Active switch</dt><dd>{activeAssignment?.switch_serial ?? '—'} · {activeAssignment?.switch_model ?? '—'} · firmware {activeAssignment?.firmware_version ?? '—'}</dd></div>
      <div><dt>Switch CLI firmware</dt><dd>{activeAssignment ? cliFirmwareSummary(activeAssignment) : '—'}</dd></div>
      <div><dt>Runs by purpose</dt><dd>{(['production', 'engineering', 'training', 'calibration'] as Purpose[]).map(purpose => `${counts[purpose]} ${purposeLabels[purpose]}`).join(' · ')}</dd></div>
      <div><dt>Selected run</dt><dd>{selectedRun ? `Run ${selectedRun.run_number} · ${humanize(selectedRun.completion_status)} · ${humanize(selectedRun.analysis_status)}` : '—'}</dd></div>
      <div><dt>Station / tester</dt><dd>{selectedRun ? `${selectedRun.station_number === null ? 'Station —' : `Station ${selectedRun.station_number}`} · ${selectedRun.tested_by}` : '—'}</dd></div>
      <div><dt>Timing</dt><dd>{selectedRun ? `${formatSeconds(selectedRun.timing.elapsed_seconds)} elapsed · ${formatSeconds(selectedRun.timing.active_seconds)} active · ${humanize(selectedRun.timing.quality)}` : '—'}</dd></div>
      <div><dt>Limits used</dt><dd>{selectedRun?.limits ? `too good < ${selectedRun.limits.too_good_below_db.toFixed(2)} · ${selectedRun.limits.warning_enabled && selectedRun.limits.warning_above_db !== null ? `warn > ${selectedRun.limits.warning_above_db.toFixed(2)} · ` : ''}fail > ${selectedRun.limits.fail_above_db.toFixed(2)} dB` : '—'}</dd></div>
      <div><dt>Run window</dt><dd>{selectedRun ? <><Time value={selectedRun.run_started_at_utc} /> → {selectedRun.run_ended_at_utc ? <Time value={selectedRun.run_ended_at_utc} /> : 'open'}</> : '—'}</dd></div>
      <div><dt>Assignment history</dt><dd>{detail.assignments.length}{detail.assignments_incomplete ? '+' : ''} recorded assignment{detail.assignments.length === 1 ? '' : 's'}</dd></div>
    </dl>
  </section>;
}

function cliFirmwareSummary(assignment: UnitAssignment): string {
  if (assignment.cli_firmware_status === 'not_recorded' || assignment.cli_firmware === null) return assignment.cli_firmware_status === 'invalid' ? 'Saved value could not be read' : 'Not recorded';
  const firmware = assignment.cli_firmware;
  return [firmware.version, firmware.firmware_type, firmware.build_date ? `built ${firmware.build_date}` : null].filter(Boolean).join(' · ');
}

/** One row per assigned switch (active first): the latest successful `fw` reading saved on that switch. */
function SwitchFirmware({ detail }: { detail: UnitDetailConnectedResponse }) {
  const assignments = [...detail.assignments].sort((a, b) => Number(a.removed_at_utc !== null) - Number(b.removed_at_utc !== null));
  return <Panel title="Switch firmware" detail="Latest successful CLI fw reading saved on each switch. It belongs to the switch, so a switch moved between units keeps its value." className="switch-firmware">
    {assignments.length === 0 ? <div className="live-unit-state">No switch assignments recorded.</div> : <div className="switch-firmware-list">
      {assignments.map(assignment => {
        const firmware = assignment.cli_firmware;
        return <article key={assignment.assignment_id} aria-label={`Firmware for switch ${assignment.switch_serial}`}>
          <header><strong>{assignment.switch_serial}</strong><span>{assignment.switch_model} · {assignment.removed_at_utc === null ? 'active' : 'removed'}</span></header>
          {firmware === null ? <p className="switch-firmware-missing">{assignment.cli_firmware_status === 'invalid' ? 'A value is saved but could not be read as a valid fw reading.' : 'No CLI firmware recorded for this switch.'}</p> : <>
            <dl>
              <div><dt>Version</dt><dd><code>{firmware.version}</code></dd></div>
              <div><dt>Firmware type</dt><dd>{firmware.firmware_type ?? '—'}</dd></div>
              <div><dt>Build date</dt><dd>{firmware.build_date ?? '—'}</dd></div>
              <div><dt>Built by</dt><dd>{firmware.built_by ?? '—'}</dd></div>
              <div className="switch-firmware-hash"><dt>Build hash</dt><dd><code>{firmware.build_hash ?? '—'}</code></dd></div>
              <div><dt>Collected</dt><dd><Time value={firmware.queried_at_utc} /></dd></div>
            </dl>
            <details><summary>Original fw response</summary><pre>{firmware.raw_text}</pre></details>
          </>}
        </article>;
      })}
    </div>}
    {detail.assignments_incomplete && <p className="live-unit-warning" role="status">The 500-assignment cap was reached; older switches are not shown.</p>}
  </Panel>;
}

interface TimelineEvent { at: string; title: string; text: string; color: string }

function Timeline({ detail, hardware }: { detail: UnitDetailConnectedResponse; hardware: AsyncState<AssignmentHardwareConnectedResponse> }) {
  const events = useMemo(() => {
    const items: TimelineEvent[] = [];
    for (const assignment of detail.assignments) {
      items.push({ at: assignment.installed_at_utc, title: 'Assignment installed', text: `${assignment.switch_serial} installed by ${assignment.installed_by}.`, color: 'var(--info-fg)' });
      if (assignment.removed_at_utc) items.push({ at: assignment.removed_at_utc, title: 'Assignment removed', text: `${assignment.switch_serial} removed by ${assignment.removed_by ?? '—'}${assignment.removal_reason ? ` · ${assignment.removal_reason}` : ''}.`, color: 'var(--muted)' });
    }
    for (const run of detail.runs) {
      items.push({ at: run.run_started_at_utc, title: `Run ${run.run_number} started`, text: `${humanize(run.run_purpose)} · ${run.station_number === null ? 'station —' : `Station ${run.station_number}`} · ${run.tested_by}.`, color: 'var(--line)' });
      if (run.run_ended_at_utc) items.push({ at: run.run_ended_at_utc, title: `Run ${run.run_number} ended`, text: `${humanize(run.completion_status)} · ${humanize(run.analysis_status)}.`, color: run.completion_status === 'failed' ? 'var(--bad-fg)' : 'var(--ok-fg)' });
    }
    if (hardware.kind === 'ready') {
      for (const replacement of hardware.data.replacements) items.push({ at: replacement.replaced_at_utc, title: `Channel ${replacement.logical_channel} replaced`, text: `Port ${replacement.previous_physical_port} → ${replacement.replacement_physical_port} · ${replacement.reason} · ${replacement.replaced_by}.`, color: 'var(--accent)' });
      for (const analysis of hardware.data.analyses) items.push({ at: analysis.analyzed_at_utc, title: 'Saved analysis', text: `${savedAnalysisLabel(analysis.result_status)} · ${analysis.analyzed_by}.`, color: 'var(--warn-fg)' });
    }
    return items.sort((first, second) => Date.parse(first.at) - Date.parse(second.at));
  }, [detail, hardware]);
  return <Panel title="What happened" detail="Recorded starts, ends, assignment changes, replacements and saved analyses in time order.">
    {hardware.kind === 'failed' && <p className="live-unit-warning">Assignment events are unavailable: {hardware.message}</p>}
    <ol className="live-unit-timeline">
      {events.map((event, index) => <li key={`${event.at}-${event.title}-${index}`} style={{ borderTopColor: event.color }}>
        <span><Time value={event.at} /></span><strong>{event.title}</strong><p>{event.text}</p>
      </li>)}
    </ol>
  </Panel>;
}

function classificationColor(classification: Classification): string {
  if (classification === 'fail') return 'var(--bad-fg)';
  if (classification === 'warning') return 'var(--warn-fg)';
  if (classification === 'too_good') return 'var(--info-fg)';
  if (classification === 'pass') return 'var(--ok-fg)';
  return 'var(--muted)';
}

// Insertion loss chart geometry, in CSS pixels (no scaling, so text stays crisp when zoomed).
const LOSS_AXIS_WIDTH = 50;
const LOSS_MIN_FIT_WIDTH = 670;
const LOSS_LABEL_GAP = 24;
const LOSS_LABEL_STRIDES = [1, 2, 5, 10, 20, 50, 100];
type LossZoom = 1 | 2 | 4 | 8;
const LOSS_ZOOMS: { value: LossZoom; label: string }[] = [{ value: 1, label: 'Fit' }, { value: 2, label: '2×' }, { value: 4, label: '4×' }, { value: 8, label: '8×' }];
// Above this many channels the chart offers zoom.
const LOSS_ZOOM_FROM = 48;

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(node.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** `runOf` is set in Most recent mode, where bars come from several runs. */
function LossChart({ run, channels, runOf }: { run: UnitRun; channels: RunChannelsConnectedResponse; runOf?: Map<number, number> }) {
  const current = channels.logical_channels.filter(item => item.is_current).sort((a, b) => (a.logical_channel ?? 0) - (b.logical_channel ?? 0));
  const [wavelength, setWavelength] = useState<LiveWavelength>('both');
  const [zoom, setZoom] = useState<LossZoom>(1);
  const [hovered, setHovered] = useState<number | null>(null);
  const [frameRef, frameWidth] = useElementWidth<HTMLDivElement>();
  if (current.length === 0) return <div className="live-unit-state">This run has no current logical-channel measurements.</div>;
  const firstNm = current[0].wavelength_1_nm;
  const secondNm = current[0].wavelength_2_nm;
  const limits = run.limits;
  const values = current.flatMap(item => [item.wavelength_1_il_db, item.wavelength_2_il_db]);
  if (limits) values.push(limits.too_good_below_db, limits.fail_above_db, ...(limits.warning_above_db === null ? [] : [limits.warning_above_db]));
  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  const padding = Math.max((maximum - minimum) * .15, .2);
  // Losses are nonnegative, so padding never pushes the axis below 0 when no value is negative.
  minimum = Math.floor((minimum - padding) * 2) / 2;
  if (values.every(value => value >= 0)) minimum = Math.max(0, minimum);
  maximum = Math.ceil((maximum + padding) * 2) / 2;
  if (maximum <= minimum) maximum = minimum + 1;
  const y = (value: number) => 214 - (value - minimum) / (maximum - minimum) * 196;
  const zoomable = current.length > LOSS_ZOOM_FROM;
  const effectiveZoom = zoomable ? zoom : 1;
  const plotWidth = Math.round(Math.max(LOSS_MIN_FIT_WIDTH, (frameWidth || 1000) - LOSS_AXIS_WIDTH - 2) * effectiveZoom);
  const step = (plotWidth - 16) / current.length;
  const center = (index: number) => 8 + index * step + step / 2;
  const barWidth = Math.max(1, Math.min(6, step * .36));
  const barGap = Math.min(1, step * .06);
  const stride = LOSS_LABEL_STRIDES.find(value => value * step >= LOSS_LABEL_GAP) ?? 100;
  const ticks = Array.from({ length: 5 }, (_, index) => minimum + (maximum - minimum) * index / 4);
  const rule = current.find(item => item.classification_rule)?.classification_rule ?? 'Unknown, invalid or missing run limit snapshot';
  const description = `Insertion loss for ${current.length} current logical channels ${runOf ? 'with their newest reading across runs' : `in run ${run.run_number}`}. Bars are colored by classification. ${limits ? `Reference limits are too good below ${limits.too_good_below_db.toFixed(2)} and fail above ${limits.fail_above_db.toFixed(2)} dB.` : 'The saved limits could not be validated.'}`;
  const hoveredItem = hovered === null ? null : current[hovered] ?? null;
  const readingText = (item: ChannelAttempt) => `Channel ${item.logical_channel} · ${item.wavelength_1_nm} nm ${item.wavelength_1_il_db.toFixed(4)} dB · ${item.wavelength_2_nm} nm ${item.wavelength_2_il_db.toFixed(4)} dB · ${classificationLabels[item.classification ?? 'unknown']} · port p${item.physical_port}${runOf ? ` · run ${runOf.get(item.measurement_id) ?? '—'}` : ''}`;
  const showLabel = (index: number) => {
    if (hovered !== null) {
      if (index === hovered) return true;
      if (Math.abs(index - hovered) * step < LOSS_LABEL_GAP) return false;
    }
    const channel = current[index].logical_channel ?? 0;
    // Channel 1 is labeled only when it does not crowd the first multiple of the stride.
    return stride === 1 || channel % stride === 0 || (channel === 1 && (stride - 1) * step >= LOSS_LABEL_GAP);
  };
  return <>
    <div className="live-unit-chart-controls">
      <div className="live-unit-legend">
        {(['pass', 'warning', 'fail', 'too_good', 'unknown'] as Classification[]).map(item => <span key={item}><i style={{ background: classificationColor(item) }} />{classificationLabels[item]}</span>)}
      </div>
      <div className="live-unit-chart-buttons">
        {zoomable && <SegmentedControl label="Chart zoom" value={zoom} onChange={setZoom} options={LOSS_ZOOMS} describedBy="live-loss-zoom-note" />}
        <SegmentedControl label="Wavelength" value={wavelength} onChange={setWavelength} options={[
          { value: 'both', label: 'Both' }, { value: 'first', label: `${firstNm} nm` }, { value: 'second', label: `${secondNm} nm` },
        ]} describedBy="live-wavelength-scope" />
      </div>
    </div>
    {!limits && <p className="live-unit-warning" role="status">This run's saved limits could not be validated; reference lines are omitted.</p>}
    {limits && <div className="live-limit-legend" aria-label="Run limit reference lines">
      <span><i className="too-good-line" />Too good below {limits.too_good_below_db.toFixed(2)} dB</span>
      {limits.warning_enabled && limits.warning_above_db !== null && <span><i className="warning-line" />Warning above {limits.warning_above_db.toFixed(2)} dB</span>}
      <span><i className="fail-line" />Fail above {limits.fail_above_db.toFixed(2)} dB</span>
    </div>}
    <p id="live-wavelength-scope" className="preview-note">Wavelength selection highlights this chart only; the channel map has its own wavelength setting and tables keep both readings.{zoomable && <span id="live-loss-zoom-note"> Zoom in to read individual channels, then scroll sideways.</span>}</p>
    <p className="live-loss-readout" data-testid="live-loss-readout">{hoveredItem ? readingText(hoveredItem) : 'Hover over a bar to see its channel and both readings.'}</p>
    <div className="live-loss-frame" ref={frameRef}>
      <svg className="live-loss-axis" width={LOSS_AXIS_WIDTH} height="250" viewBox={`0 0 ${LOSS_AXIS_WIDTH} 250`} aria-hidden="true">
        {ticks.map(tick => <text key={tick} x="43" y={y(tick) + 4} className="live-chart-axis">{tick.toFixed(2)}</text>)}
        <text x="14" y="116" className="live-chart-axis" transform="rotate(-90 14 116)">insertion loss (dB)</text>
      </svg>
      <div className="live-unit-chart-scroll" tabIndex={0} role="region" aria-label={zoomable ? 'Insertion loss chart, zoom and scroll horizontally to read each channel' : 'Insertion loss chart, scroll horizontally on narrow screens'}>
        <svg width={plotWidth} height="250" viewBox={`0 0 ${plotWidth} 250`} role="img" aria-label={description} onMouseLeave={() => setHovered(null)}>
          <title>{description}</title>
          {ticks.map(tick => <line key={tick} x1="0" x2={plotWidth} y1={y(tick)} y2={y(tick)} className="live-chart-grid" />)}
          {limits && <>
            <line x1="0" x2={plotWidth} y1={y(limits.too_good_below_db)} y2={y(limits.too_good_below_db)} className="live-chart-too-good"><title>Too-good below {limits.too_good_below_db.toFixed(4)} dB</title></line>
            {limits.warning_enabled && limits.warning_above_db !== null && <line x1="0" x2={plotWidth} y1={y(limits.warning_above_db)} y2={y(limits.warning_above_db)} className="live-chart-warning"><title>Warning above {limits.warning_above_db.toFixed(4)} dB</title></line>}
            <line x1="0" x2={plotWidth} y1={y(limits.fail_above_db)} y2={y(limits.fail_above_db)} className="live-chart-fail"><title>Fail above {limits.fail_above_db.toFixed(4)} dB</title></line>
          </>}
          {hovered !== null && <rect x={center(hovered) - step / 2} y="10" width={step} height="226" className="live-chart-hover" />}
          {current.map((item, index) => {
            const middle = center(index);
            const color = classificationColor(item.classification ?? 'unknown');
            return <g key={item.measurement_id}>
              <rect x={middle - barWidth - barGap / 2} y={y(item.wavelength_1_il_db)} width={barWidth} height={214 - y(item.wavelength_1_il_db)} rx={Math.min(1.5, barWidth / 3)} fill={color} opacity={wavelength === 'second' ? .16 : 1} />
              <rect x={middle + barGap / 2} y={y(item.wavelength_2_il_db)} width={barWidth} height={214 - y(item.wavelength_2_il_db)} rx={Math.min(1.5, barWidth / 3)} fill={color} opacity={wavelength === 'first' ? .16 : .72} />
              {showLabel(index) && <text x={middle} y="232" className={`live-chart-channel${index === hovered ? ' is-hovered' : ''}`}>{item.logical_channel}</text>}
            </g>;
          })}
          {/* Full-height hover targets, one per channel, on top of the bars. */}
          {current.map((item, index) => <rect key={`hit-${item.measurement_id}`} data-channel={item.logical_channel ?? undefined} x={center(index) - step / 2} y="10" width={step} height="226" className="live-chart-hit" onMouseEnter={() => setHovered(index)}>
            <title>{readingText(item)}</title>
          </rect>)}
          <text x={plotWidth / 2} y="248" className="live-chart-label">logical channel</text>
        </svg>
      </div>
    </div>
    <p className="preview-note"><strong>Classification rule:</strong> {rule}.</p>
    {channels.incomplete && <p className="live-unit-warning">The 5,000-attempt cap was reached; channel evidence is incomplete.</p>}
  </>;
}

type ReadingsView = 'run' | 'latest';
const READINGS_VIEWS: Choice<ReadingsView>[] = [{ value: 'run', label: 'Current run' }, { value: 'latest', label: 'Most recent' }];
const READINGS_VIEW_KEY = 'lwa-unit-readings-view';

function storedReadingsView(): ReadingsView {
  try { return localStorage.getItem(READINGS_VIEW_KEY) === 'latest' ? 'latest' : 'run'; } catch { return 'run'; }
}

type MapWavelength = 'worst' | 'first' | 'second';

/**
 * `latest` is set in Most recent mode: readings come from several runs and stale-port readings are not trusted.
 * `limits` are the page's active limits; a single-wavelength view reclassifies that reading alone with them.
 */
function ChannelMap({ hardware, channels, latest, limits }: { hardware: AssignmentHardwareConnectedResponse; channels: RunChannelsConnectedResponse; latest?: { sources: Map<number, LatestSource>; selectedRunId: number }; limits: RunLimits | null }) {
  const [chosenWavelength, setWavelength] = useState<MapWavelength>('worst');
  const currentByChannel = new Map(channels.logical_channels.filter(item => item.is_current && item.logical_channel !== null).map(item => [item.logical_channel as number, item]));
  if (hardware.channel_map.length === 0) return <div className="live-unit-state">No channel map was recorded for this assignment.</div>;
  const sample = channels.logical_channels[0];
  const firstNm = sample?.wavelength_1_nm ?? 1310;
  const secondNm = sample?.wavelength_2_nm ?? 1550;
  // Without validated limits a single reading cannot be classified, so only the run's own worst-of-both verdict is shown.
  const wavelength: MapWavelength = limits ? chosenWavelength : 'worst';
  const shownNm = wavelength === 'first' ? firstNm : wavelength === 'second' ? secondNm : null;
  return <>
    <div className="live-map-controls">
      <SegmentedControl label="Channel map wavelength" value={wavelength} onChange={setWavelength} disabledValues={limits ? [] : ['first', 'second']} describedBy="live-map-wavelength-note" options={[
        { value: 'first', label: `${firstNm} only` }, { value: 'second', label: `${secondNm} only` }, { value: 'worst', label: 'Worst of both' },
      ]} />
      <span id="live-map-wavelength-note" className="preview-note">{shownNm === null ? 'Each cell shows the worse of its two readings.' : `Each cell shows and is colored by its ${shownNm} nm reading alone.`}</span>
    </div>
    <div className="unit-channel-map live-channel-map" role="list" aria-label={`${latest ? 'Live logical channel map, most recent reading per channel' : 'Live logical channel map'}${shownNm === null ? '' : `, ${shownNm} nm only`}`}>
    {hardware.channel_map.map(item => {
      const reading = currentByChannel.get(item.logical_channel);
      const source = latest?.sources.get(item.logical_channel);
      // A reading taken on a port the channel no longer uses says nothing about the current hardware.
      const stalePort = latest !== undefined && reading !== undefined && reading.physical_port !== item.effective_physical_port;
      const measurement = stalePort ? undefined : reading;
      const single = measurement && limits && wavelength !== 'worst' ? (wavelength === 'first' ? measurement.wavelength_1_il_db : measurement.wavelength_2_il_db) : null;
      const classification = single !== null && limits ? classifyWithLimits(single, single, limits) : measurement?.classification ?? 'unknown';
      const shown = single ?? (measurement ? Math.max(measurement.wavelength_1_il_db, measurement.wavelength_2_il_db) : null);
      const otherRun = latest !== undefined && source !== undefined && source.run_id !== latest.selectedRunId;
      const lines = [
        `Channel ${item.logical_channel}${measurement ? ` · ${classificationLabels[classification]}${shownNm === null ? '' : ` at ${shownNm} nm`}` : ''}`,
        ...(measurement ? [
          `${measurement.wavelength_1_nm} nm: ${measurement.wavelength_1_il_db.toFixed(4)} dB${measurement.wavelength_1_il_db >= measurement.wavelength_2_il_db ? ' (worst)' : ''}`,
          `${measurement.wavelength_2_nm} nm: ${measurement.wavelength_2_il_db.toFixed(4)} dB${measurement.wavelength_2_il_db > measurement.wavelength_1_il_db ? ' (worst)' : ''}`,
        ] : stalePort && reading ? [`Latest reading was on p${reading.physical_port}, before the port changed; needs a retest`]
          : [latest ? 'Not measured in any listed run' : 'No current measurement in this run']),
        ...(latest && source ? [`From run ${source.run_number}${source.run_id === latest.selectedRunId ? ' (selected run)' : ''}${reading ? `, written ${reading.written_at_utc}` : ''}`] : []),
        `Effective port p${item.effective_physical_port}; initial port p${item.initial_physical_port}`,
        ...(item.latest_replaced_at_utc ? [`Latest replacement ${item.latest_replaced_at_utc} UTC`] : []),
      ];
      const title = lines.join('\n');
      return <div role="listitem" tabIndex={0} key={item.logical_channel} title={title} aria-label={lines.join('; ')} data-detail={title} data-source-run={source?.run_number} className={`live-channel-cell classification-${classification}${item.is_replaced ? ' is-replaced' : ''}${otherRun ? ' is-other-run' : ''}`}>
        <span><small>{item.logical_channel}</small><strong>p{item.effective_physical_port}</strong></span>
        <b>{shown === null ? '—' : shown.toFixed(2)}</b>
      </div>;
    })}
    </div>
  </>;
}

/** What the Most recent page is built from, with counts that use the same stale-port rule as the map. */
function LatestSummary({ hardware, latest, runs, olderOmitted, selectedRun }: { hardware: AssignmentHardwareConnectedResponse; latest: LatestReadings; runs: UnitRun[]; olderOmitted: boolean; selectedRun: UnitRun }) {
  const byChannel = new Map(latest.channels.logical_channels.filter(item => item.is_current).map(item => [item.logical_channel as number, item]));
  const counts = { fail: 0, warning: 0, missing: 0, other: 0 };
  for (const item of hardware.channel_map) {
    const reading = byChannel.get(item.logical_channel);
    if (!reading || reading.physical_port !== item.effective_physical_port) { counts.missing += 1; continue; }
    if (reading.classification === 'fail') counts.fail += 1;
    if (reading.classification === 'warning') counts.warning += 1;
    if (latest.sources.get(item.logical_channel)?.run_id !== selectedRun.run_id) counts.other += 1;
  }
  const numbers = runs.map(run => run.run_number).sort((a, b) => a - b);
  return <p className="preview-note live-map-summary" data-testid="latest-map-summary">
    Showing the newest reading per channel from {runs.length === 1 ? 'run' : 'runs'} {numbers.join(', ')} of this switch assignment ({selectedRun.wavelength_mode}, voided runs left out{olderOmitted ? '; older runs were not read' : ''}), colored with run {selectedRun.run_number}'s limits.
    {' '}<strong>{counts.fail} fail · {counts.warning} warning · {counts.missing} need a reading</strong>; {counts.other} {counts.other === 1 ? 'channel comes' : 'channels come'} from a run other than run {selectedRun.run_number} (dotted outline on the map).
  </p>;
}

function ExtraPorts({ run, channels, hardware }: { run: UnitRun; channels: RunChannelsConnectedResponse; hardware: AssignmentHardwareConnectedResponse }) {
  const runExtras = channels.extra_candidates.filter(item => item.is_current);
  const spareByPort = new Map(hardware.spares.map(item => [item.physical_port, item]));
  return <div className="live-unit-subsections">
    <div><h3>Selected run candidates</h3>{runExtras.length === 0 ? <p className="preview-note">No current extra candidates in run {run.run_number}.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Selected run extra candidates, scroll horizontally on narrow screens"><table className="live-unit-table"><thead><tr><th>Port</th><th>{runExtras[0].wavelength_1_nm} nm</th><th>{runExtras[0].wavelength_2_nm} nm</th><th>Classification</th><th>Written</th></tr></thead><tbody>{runExtras.map(item => <tr key={item.measurement_id}><th>p{item.physical_port}</th><td title={item.wavelength_1_il_db.toFixed(4)}>{item.wavelength_1_il_db.toFixed(2)}</td><td title={item.wavelength_2_il_db.toFixed(4)}>{item.wavelength_2_il_db.toFixed(2)}</td><td>{classificationLabels[item.classification ?? 'unknown']}</td><td><Time value={item.written_at_utc} /></td></tr>)}</tbody></table></div>}</div>
    <div><h3>Confirmed assignment hardware</h3>{hardware.extra_ports.length === 0 ? <p className="preview-note">No confirmed extra-port measurements.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Assignment extra ports, scroll horizontally on narrow screens"><table className="live-unit-table"><thead><tr><th>Port</th><th>Wavelength 1</th><th>Wavelength 2</th><th>Analysis</th><th>Latest spare designation</th></tr></thead><tbody>{hardware.extra_ports.map((item, index) => {
      const spare = spareByPort.get(item.physical_port);
      return <tr key={`${item.physical_port}-${item.run_id}-${index}`}><th>p{item.physical_port}</th><td title={item.wavelength_1_il_db.toFixed(4)}>{item.wavelength_1_nm} nm · {item.wavelength_1_il_db.toFixed(2)}</td><td title={item.wavelength_2_il_db.toFixed(4)}>{item.wavelength_2_nm} nm · {item.wavelength_2_il_db.toFixed(2)}</td><td>{humanize(item.analysis_status)}</td><td>{spare ? <>{humanize(spare.action)} · <Time value={spare.recorded_at_utc} /></> : '—'}</td></tr>;
    })}</tbody></table></div>}</div>
  </div>;
}

function ReplacementHistory({ detail, hardware, onSelectRun }: { detail: UnitDetailConnectedResponse; hardware: AssignmentHardwareConnectedResponse; onSelectRun: (runId: number) => void }) {
  const runIds = new Set(detail.runs.map(run => run.run_id));
  if (hardware.replacements.length === 0) return <div className="live-unit-state">No replacement events were recorded for this assignment.</div>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Replacement history, scroll horizontally on narrow screens"><table className="live-unit-table replacement-table"><thead><tr><th>At</th><th>Channel</th><th>Port move</th><th>Reason / by</th><th>Related run</th><th>Recommendation</th></tr></thead><tbody>{[...hardware.replacements].sort((a, b) => Date.parse(a.replaced_at_utc) - Date.parse(b.replaced_at_utc)).map(item => <tr key={item.replacement_id}><td><Time value={item.replaced_at_utc} /></td><th>{item.logical_channel}</th><td>p{item.previous_physical_port} → p{item.replacement_physical_port}</td><td>{item.reason}<small>{item.replaced_by}{item.notes ? ` · ${item.notes}` : ''}</small></td><td>{item.related_run_id && runIds.has(item.related_run_id) ? <button type="button" className="lnk table-link" onClick={() => onSelectRun(item.related_run_id as number)}>Run ID {item.related_run_id}</button> : item.related_run_id ?? '—'}</td><td>{item.source_recommendation_id ? `Recommendation ID ${item.source_recommendation_id}` : 'Not from a recommendation'}</td></tr>)}</tbody></table></div>;
}

type ReadingSortKey = 'channel' | 'run' | 'port' | 'wl1' | 'wl2' | 'worst' | 'state' | 'attempts' | 'written';
type SortDirection = 'asc' | 'desc';
/** State sorts by severity: Fail highest, then Warning, Too good, Pass, Unknown. */
const STATE_SEVERITY: Record<Classification, number> = { fail: 4, warning: 3, too_good: 2, pass: 1, unknown: 0 };

/** Channels ordered by a value; channels without a value go last in either direction; ties keep channel order. */
function sortChannels(channels: readonly number[], value: (channel: number) => number | null, direction: SortDirection): number[] {
  return [...channels].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === null || right === null) return left === right ? a - b : left === null ? 1 : -1;
    return (direction === 'asc' ? left - right : right - left) || a - b;
  });
}

/** `runOf` is set in Most recent mode: a Run column is added, attempts count across runs and stale-port readings need a retest. */
function CurrentReadings({ channels, hardware, runOf }: { channels: RunChannelsConnectedResponse; hardware: AssignmentHardwareConnectedResponse | null; runOf?: Map<number, number> }) {
  const [chosenSort, setSort] = useState<{ key: ReadingSortKey; direction: SortDirection }>({ key: 'channel', direction: 'asc' });
  // The Run column exists only in Most recent; without it, fall back to channel order.
  const sort = chosenSort.key === 'run' && !runOf ? { key: 'channel' as const, direction: 'asc' as const } : chosenSort;
  const attemptCounts = new Map<number, number>();
  for (const attempt of channels.logical_channels) {
    if (attempt.logical_channel !== null) attemptCounts.set(attempt.logical_channel, (attemptCounts.get(attempt.logical_channel) ?? 0) + 1);
  }
  const current = new Map(channels.logical_channels.filter(item => item.is_current && item.logical_channel !== null).map(item => [item.logical_channel as number, item]));
  // Every mapped channel gets a row, even without a current reading in this run.
  const channelNumbers = [...new Set([...current.keys(), ...(hardware?.channel_map.map(item => item.logical_channel) ?? [])])].sort((a, b) => a - b);
  if (channelNumbers.length === 0) return <div className="live-unit-state">No logical-channel readings in this run.</div>;
  const first = [...current.values()][0];
  const effectivePort = new Map(hardware?.channel_map.map(item => [item.logical_channel, item.effective_physical_port]) ?? []);
  const columns = runOf ? 9 : 8;
  const isStale = (channel: number, item: ChannelAttempt) => runOf !== undefined && effectivePort.has(channel) && effectivePort.get(channel) !== item.physical_port;
  // Sort value per column; rows without a usable reading have none and always sort last.
  const sortValue = (channel: number): number | null => {
    if (sort.key === 'channel') return channel;
    const item = current.get(channel);
    if (!item) return null;
    if (sort.key === 'run') return runOf?.get(item.measurement_id) ?? null;
    if (sort.key === 'attempts') return attemptCounts.get(channel) ?? 1;
    if (isStale(channel, item)) return null;
    switch (sort.key) {
      case 'port': return item.physical_port;
      case 'wl1': return item.wavelength_1_il_db;
      case 'wl2': return item.wavelength_2_il_db;
      case 'worst': return Math.max(item.wavelength_1_il_db, item.wavelength_2_il_db);
      case 'state': return STATE_SEVERITY[item.classification ?? 'unknown'];
      case 'written': return Date.parse(item.written_at_utc);
    }
  };
  const sorted = sortChannels(channelNumbers, sortValue, sort.direction);
  const header = (key: ReadingSortKey, label: string) => {
    const active = sort.key === key;
    const next = active ? (sort.direction === 'desc' ? 'lowest first' : 'highest first') : 'highest first';
    return <th scope="col" aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="sort-header" title={`Sort by ${label}, ${next}`} onClick={() => setSort(active ? { key, direction: sort.direction === 'desc' ? 'asc' : 'desc' } : { key, direction: 'desc' })}>
        {label}<span aria-hidden="true">{active ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}</span>
      </button>
    </th>;
  };
  return <div className="table-scroll current-readings-scroll" tabIndex={0} role="region" aria-label="Current readings, scroll to see every channel">
    <table className="live-unit-table current-readings-table">
      <caption className="sr-only">Column buttons sort highest to lowest, then lowest to highest. Channels without a usable reading stay at the bottom.</caption>
      <thead><tr>{header('channel', 'Channel')}{runOf && header('run', 'Run')}{header('port', 'Port')}{header('wl1', first ? `${first.wavelength_1_nm} nm` : 'Wavelength 1')}{header('wl2', first ? `${first.wavelength_2_nm} nm` : 'Wavelength 2')}{header('worst', 'Worst')}{header('state', 'State')}{header('attempts', 'Attempts')}{header('written', 'Written')}</tr></thead>
      <tbody>{sorted.map(channel => {
        const item = current.get(channel);
        if (!item) return <tr key={channel} className="superseded-row"><th>{channel}</th><td colSpan={columns - 1}>{runOf ? 'Not measured in any listed run' : 'No current measurement in this run'}</td></tr>;
        const port = effectivePort.get(channel);
        if (isStale(channel, item)) return <tr key={channel} className="superseded-row"><th>{channel}</th><td>{runOf?.get(item.measurement_id) ?? '—'}</td><td colSpan={columns - 2}>Latest reading was on p{item.physical_port}, before the port changed to p{port}; needs a retest</td></tr>;
        const classification = item.classification ?? 'unknown';
        return <tr key={channel}>
          <th>{channel}</th>
          {runOf && <td>{runOf.get(item.measurement_id) ?? '—'}</td>}
          <td>p{item.physical_port}</td>
          <td title={`${item.wavelength_1_il_db.toFixed(4)} dB`}>{item.wavelength_1_il_db.toFixed(2)}</td>
          <td title={`${item.wavelength_2_il_db.toFixed(4)} dB`}>{item.wavelength_2_il_db.toFixed(2)}</td>
          <td>{Math.max(item.wavelength_1_il_db, item.wavelength_2_il_db).toFixed(2)}</td>
          <td><span className={`reading-state classification-${classification}`}>{classificationLabels[classification]}</span></td>
          <td>{attemptCounts.get(channel) ?? 1}</td>
          <td><Time value={item.written_at_utc} /></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

/** `runOf` is set in Most recent mode, where attempts span runs and each is labeled with its run. */
function Attempts({ channels, runOf }: { channels: RunChannelsConnectedResponse; runOf?: Map<number, number> }) {
  const groups = new Map<number, ChannelAttempt[]>();
  for (const attempt of channels.logical_channels) {
    if (attempt.logical_channel === null) continue;
    groups.set(attempt.logical_channel, [...(groups.get(attempt.logical_channel) ?? []), attempt]);
  }
  const included = new Set([...groups.entries()].filter(([, attempts]) => attempts.length > 1 || attempts.some(item => item.is_current && item.classification !== 'pass' && item.classification !== 'unknown')).map(([channel]) => channel));
  const rows = channels.logical_channels.filter(item => item.logical_channel !== null && included.has(item.logical_channel));
  if (rows.length === 0) return <div className="live-unit-state">No repeated, failing, warning or too-good logical-channel attempts.</div>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Measurement attempts, scroll horizontally on narrow screens"><table className="live-unit-table attempts-table"><thead><tr><th>Channel</th><th>Attempt</th><th>Port</th><th>Wavelength 1</th><th>Wavelength 2</th><th>State</th><th>Written</th><th>By</th></tr></thead><tbody>{rows.map(item => <tr key={item.measurement_id} className={item.is_current ? '' : 'superseded-row'}><th>{item.logical_channel}</th><td>{runOf ? `Run ${runOf.get(item.measurement_id) ?? '—'} · ` : ''}#{item.attempt_number}</td><td>p{item.physical_port}</td><td title={item.wavelength_1_il_db.toFixed(4)}>{item.wavelength_1_nm} nm · {item.wavelength_1_il_db.toFixed(2)}</td><td title={item.wavelength_2_il_db.toFixed(4)}>{item.wavelength_2_nm} nm · {item.wavelength_2_il_db.toFixed(2)}</td><td>{item.is_current ? `Current · ${classificationLabels[item.classification ?? 'unknown']}` : 'Superseded'}</td><td><Time value={item.written_at_utc} /></td><td>{item.written_by}</td></tr>)}</tbody></table></div>;
}

function SavedAnalyses({ analyses }: { analyses: ReplacementAnalysisItem[] }) {
  if (analyses.length === 0) return <div className="live-unit-state">No saved analyses were recorded for this assignment.</div>;
  return <div className="saved-analysis-list">{[...analyses].sort((a, b) => Date.parse(b.analyzed_at_utc) - Date.parse(a.analyzed_at_utc)).map(analysis => <article key={analysis.analysis_id}>
    <header><div><strong>{humanize(analysis.result_status)}</strong><span>Run ID {analysis.run_id} · <Time value={analysis.analyzed_at_utc} /> · {analysis.analyzed_by}</span></div></header>
    {analysis.recommendations.length === 0 ? <p>No ranked recommendations.</p> : <ol>{[...analysis.recommendations].sort((a, b) => a.recommendation_rank - b.recommendation_rank).map(item => <li key={item.recommendation_id}>
      <span><strong>#{item.recommendation_rank} · {humanize(item.category)}</strong> · channel {item.logical_channel} · p{item.current_physical_port} → p{item.candidate_physical_port}</span>
      <span>Worst loss {item.current_worst_loss_db.toFixed(2)} → {item.candidate_worst_loss_db.toFixed(2)} dB · improvement {item.improvement_db.toFixed(2)} dB</span>
      <span>Current {item.current_wavelength_1_il_db.toFixed(2)} / {item.current_wavelength_2_il_db.toFixed(2)} · candidate {item.candidate_wavelength_1_il_db.toFixed(2)} / {item.candidate_wavelength_2_il_db.toFixed(2)} dB</span>
      {item.used && <em>Linked to a recorded replacement</em>}
    </li>)}</ol>}
  </article>)}</div>;
}

function UnitNotFound({ message, onBack }: { message: string; onBack: () => void }) {
  return <section className="empty-state" role="status"><h1>Unit or run not found</h1><p>{message}</p><button type="button" className="lnk empty-action" onClick={onBack}>Return to live unit search</button></section>;
}

export function LiveUnitView({ route, onNavigate }: LiveUnitViewProps) {
  const [query, setQuery] = useState(route.serial ?? '');
  const [searchSnapshot, setSearchSnapshot] = useState<{ key: string; state: AsyncState<UnitSearchConnectedResponse> }>({ key: '', state: { kind: 'idle' } });
  const trimmedQuery = query.trim();
  const searchRunnable = trimmedQuery.length >= 2;
  const searchKey = trimmedQuery.toLocaleLowerCase();
  const searchState: AsyncState<UnitSearchConnectedResponse> = !searchRunnable
    ? { kind: 'idle' }
    : searchSnapshot.key === searchKey ? searchSnapshot.state : { kind: 'loading' };
  const [detailSnapshot, setDetailSnapshot] = useState<KeyedState<UnitDetailConnectedResponse>>({ key: null, state: { kind: 'idle' } });
  const [channelsSnapshot, setChannelsSnapshot] = useState<KeyedState<RunChannelsConnectedResponse>>({ key: null, state: { kind: 'idle' } });
  const [hardwareSnapshot, setHardwareSnapshot] = useState<KeyedState<AssignmentHardwareConnectedResponse>>({ key: null, state: { kind: 'idle' } });
  const [limitMode, setLimitMode] = useState<LimitMode>('saved');
  const [trialValues, setTrialValues] = useState<TrialLimitValues | null>(storedTrialLimits);
  const [readingsView, setReadingsView] = useState<ReadingsView>(storedReadingsView);
  const [latestAttempt, setLatestAttempt] = useState(0);
  const [latestSnapshot, setLatestSnapshot] = useState<{ key: string | null; state: AsyncState<{ run: UnitRun; channels: RunChannelsConnectedResponse }[]> }>({ key: null, state: { kind: 'idle' } });
  const runChannelsCache = useRef(new Map<number, RunChannelsConnectedResponse>());
  const hardwareCache = useRef(new Map<number, AssignmentHardwareConnectedResponse>());
  const lastAutoOpen = useRef('');

  useEffect(() => {
    const trimmed = trimmedQuery;
    if (!searchRunnable) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchUnits(trimmed, controller.signal).then(result => {
        if (result.data_source !== 'test_database') {
          setSearchSnapshot({ key: searchKey, state: { kind: 'failed', message: result.data_source === 'not_connected' ? 'Live reporting is no longer connected.' : 'Search result not found.' } });
          return;
        }
        setSearchSnapshot({ key: searchKey, state: { kind: 'ready', data: result } });
        if (!trimmed) return;
        const exact = result.items.find(item => item.main_board_serial.toLocaleLowerCase() === trimmed.toLocaleLowerCase() || item.current_switch_serial?.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
        const autoKey = exact ? `${trimmed.toLocaleLowerCase()}:${exact.unit_id}` : '';
        if (exact && autoKey !== lastAutoOpen.current && route.unitId !== exact.unit_id) {
          lastAutoOpen.current = autoKey;
          onNavigate(exact.unit_id, null);
        }
      }).catch(error => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setSearchSnapshot({ key: searchKey, state: { kind: 'failed', message: requestFailure(error) } });
      });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [onNavigate, route.unitId, searchKey, searchRunnable, trimmedQuery]);

  useEffect(() => {
    hardwareCache.current.clear();
    runChannelsCache.current.clear();
    if (route.unitId === null) return;
    const controller = new AbortController();
    loadUnitDetail(route.unitId, controller.signal).then(result => {
      if (result.data_source === 'not_found') { setDetailSnapshot({ key: route.unitId, state: { kind: 'not_found' } }); return; }
      if (result.data_source === 'not_connected') { setDetailSnapshot({ key: route.unitId, state: { kind: 'failed', message: 'Live reporting is no longer connected.' } }); return; }
      setDetailSnapshot({ key: route.unitId, state: { kind: 'ready', data: result } });
      rememberLiveUnit(result.unit.unit_id, result.unit.main_board_serial);
    }).catch(error => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setDetailSnapshot({ key: route.unitId, state: { kind: 'failed', message: requestFailure(error) } });
    });
    return () => controller.abort();
  }, [route.unitId]);

  const detailState: AsyncState<UnitDetailConnectedResponse> = route.unitId === null
    ? { kind: 'idle' }
    : detailSnapshot.key === route.unitId ? detailSnapshot.state : { kind: 'loading' };
  const detail = detailState.kind === 'ready' ? detailState.data : null;
  const selectedRun = detail?.runs.find(run => run.run_id === route.runId) ?? null;
  const invalidRun = detail !== null && route.runId !== null && selectedRun === null;

  useEffect(() => {
    if (detail && route.runId === null && detail.runs[0]) onNavigate(detail.unit.unit_id, detail.runs[0].run_id, 'replace');
  }, [detail, onNavigate, route.runId]);

  const channelsState: AsyncState<RunChannelsConnectedResponse> = selectedRun === null
    ? { kind: 'idle' }
    : channelsSnapshot.key === selectedRun.run_id ? channelsSnapshot.state : { kind: 'loading' };
  const hardwareState: AsyncState<AssignmentHardwareConnectedResponse> = selectedRun === null
    ? { kind: 'idle' }
    : hardwareSnapshot.key === selectedRun.assignment_id ? hardwareSnapshot.state : { kind: 'loading' };

  useEffect(() => {
    if (!selectedRun) return;
    const channelsController = new AbortController();
    const hardwareController = new AbortController();
    loadRunChannels(selectedRun.run_id, channelsController.signal).then(result => {
      if (result.data_source === 'test_database') { runChannelsCache.current.set(selectedRun.run_id, result); setChannelsSnapshot({ key: selectedRun.run_id, state: { kind: 'ready', data: result } }); }
      else setChannelsSnapshot({ key: selectedRun.run_id, state: result.data_source === 'not_found' ? { kind: 'not_found' } : { kind: 'failed', message: 'Live reporting is no longer connected.' } });
    }).catch(error => { if (!(error instanceof DOMException && error.name === 'AbortError')) setChannelsSnapshot({ key: selectedRun.run_id, state: { kind: 'failed', message: requestFailure(error) } }); });

    const cached = hardwareCache.current.get(selectedRun.assignment_id);
    if (cached) Promise.resolve().then(() => setHardwareSnapshot({ key: selectedRun.assignment_id, state: { kind: 'ready', data: cached } }));
    else {
      loadAssignmentHardware(selectedRun.assignment_id, hardwareController.signal).then(result => {
        if (result.data_source === 'test_database') {
          hardwareCache.current.set(selectedRun.assignment_id, result);
          setHardwareSnapshot({ key: selectedRun.assignment_id, state: { kind: 'ready', data: result } });
        } else setHardwareSnapshot({ key: selectedRun.assignment_id, state: result.data_source === 'not_found' ? { kind: 'not_found' } : { kind: 'failed', message: 'Live reporting is no longer connected.' } });
      }).catch(error => { if (!(error instanceof DOMException && error.name === 'AbortError')) setHardwareSnapshot({ key: selectedRun.assignment_id, state: { kind: 'failed', message: requestFailure(error) } }); });
    }
    return () => { channelsController.abort(); hardwareController.abort(); };
  }, [selectedRun]);

  // Trial limits: page-only what-if classification. The mode resets to Saved on reload; the values are remembered.
  const savedLimits = selectedRun?.limits ?? null;
  const trialProblem = savedLimits && trialValues ? trialLimitProblem({ warning: trialValues.warning_above_db, fail: trialValues.fail_above_db }, savedLimits) : 'unavailable';
  const trialActive = limitMode === 'custom' && savedLimits !== null && trialValues !== null && trialProblem === null;
  const effectiveLimits = trialActive && savedLimits && trialValues ? trialRunLimits(savedLimits, trialValues) : savedLimits;
  const displayChannelsState: AsyncState<RunChannelsConnectedResponse> = channelsState.kind === 'ready' && trialActive && effectiveLimits
    ? { kind: 'ready', data: applyTrialLimits(channelsState.data, effectiveLimits) }
    : channelsState;
  const displayRun = selectedRun && trialActive ? { ...selectedRun, limits: effectiveLimits } : selectedRun;
  const changeTrialValues = (values: TrialLimitValues) => {
    setTrialValues(values);
    try { localStorage.setItem(TRIAL_LIMITS_KEY, JSON.stringify(values)); } catch { /* Storage is optional. */ }
  };
  const changeLimitMode = (mode: LimitMode) => {
    // First use: start from the run's saved warning and a 3.00 dB fail (or the saved fail if it is higher).
    if (mode === 'custom' && trialValues === null && savedLimits) changeTrialValues({ warning_above_db: savedLimits.warning_enabled ? savedLimits.warning_above_db : null, fail_above_db: Math.max(3, savedLimits.fail_above_db) });
    setLimitMode(mode);
  };
  const classificationSource = trialActive ? 'your custom limits (not saved)' : 'the API classification';

  // Most recent: the newest reading per channel across this assignment's runs, loaded only when asked for.
  const latestPlan = useMemo(() => detail && selectedRun ? latestMapRuns(detail.runs, selectedRun) : null, [detail, selectedRun]);
  const latestKey = latestPlan ? latestPlan.runs.map(run => run.run_id).join(',') : null;
  useEffect(() => {
    if (readingsView !== 'latest' || !latestPlan || latestKey === null) return;
    const controller = new AbortController();
    const pending = latestPlan.runs.filter(run => !runChannelsCache.current.has(run.run_id));
    const worker = async () => {
      for (let run = pending.shift(); run; run = pending.shift()) {
        const result = await loadRunChannels(run.run_id, controller.signal);
        if (result.data_source !== 'test_database') throw new LatestLoadError(result.data_source === 'not_found' ? `Run ${run.run_number} was not found.` : 'Live reporting is no longer connected.');
        runChannelsCache.current.set(run.run_id, result);
      }
    };
    // A few requests at a time keeps the loopback backend's read-only connections modest.
    Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker)).then(() => {
      setLatestSnapshot({ key: latestKey, state: { kind: 'ready', data: latestPlan.runs.map(run => ({ run, channels: runChannelsCache.current.get(run.run_id) as RunChannelsConnectedResponse })) } });
    }).catch(error => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setLatestSnapshot({ key: latestKey, state: { kind: 'failed', message: error instanceof LatestLoadError ? error.message : requestFailure(error) } });
    });
    return () => controller.abort();
  }, [latestAttempt, latestKey, latestPlan, readingsView]);
  const latestState: AsyncState<{ run: UnitRun; channels: RunChannelsConnectedResponse }[]> = latestKey !== null && latestSnapshot.key === latestKey ? latestSnapshot.state : { kind: 'loading' };
  const latestView = readingsView === 'latest';
  const latestReadings: LatestReadings | null = latestView && latestState.kind === 'ready' && channelsState.kind === 'ready'
    ? mergeLatestReadings(channelsState.data, latestState.data, effectiveLimits)
    : null;
  const ports = hardwareState.kind === 'ready' ? hardwareState.data.channel_map : null;
  // What every reading panel shows: the selected run, or (Most recent) the newest reading per channel plus each channel's history.
  // Most recent waits for the hardware map, which decides whether a reading is still on the channel's port.
  const pageChannelsState: AsyncState<RunChannelsConnectedResponse> = !latestView ? displayChannelsState
    : channelsState.kind !== 'ready' ? channelsState
      : latestState.kind === 'failed' ? latestState
        : hardwareState.kind === 'failed' || hardwareState.kind === 'not_found' ? hardwareState
          : latestReadings && ports ? { kind: 'ready', data: latestReadings.channels } : { kind: 'loading' };
  // Charts, counts and the copy range leave out readings taken on a port the channel no longer uses.
  const verdictChannels = pageChannelsState.kind === 'ready' ? (latestView && ports ? withoutStalePorts(pageChannelsState.data, ports) : pageChannelsState.data) : null;
  const savedCounts = !latestView
    ? channelsState.kind === 'ready' ? countCurrent(channelsState.data) : null
    : latestState.kind === 'ready' && channelsState.kind === 'ready' && ports ? countCurrent(withoutStalePorts(mergeLatestReadings(channelsState.data, latestState.data, savedLimits).channels, ports)) : null;
  const runOf = latestView ? latestReadings?.runOf : undefined;
  const retryLatest = () => { setLatestSnapshot({ key: null, state: { kind: 'loading' } }); setLatestAttempt(value => value + 1); };
  const changeReadingsView = (view: ReadingsView) => {
    setReadingsView(view);
    try { localStorage.setItem(READINGS_VIEW_KEY, view); } catch { /* Storage is optional. */ }
  };

  const openUnit = (unitId: number) => { setQuery(''); onNavigate(unitId, null); };
  const selectRun = (runId: number) => { if (route.unitId !== null) onNavigate(route.unitId, runId); };

  return <>
    <div className="live-unit-toolbar">
      <nav aria-label="Breadcrumb"><a href="#/" className="lnk">Overview</a><span aria-hidden="true">/</span><span>Units</span><span aria-hidden="true">/</span><span>{detail?.unit.main_board_serial ?? 'Live lookup'}</span></nav>
      <label className="live-unit-search"><svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg><span className="sr-only">Look up a live unit</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Main-board or switch serial" aria-describedby="live-unit-search-help" /></label>
    </div>
    <div className="live-unit-source"><LiveBadge /><span id="live-unit-search-help">Searches the connected read-only test database. Timestamps display locally; hover or focus them for UTC.</span>
      {detail && selectedRun && !invalidRun && <span className="live-readings-toggle"><SegmentedControl label="Readings shown on this page" value={readingsView} onChange={changeReadingsView} options={READINGS_VIEWS} /></span>}
    </div>
    <SearchResults state={searchState} runnable={searchRunnable} onOpen={openUnit} />
    {latestView && detail && selectedRun && !invalidRun && (latestState.kind === 'failed'
      ? <div className="live-unit-state" role="status">{latestState.message} <button type="button" className="lnk" onClick={retryLatest}>Retry</button></div>
      : latestReadings && latestPlan && hardwareState.kind === 'ready' && <LatestSummary hardware={hardwareState.data} latest={latestReadings} runs={latestPlan.runs} olderOmitted={latestPlan.omitted > 0 || detail.has_more} selectedRun={selectedRun} />)}

    {route.unitId === null && <section className="empty-state"><h1>Live unit lookup</h1><p>Search by a main-board or current/historical switch serial, then open a unit.</p></section>}
    {detailState.kind === 'loading' && <div className="live-unit-state" role="status">Loading unit detail…</div>}
    {detailState.kind === 'failed' && <div className="live-unit-state" role="status">{detailState.message}</div>}
    {detailState.kind === 'not_found' && <UnitNotFound message="The requested unit does not exist in the connected lookup." onBack={() => onNavigate(null, null)} />}
    {invalidRun && <UnitNotFound message="The requested run does not belong to this unit or is outside the bounded run list." onBack={() => onNavigate(route.unitId, detail?.runs[0]?.run_id ?? null, 'replace')} />}
    {detail && !invalidRun && <>
      <HeaderCard detail={detail} selectedRun={selectedRun} hardware={hardwareState} />
      <div className={selectedRun ? 'live-unit-two-column runs-limits' : undefined}>
        <RunSelector detail={detail} selectedRun={selectedRun} onSelect={selectRun} />
        {selectedRun && <Panel title="Limits" detail="Try other warning and fail limits on this page; nothing is saved.">
          <TrialLimits mode={limitMode} onModeChange={changeLimitMode} values={trialValues ?? { warning_above_db: null, fail_above_db: 3 }} onValuesChange={changeTrialValues} saved={savedLimits}
            counts={savedCounts && verdictChannels ? { saved: savedCounts, trial: countCurrent(verdictChannels) } : null}
            failing={verdictChannels ? failingChannels(verdictChannels) : null} warningOrFailing={verdictChannels ? warningOrFailingChannels(verdictChannels) : null}
            activeLimitsLabel={`${trialActive ? 'custom limits' : 'saved limits'}${latestView ? ' in the most recent readings' : ''}`} />
        </Panel>}
      </div>
      <Panel title="Insertion loss by logical channel" detail={`${latestView ? 'Newest reading per channel across runs' : 'Current attempt per channel'}, colored by ${classificationSource}.`}>
        {verdictChannels && displayRun ? <LossChart key={`${displayRun.run_id}-${readingsView}`} run={displayRun} channels={verdictChannels} runOf={runOf} /> : <StateMessage state={pageChannelsState} empty="Select a run to see measurements." />}
      </Panel>
      <div className="live-unit-two-column">
        <Panel title="Channel map" detail={latestView ? 'Newest reading per logical channel; dotted cells come from another run.' : 'Effective port per logical channel; replaced cells retain initial-port history.'}>
          {hardwareState.kind === 'ready' && pageChannelsState.kind === 'ready'
            ? <ChannelMap hardware={hardwareState.data} channels={pageChannelsState.data} latest={latestView && latestReadings && selectedRun ? { sources: latestReadings.sources, selectedRunId: selectedRun.run_id } : undefined} limits={effectiveLimits} />
            : <StateMessage state={hardwareState.kind !== 'ready' ? hardwareState : pageChannelsState} empty="Select a run to see its assignment map." />}
        </Panel>
        <Panel title="Extra ports" detail="Current run candidates, confirmed hardware evidence and latest spare designation.">
          {hardwareState.kind === 'ready' && displayChannelsState.kind === 'ready' && selectedRun ? <ExtraPorts run={selectedRun} channels={displayChannelsState.data} hardware={hardwareState.data} /> : <StateMessage state={hardwareState.kind !== 'ready' ? hardwareState : channelsState} empty="Select a run to see extra ports." />}
        </Panel>
      </div>
      <Panel title="Current readings" detail={latestView ? 'Newest reading for every logical channel across runs, with its run, in dB.' : 'Latest attempt for every logical channel in the selected run, in dB.'}>
        {pageChannelsState.kind === 'ready' ? <CurrentReadings channels={pageChannelsState.data} hardware={hardwareState.kind === 'ready' ? hardwareState.data : null} runOf={runOf} /> : <StateMessage state={pageChannelsState} empty="Select a run to see current readings." />}
      </Panel>
      <div className="live-unit-two-column history-columns">
        <Panel title="Replacement history" detail="CHANNEL_REPLACEMENTS, oldest first.">
          {hardwareState.kind === 'ready' ? <ReplacementHistory detail={detail} hardware={hardwareState.data} onSelectRun={selectRun} /> : <StateMessage state={hardwareState} empty="Select a run to see replacement history." />}
        </Panel>
        <Panel title="Measurement attempts" detail={latestView ? 'Retests across runs and newest fail, warning or too-good channels.' : 'Repeated attempts and current fail, warning or too-good channels.'}>
          {pageChannelsState.kind === 'ready' ? <Attempts channels={pageChannelsState.data} runOf={runOf} /> : <StateMessage state={pageChannelsState} empty="Select a run to see attempts." />}
        </Panel>
      </div>
      <Panel title="Saved analyses" detail="Historical recommendations and recorded replacement linkage; not final disposition evidence.">
        {hardwareState.kind === 'ready' ? <SavedAnalyses analyses={hardwareState.data.analyses} /> : <StateMessage state={hardwareState} empty="Select a run to see saved analyses." />}
        {hardwareState.kind === 'ready' && hardwareState.data.incomplete && <p className="live-unit-warning">One or more assignment-hardware result caps were reached; this evidence is incomplete.</p>}
      </Panel>
      <Timeline detail={detail} hardware={hardwareState} />
      <SwitchFirmware detail={detail} />
      <footer className="live-unit-footer">Live read-only test-database evidence. Saved analyses are not final manufacturing dispositions.</footer>
    </>}
  </>;
}
