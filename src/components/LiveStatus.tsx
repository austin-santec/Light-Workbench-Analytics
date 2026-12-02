import { liveIssueMessage, type LiveIssue } from '../lib/liveStatus';

/** Page-level replacement for all data when the test database cannot be reached. */
export function LiveUnavailable({ issue, onRetry, what = 'this page' }: { issue: LiveIssue | null; onRetry?: () => void; what?: string }) {
  return <section className="live-unavailable" role={issue ? 'alert' : 'status'} aria-label="Live data status">
    <strong>{issue ? `No data for ${what}` : 'Connecting to the test database…'}</strong>
    {issue && <span>{liveIssueMessage(issue)}</span>}
    {issue && onRetry && <button type="button" onClick={onRetry}>Retry</button>}
  </section>;
}

/** Panel-level loading or failure message, never synthetic values. */
export function PanelStatus({ state, onRetry }: { state: { kind: 'loading' } | { kind: 'failed'; issue: LiveIssue }; onRetry?: () => void }) {
  return <div className="panel-status" role="status">
    {state.kind === 'loading' ? <span>Loading live test data…</span> : <>
      <span>{liveIssueMessage(state.issue)}</span>
      {onRetry && <button type="button" onClick={onRetry}>Retry</button>}
    </>}
  </div>;
}
