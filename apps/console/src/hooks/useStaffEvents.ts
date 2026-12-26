import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { STAFF_EVENT_TYPES } from '@shared/staff-events';
import { apiUrl } from '../api/base';

const REPORT_BATCH_MS = 32;
const sharedReportQueries = new Set([
  'reports',
  'feedback',
  'reporter-activity-count',
  'dashboard',
  'dashboard-stats',
  'report-view-counts',
  'pinned-projects',
]);

export function useStaffEvents(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    let source: EventSource;
    let connected = false;
    let stopped = false;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let batchTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingReports = new Set<string>();

    const flushReports = () => {
      batchTimer = undefined;
      if (!pendingReports.size) return;
      const reportIds = pendingReports;
      pendingReports = new Set();
      void queryClient.invalidateQueries({
        // Keep cached data stale on teardown without starting new requests.
        refetchType: stopped ? 'none' : 'active',
        predicate: ({ queryKey: [key, id] }) => {
          if (key === 'report' || key === 'reporterMessages' || key === 'report-history') {
            return typeof id === 'string' && reportIds.has(id);
          }
          return typeof key === 'string' && sharedReportQueries.has(key);
        },
      });
    };

    const invalidate = (event: MessageEvent<string>) => {
      if (stopped || event.currentTarget !== source) return;
      let hint: unknown;
      try {
        hint = JSON.parse(event.data);
      } catch {
        return;
      }
      if (event.type === 'priorities.updated') {
        void queryClient.invalidateQueries({ queryKey: ['settings', 'priorities'] });
        void queryClient.invalidateQueries({ queryKey: ['project-priorities'] });
        for (const queryKey of [['reports'], ['dashboard'], ['dashboard-stats']]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        return;
      }
      if (event.type === 'categories.updated') {
        for (const queryKey of [
          ['settings', 'categories'],
          ['project-categories'],
          ['widget-profiles'],
          ['reports'],
          ['dashboard'],
        ]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        return;
      }
      if (event.type === 'channels.updated') {
        void queryClient.invalidateQueries({ queryKey: ['settings', 'channels'] });
        void queryClient.invalidateQueries({ queryKey: ['project-channels'] });
        void queryClient.invalidateQueries({ queryKey: ['reports'] });
        return;
      }
      if (event.type === 'workflow.updated') {
        void queryClient.invalidateQueries({ queryKey: ['settings', 'workflow'] });
        void queryClient.invalidateQueries({ queryKey: ['project-workflow'] });
        const layoutOnly =
          typeof hint === 'object' &&
          hint !== null &&
          'layoutOnly' in hint &&
          hint.layoutOnly === true;
        if (!layoutOnly) {
          // Every count that depends on which statuses count as Open, Resolved or Closed.
          for (const queryKey of [
            ['reports'],
            ['report-view-counts'],
            ['pinned-projects'],
            ['project-summaries'],
            ['dashboard'],
            ['dashboard-stats'],
          ]) {
            void queryClient.invalidateQueries({ queryKey });
          }
        }
        return;
      }
      if (
        !hint ||
        typeof hint !== 'object' ||
        !('reportId' in hint) ||
        typeof hint.reportId !== 'string' ||
        !('projectId' in hint) ||
        typeof hint.projectId !== 'string'
      )
        return;
      // Bulk moves emit one hint per card. A fixed window also flushes during a steady stream.
      pendingReports.add(hint.reportId);
      batchTimer ??= setTimeout(flushReports, REPORT_BATCH_MS);
    };
    const connect = () => {
      if (stopped) return;
      const current = new EventSource(apiUrl('/events'));
      source = current;
      current.onopen = () => {
        if (stopped || current !== source) return;
        if (connected) {
          clearTimeout(batchTimer);
          batchTimer = undefined;
          pendingReports.clear();
          void queryClient.invalidateQueries();
        }
        connected = true;
        attempts = 0;
      };
      current.onerror = () => {
        if (stopped || current !== source || current.readyState !== EventSource.CLOSED) return;
        current.close();
        clearTimeout(retry);
        retry = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempts++, 5), 30000));
      };
      for (const type of STAFF_EVENT_TYPES) current.addEventListener(type, invalidate);
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(batchTimer);
      flushReports();
      source.close();
    };
  }, [enabled, queryClient]);
}
