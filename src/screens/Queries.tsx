import { useEffect, useState } from 'react';
import { loadQuerySchema } from '../lib/api/queryConsole';
import type { QuerySchemaConnected } from '../lib/api/queryConsole';
import { LiveQueries } from './LiveQueries';
import { LiveUnavailable } from '../components/LiveStatus';
import { liveIssueFromError, NOT_CONNECTED, type LiveIssue } from '../lib/liveStatus';

type SchemaState = { kind: 'loading' } | { kind: 'failed'; issue: LiveIssue } | { kind: 'connected'; schema: QuerySchemaConnected };

export default function Queries() {
  const [state, setState] = useState<SchemaState>({ kind: 'loading' });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadQuerySchema(controller.signal).then(response => {
      setState(response.data_source === 'test_database' ? { kind: 'connected', schema: response } : { kind: 'failed', issue: NOT_CONNECTED });
    }).catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setState({ kind: 'failed', issue: liveIssueFromError(error) });
    });
    return () => controller.abort();
  }, [retry]);

  if (state.kind === 'connected') return <LiveQueries schema={state.schema} />;
  return <>
    <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, fontWeight: 650, letterSpacing: '-0.02em' }}>Query console</h1>
    <LiveUnavailable
      issue={state.kind === 'failed' ? state.issue : null}
      onRetry={() => { setState({ kind: 'loading' }); setRetry(value => value + 1); }}
      what="the query console"
    />
  </>;
}
