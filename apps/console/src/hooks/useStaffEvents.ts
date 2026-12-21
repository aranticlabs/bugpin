import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { STAFF_EVENT_TYPES } from '@shared/staff-events';
import { apiUrl } from '../api/base';

export function useStaffEvents(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    let source: EventSource;
    let connected = false;
    let stopped = false;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const invalidate = (event: MessageEvent<string>) => {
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
      for (const queryKey of [
        ['report', hint.reportId],
        ['reporterMessages', hint.reportId],
        ['report-history', hint.reportId],
        ['reports'],
        ['feedback'],
        ['reporter-activity-count'],
        ['dashboard'],
        ['dashboard-stats'],
        ['report-view-counts'],
        ['pinned-projects'],
      ])
        void queryClient.invalidateQueries({ queryKey });
    };
    const connect = () => {
      if (stopped) return;
      const current = new EventSource(apiUrl('/events'));
      source = current;
      current.onopen = () => {
        if (stopped || current !== source) return;
        if (connected) void queryClient.invalidateQueries();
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
      source.close();
    };
  }, [enabled, queryClient]);
}
