import type { ChannelAttempt, RunChannelsConnectedResponse, RunLimits, UnitRun } from './api/unitLookup';
import { classifyWithLimits } from './trialLimits';

/** Newest runs read for the most-recent view; older runs are left out and reported. */
export const LATEST_MAP_RUN_CAP = 25;

/** Runs whose readings can stand for the selected run's hardware: same assignment and mode, not voided, newest first. */
export function latestMapRuns(runs: readonly UnitRun[], selected: UnitRun): { runs: UnitRun[]; omitted: number } {
  const eligible = runs
    .filter(run => run.assignment_id === selected.assignment_id && run.wavelength_mode === selected.wavelength_mode && run.void_info === null)
    .sort((a, b) => Date.parse(b.run_started_at_utc) - Date.parse(a.run_started_at_utc) || b.run_id - a.run_id);
  return { runs: eligible.slice(0, LATEST_MAP_RUN_CAP), omitted: Math.max(0, eligible.length - LATEST_MAP_RUN_CAP) };
}

export interface LatestSource { run_id: number; run_number: number }

export interface LatestReadings {
  /**
   * Every logical-channel attempt from the runs. Only the newest current attempt per channel keeps
   * `is_current` (reclassified with one set of limits); every other attempt is superseded.
   */
  channels: RunChannelsConnectedResponse;
  /** Source run of each channel's newest reading. */
  sources: Map<number, LatestSource>;
  /** Run number of every attempt, by measurement ID. */
  runOf: Map<number, number>;
}

type ChannelPorts = readonly { logical_channel: number; effective_physical_port: number }[];

/**
 * The newest current attempt per logical channel across runs, reclassified with one set of limits so the
 * page uses a single rule. Presentation only; not a validated production disposition.
 */
export function mergeLatestReadings(base: RunChannelsConnectedResponse, results: readonly { run: UnitRun; channels: RunChannelsConnectedResponse }[], limits: RunLimits | null): LatestReadings {
  const best = new Map<number, { item: ChannelAttempt; run: UnitRun }>();
  const runOf = new Map<number, number>();
  const all: ChannelAttempt[] = [];
  for (const { run, channels } of results) {
    for (const item of channels.logical_channels) {
      if (item.logical_channel === null) continue;
      runOf.set(item.measurement_id, run.run_number);
      all.push(item);
      if (!item.is_current) continue;
      const previous = best.get(item.logical_channel);
      const written = Date.parse(item.written_at_utc);
      const newer = !previous
        || written > Date.parse(previous.item.written_at_utc)
        || (written === Date.parse(previous.item.written_at_utc) && run.run_id > previous.run.run_id);
      if (newer) best.set(item.logical_channel, { item, run });
    }
  }
  const sources = new Map<number, LatestSource>();
  for (const [channel, { run }] of best) sources.set(channel, { run_id: run.run_id, run_number: run.run_number });
  const chosen = new Set([...best.values()].map(({ item }) => item.measurement_id));
  const logical_channels = all
    .map(item => chosen.has(item.measurement_id)
      ? (limits ? { ...item, classification: classifyWithLimits(item.wavelength_1_il_db, item.wavelength_2_il_db, limits) } : item)
      : { ...item, is_current: false, classification: null, classification_rule: null })
    .sort((a, b) => (a.logical_channel as number) - (b.logical_channel as number) || Date.parse(a.written_at_utc) - Date.parse(b.written_at_utc) || a.measurement_id - b.measurement_id);
  return {
    channels: { ...base, logical_channels, extra_candidates: [], incomplete: results.some(result => result.channels.incomplete) },
    sources,
    runOf,
  };
}

/** True when a reading was taken on a port the channel no longer uses (a later replacement): it needs a retest, not a verdict. */
export function isStalePort(item: ChannelAttempt, ports: ChannelPorts): boolean {
  const mapped = ports.find(port => port.logical_channel === item.logical_channel);
  return mapped !== undefined && mapped.effective_physical_port !== item.physical_port;
}

/** The readings without stale-port current attempts, for charts, counts and the copy range. */
export function withoutStalePorts(channels: RunChannelsConnectedResponse, ports: ChannelPorts): RunChannelsConnectedResponse {
  const effective = new Map(ports.map(port => [port.logical_channel, port.effective_physical_port]));
  return { ...channels, logical_channels: channels.logical_channels.filter(item => !item.is_current || item.logical_channel === null || (effective.get(item.logical_channel) ?? item.physical_port) === item.physical_port) };
}
