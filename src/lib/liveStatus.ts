/** Why live test-database data is not shown. The app never substitutes synthetic data (owner decision 2026-12-02). */
export type LiveIssue =
  | { kind: 'not_connected' | 'backend_unreachable' | 'invalid_response' | 'request_failed' }
  | { kind: 'database_error'; code: string };

export type LiveLoad<T> =
  | { kind: 'loading' }
  | { kind: 'failed'; issue: LiveIssue }
  | { kind: 'connected'; data: T };

export const NOT_CONNECTED: LiveIssue = { kind: 'not_connected' };

/** Maps any client error (RunActivity, UnitLookup, QueryConsole, …) or a network TypeError to one issue. */
export function liveIssueFromError(error: unknown): LiveIssue {
  if (error instanceof TypeError) return { kind: 'backend_unreachable' };
  if (error instanceof Error && 'kind' in error) {
    const kind = (error as Error & { kind: unknown }).kind;
    const code = (error as Error & { code?: unknown; detail?: { code?: unknown } }).code ?? (error as Error & { detail?: { code?: unknown } }).detail?.code;
    if (kind === 'database' && typeof code === 'string' && code) return { kind: 'database_error', code };
    if (kind === 'unreachable') return { kind: 'backend_unreachable' };
    if (kind === 'invalid_response') return { kind: 'invalid_response' };
  }
  return { kind: 'request_failed' };
}

export function liveIssueMessage(issue: LiveIssue): string {
  switch (issue.kind) {
    case 'not_connected': return 'Live reporting is off in the backend. Start it with the reporting settings to see test-database data.';
    case 'backend_unreachable': return 'Backend not reachable on 127.0.0.1:8000. Start it from backend/ with python -m app, then retry.';
    case 'database_error': return `The test database check failed (${issue.code}). Check the database connection, then retry.`;
    case 'invalid_response': return 'The backend returned a response this page does not recognize.';
    case 'request_failed': return 'The request to the backend failed. Retry, or check the backend window for errors.';
  }
}
