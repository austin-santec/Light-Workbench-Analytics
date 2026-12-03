export type Purpose = 'production' | 'engineering' | 'training' | 'calibration';
export type ScreenId = 'overview' | 'failures' | 'unit' | 'queries';
export type TimeRange = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
export type LiveWavelength = 'both' | 'first' | 'second';
export type QueryView = 'table' | 'chart';
export interface Choice<T extends string | number> { value: T; label: string }
export interface OverviewState {
  range: TimeRange;
  purp: Record<Purpose, boolean>;
}
