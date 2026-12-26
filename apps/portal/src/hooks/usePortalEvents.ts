import { useEffect, useState } from 'react';
import { CancelledError, type Query, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { portalApiUrl, portalFetch, PortalApiError } from '../api/client';
import { isPrivatePortalQuery } from '../api/private-query';
import type { PortalMe } from '@shared/portal-types';

const REFRESH_WINDOW_MS = 50;
const STALLED_READ_MS = 5000;
const SLOW_READ_MS = 30000;
const MAX_READ_MS = 300000;

interface PendingRead {
  refreshAfter: boolean;
  delay: number;
  timer?: ReturnType<typeof setTimeout>;
}

function isNonRevokingAccessChange(event: Event): boolean {
  const data = 'data' in event ? event.data : undefined;
  if (typeof data !== 'string' || !data) return false;
  try {
    const parsed: unknown = JSON.parse(data);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'revoked' in parsed &&
      parsed.revoked === false
    );
  } catch {
    return false;
  }
}

export function usePortalEvents() {
  const { reporter, reconcileSession } = useAuth();
  const client = useQueryClient();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    setOffline(false);
    if (!reporter) return;
    const abort = new AbortController();
    let events: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = 1000;
    let checking = false;
    let disconnected = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Map<Promise<unknown>, PendingRead>();

    function cancelRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      for (const read of pending.values()) clearTimeout(read.timer);
      pending.clear();
    }

    function watchLiveRead(query: Query, refreshAfter: boolean, retryDelay?: number) {
      const request = query.promise;
      if (!request || query.state.fetchStatus !== 'fetching') return;

      const existing = pending.get(request);
      const delay =
        existing?.delay ??
        retryDelay ??
        (query.state.fetchMeta?.fetchMore ? SLOW_READ_MS : STALLED_READ_MS);
      const restart = () => {
        if (!pending.delete(request) || query.promise !== request || !query.isActive()) return;
        // A pending first load would otherwise be reused. Preserve the cursor direction
        // if the stalled request was loading another page.
        const meta = query.state.fetchMeta;
        void query.cancel({ revert: true });
        // As with invalidateQueries, the observer handles request errors.
        void query.fetch(undefined, { meta: meta ?? undefined }).catch(() => undefined);
        // Give slow multi-page reads more time if hints continue arriving.
        const nextDelay = Math.min(MAX_READ_MS, Math.max(SLOW_READ_MS, delay * 2));
        watchLiveRead(query, Boolean(meta?.fetchMore), nextDelay);
      };

      if (existing) {
        existing.refreshAfter ||= refreshAfter;
        // A replacement gets a longer deadline, and only if a new hint arrives.
        existing.timer ??= setTimeout(restart, delay);
        return;
      }

      const read: PendingRead = { refreshAfter, delay };
      pending.set(request, read);
      if (retryDelay === undefined) read.timer = setTimeout(restart, delay);

      const settled = (result: unknown) => {
        clearTimeout(read.timer);
        if (!pending.delete(request) || !query.isActive()) return;
        if (result instanceof CancelledError) {
          // Load more supersedes a refresh but only fetches the next page.
          if (query.state.fetchMeta?.fetchMore && query.promise !== request)
            watchLiveRead(query, true);
        } else if (read.refreshAfter) {
          void client.invalidateQueries({ predicate: (candidate) => candidate === query });
          watchLiveRead(query, false);
        }
      };
      void request.then(settled, settled);
    }

    function invalidate(immediate = false) {
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      const active = client
        .getQueryCache()
        .findAll({ predicate: isPrivatePortalQuery, type: 'active' });
      const previous = active.map((query) => query.promise);
      void client.invalidateQueries(
        { predicate: isPrivatePortalQuery },
        { cancelRefetch: immediate }
      );
      // A read reused by invalidation may return a snapshot from before the hint.
      active.forEach((query, i) => watchLiveRead(query, query.promise === previous[i]));
    }

    function stop() {
      cancelRefresh();
      abort.abort();
      clearTimeout(retryTimer);
      events?.close();
      events = null;
    }
    function schedule(retry: () => void) {
      if (abort.signal.aborted || retryTimer !== undefined) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        retry();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
    async function recover(source: EventSource) {
      if (checking || abort.signal.aborted || source !== events) return;
      checking = true;
      try {
        const me = await portalFetch<{ reporter?: PortalMe }>('/me', { signal: abort.signal });
        if (abort.signal.aborted || source !== events) return;
        // Another tab signed in to a different account and replaced the session cookie.
        if (me.reporter?.id !== reporter?.id) {
          stop();
          void reconcileSession();
          return;
        }
        if (source.readyState === EventSource.CLOSED) schedule(connect);
      } catch (error) {
        if (abort.signal.aborted || source !== events) return;
        if (error instanceof PortalApiError && error.status === 401) {
          stop();
          window.dispatchEvent(new Event('bugpin:portal-session-expired'));
        } else if (source.readyState === EventSource.CLOSED) {
          schedule(() => void recover(source));
        }
      } finally {
        checking = false;
      }
    }
    function connect() {
      if (abort.signal.aborted) return;
      events?.close();
      const source = new EventSource(portalApiUrl('/events'), { withCredentials: true });
      events = source;
      const scheduleRefresh = () => {
        if (source !== events || refreshTimer !== undefined) return;
        // Anchor the window to the first hint so a continuous stream cannot postpone it.
        refreshTimer = setTimeout(() => invalidate(), REFRESH_WINDOW_MS);
      };
      source.addEventListener('report.updated', scheduleRefresh);
      source.addEventListener('message.created', scheduleRefresh);
      source.addEventListener('workflow.updated', scheduleRefresh);
      source.addEventListener('access.changed', (event) => {
        if (source !== events) return;
        if (isNonRevokingAccessChange(event)) invalidate(true);
        else {
          cancelRefresh();
          void client.resetQueries({ predicate: isPrivatePortalQuery });
        }
      });
      source.onopen = () => {
        if (abort.signal.aborted || source !== events) return;
        setOffline(false);
        retryDelay = 1000;
        if (disconnected) {
          disconnected = false;
          invalidate(true);
        }
      };
      source.onerror = () => {
        if (abort.signal.aborted || source !== events) return;
        disconnected = true;
        setOffline(true);
        return recover(source);
      };
    }
    connect();
    return stop;
  }, [reporter?.id, client]);
  return Boolean(reporter) && offline;
}
