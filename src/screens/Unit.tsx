import { unitRouteFromHash, liveUnitLink } from '../lib/routes';
import { useCallback, useEffect, useState } from 'react';
import { searchUnits } from '../lib/api/unitLookup';
import { LiveUnitView } from '../components/unit/LiveUnitView';
import { LiveUnavailable } from '../components/LiveStatus';
import { liveIssueFromError, NOT_CONNECTED, type LiveIssue } from '../lib/liveStatus';

type ConnectionState =
  | { kind: 'checking' }
  | { kind: 'live' }
  | { kind: 'failed'; issue: LiveIssue };

function setUnitSidebarMode(connected: boolean): void {
  window.dispatchEvent(new CustomEvent('lwa-unit-context', { detail: { connected } }));
}

export default function Unit() {
  const [route, setRoute] = useState(unitRouteFromHash);
  const [connection, setConnection] = useState<ConnectionState>({ kind: 'checking' });
  const [retry, setRetry] = useState(0);

  const navigate = useCallback((unitId: number | null, runId: number | null, mode: 'push' | 'replace' = 'push') => {
    const href = unitId === null ? '#/unit' : liveUnitLink(unitId, runId);
    history[mode === 'replace' ? 'replaceState' : 'pushState'](null, '', href);
    setRoute(unitRouteFromHash(href));
  }, []);

  useEffect(() => {
    const sync = () => setRoute(unitRouteFromHash());
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const probe = route.serial?.trim() && route.serial.trim().length >= 2 ? route.serial.trim() : 'probe';
    searchUnits(probe, controller.signal).then(result => {
      if (result.data_source === 'test_database') {
        setConnection({ kind: 'live' });
        setUnitSidebarMode(true);
      } else {
        setConnection({ kind: 'failed', issue: NOT_CONNECTED });
        setUnitSidebarMode(false);
      }
    }).catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setConnection({ kind: 'failed', issue: liveIssueFromError(error) });
      setUnitSidebarMode(false);
    });
    return () => controller.abort();
    // Connection is checked once per mounted Unit screen and on Retry. Live searches have their own requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retry]);

  if (route.malformed) return <section className="empty-state" role="status"><h1>Unit or run not found</h1><p>The URL contains a malformed unit or run ID.</p><a className="lnk empty-action" href="#/unit">Return to unit lookup</a></section>;
  if (connection.kind === 'live') return <LiveUnitView route={route} onNavigate={navigate} />;
  return <>
    <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, fontWeight: 650, letterSpacing: '-0.02em' }}>Unit lookup</h1>
    <LiveUnavailable
      issue={connection.kind === 'failed' ? connection.issue : null}
      onRetry={() => { setConnection({ kind: 'checking' }); setRetry(value => value + 1); }}
      what="unit lookup"
    />
  </>;
}
