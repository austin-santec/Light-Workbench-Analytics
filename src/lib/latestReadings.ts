import type { ChannelAttempt, RunChannelsConnectedResponse, RunLimits, UnitRun } from './api/unitLookup';
import { classifyWithLimits } from './trialLimits';

/** Newest runs read for the most-recent channel map; older runs are left out and reported. */
export const LATEST_MAP_RUN_CAP = 25;

/** Runs whose readings can stand for the selected run's hardware: same assignment and mode, not voided, newest first. */
export function latestMapRuns(runs: readonly UnitRun[], selected: UnitRun): { runs: UnitRun[]; omitted: number } {
  const eligible = runs
    .filter(run => run.assignment_id === selected.assignment_id && run.wavelength_mode === selected.wavelength_mode && run.void_info === null)
    .sort((a, b) => Date.parse(b.run_started_at_utc) - Date.parse(a.run_started_at_utc) || b.run_id - a.run_id);
  return { runs: eligible.slice(0, LATEST_MAP_RUN_CAP), omitted: Math.max(0, eligible.length - LATEST_MAP_RUN_CAP) };
}

export interface LatestSource { run_id: number; run_number: number }

/** Mapped channels whose newest reading fails and was taken on the channel's current port (stale-port readings need a retest, not a verdict). */
export function latestFailingChannels(latest: LatestReadings, channelMap: readonly { logical_channel: number; effective_physical_port: number }[]): number[] {
  const byChannel = new Map(latest.channels.logical_channels.map(item => [item.logical_channel as number, item]));
  return channelMap.filter(item => {
    const reading = byChannel.get(item.logical_channel);
    return reading !== undefined && reading.physical_port === item.effective_physical_port && reading.classification === 'fail';
  }).map(item => item.logical_channel);
}

export interface LatestReadings {
  /** One current attempt per logical channel: the newest written across the runs. */
  channels: RunChannelsConnectedResponse;
  sources: Map<number, LatestSource>;
}

/**
 * The newest current attempt per logical channel across runs, reclassified with one set of limits so the
 * map uses a single rule. Presentation only; not a validated production disposition.
 */
export function mergeLatestReadings(base: RunChannelsConnectedResponse, results: readonly { run: UnitRun; channels: RunChannelsConnectedResponse }[], limits: RunLimits | null): LatestReadings {
  const best = new Map<number, { item: ChannelAttempt; run: UnitRun }>();
  for (const { run, channels } of results) {
    for (const item of channels.logical_channels) {
      if (!item.is_current || item.logical_channel === null) continue;
      const previous = best.get(item.logical_channel);
      const newer = !previous
        || Date.parse(item.written_at_utc) > Date.parse(previous.item.written_at_utc)
        || (Date.parse(item.written_at_utc) === Date.parse(previous.item.written_at_utc) && run.run_id > previous.run.run_id);
      if (newer) best.set(item.logical_channel, { item, run });
    }
  }
  const sources = new Map<number, LatestSource>();
  const logical_channels: ChannelAttempt[] = [];
  for (const [channel, { item, run }] of [...best.entries()].sort((a, b) => a[0] - b[0])) {
    sources.set(channel, { run_id: run.run_id, run_number: run.run_number });
    logical_channels.push(limits ? { ...item, classification: classifyWithLimits(item.wavelength_1_il_db, item.wavelength_2_il_db, limits) } : item);
  }
  return {
    channels: { ...base, logical_channels, extra_candidates: [], incomplete: results.some(result => result.channels.incomplete) },
    sources,
  };
}
