import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { useStaffEvents } from '../../src/hooks/useStaffEvents';
import { createTestQueryClient, renderWithQuery } from '../utils';

class TestEventSource extends EventTarget {
  static CLOSED = 2;
  readyState = 0;
  onerror: (() => void) | null = null;
  static instances: TestEventSource[] = [];
  onopen: (() => void) | null = null;
  close = vi.fn();
  report(reportId: string, type = 'report.updated') {
    this.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify({ reportId, projectId: 'p1' }) })
    );
  }

  constructor(readonly url: string) {
    super();
    TestEventSource.instances.push(this);
  }
}

function Harness({ enabled = true }: { enabled?: boolean }) {
  useStaffEvents(enabled);
  return null;
}

function openStream() {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', TestEventSource);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const { unmount } = renderWithQuery(<Harness />, { queryClient });
  const source = TestEventSource.instances[0];
  source.onopen?.();
  return { source, queryClient, invalidate, unmount };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TestEventSource.instances = [];
});

describe('useStaffEvents', () => {
  it('recovers an initial refusal without refetching on the first successful connection', () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', TestEventSource);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderWithQuery(<Harness />, { queryClient });
    const initial = TestEventSource.instances[0];
    initial.readyState = TestEventSource.CLOSED;
    act(() => initial.onerror?.());
    act(() => vi.advanceTimersByTime(1000));
    act(() => TestEventSource.instances[1].onopen?.());
    expect(invalidate).not.toHaveBeenCalled();
    unmount();
  });

  it('recovers closed connections with capped backoff, refetches on reconnect, and cancels retries on unmount', () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', TestEventSource);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderWithQuery(<Harness />, { queryClient });
    const initial = TestEventSource.instances[0];
    act(() => initial.onopen?.());
    expect(invalidate).not.toHaveBeenCalled();
    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      const current = TestEventSource.instances[TestEventSource.instances.length - 1];
      current.readyState = TestEventSource.CLOSED;
      act(() => current.onerror?.());
      const count = TestEventSource.instances.length;
      act(() => vi.advanceTimersByTime(delay - 1));
      expect(TestEventSource.instances).toHaveLength(count);
      act(() => vi.advanceTimersByTime(1));
      expect(TestEventSource.instances).toHaveLength(count + 1);
    }
    const recovered = TestEventSource.instances[TestEventSource.instances.length - 1];
    act(() => recovered.onopen?.());
    initial.report('r1');
    vi.advanceTimersByTime(100);
    expect(invalidate).toHaveBeenCalledOnce();
    recovered.readyState = TestEventSource.CLOSED;
    act(() => recovered.onerror?.());
    const count = TestEventSource.instances.length;
    unmount();
    act(() => vi.advanceTimersByTime(30000));
    expect(TestEventSource.instances).toHaveLength(count);
  });

  it('refreshes only the original query prefixes for a single hint', () => {
    const { source, queryClient, invalidate } = openStream();
    const related = [
      ['report', 'r1'],
      ['reporterMessages', 'r1', 'page'],
      ['report-history', 'r1'],
      ['reports', 'board', { projectId: 'p1' }],
      ['feedback', 'count', 'p1'],
      ['reporter-activity-count'],
      ['dashboard', 'overview', 'p1'],
      ['dashboard-stats'],
      ['report-view-counts'],
      ['pinned-projects'],
    ];
    const unrelated = [
      ['report', 'r10'],
      ['reporterMessages', 'r2'],
      ['report-history', 'r2'],
      ['report'],
      ['recent-reports'],
      ['project-summaries'],
      ['settings', 'workflow'],
    ];
    for (const key of [...related, ...unrelated]) queryClient.setQueryData(key, 1);

    source.report('r1', 'message.created');
    vi.advanceTimersByTime(32);

    expect(invalidate).toHaveBeenCalledOnce();
    for (const key of related) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of unrelated) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it('batches a burst without postponing the first refresh or losing a later change', async () => {
    const { source, queryClient, invalidate } = openStream();
    let revision = 0;
    const queryFn = vi.fn(async () => {
      const version = ++revision;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return version;
    });
    const observer = new QueryObserver(queryClient, {
      queryKey: ['reports', 'board'],
      initialData: 0,
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => {});
    for (let i = 0; i < 100; i++) {
      queryClient.setQueryData(['report-history', 'r' + i], i);
      source.report('r' + i);
    }
    vi.advanceTimersByTime(25);
    source.report('r0', 'reporter_activity.changed');
    vi.advanceTimersByTime(7);
    expect(queryFn).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledOnce();
    for (let i = 0; i < 100; i++) {
      expect(queryClient.getQueryState(['report-history', 'r' + i])?.isInvalidated).toBe(true);
    }

    // Another hint arrives before the first request finishes.
    queryClient.setQueryData(['report-history', 'r1'], 'fresh');
    source.report('r0', 'reporter_activity.changed');
    await vi.advanceTimersByTimeAsync(150);
    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data).toBe(2);
    expect(queryClient.getQueryState(['report-history', 'r1'])?.isInvalidated).toBe(false);
    unsubscribe();
  });

  it('lets the full reconnect refresh cover pending hints, then accepts new ones', () => {
    const { source, invalidate } = openStream();
    expect(source.url).toBe('/api/v2/events');
    expect(invalidate).not.toHaveBeenCalled();
    source.report('r1');
    source.onopen?.();
    vi.advanceTimersByTime(100);
    expect(invalidate.mock.calls).toEqual([[]]);
    source.report('r2');
    vi.advanceTimersByTime(100);
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('marks pending data stale on unmount without refetching or handling late events', () => {
    const { source, queryClient, invalidate, unmount } = openStream();
    const queryFn = vi.fn(async () => 1);
    const observer = new QueryObserver(queryClient, {
      queryKey: ['reports'],
      initialData: 0,
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => {});
    source.report('r1');
    unmount();
    expect(source.close).toHaveBeenCalledOnce();
    expect(queryClient.getQueryState(['reports'])?.isInvalidated).toBe(true);
    source.report('r2');
    vi.advanceTimersByTime(100);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(queryFn).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('ignores malformed hints without scheduling a refresh', () => {
    const { source, invalidate } = openStream();
    for (const data of [
      '{broken',
      'null',
      '{"reportId":"r1"}',
      '{"reportId":1,"projectId":"p1"}',
      '{"reportId":"r1","projectId":1}',
    ]) {
      source.dispatchEvent(new MessageEvent('report.updated', { data }));
    }
    vi.advanceTimersByTime(100);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each([
    [
      'priorities.updated',
      [
        ['settings', 'priorities'],
        ['project-priorities'],
        ['reports'],
        ['dashboard'],
        ['dashboard-stats'],
      ],
    ],
    [
      'categories.updated',
      [
        ['settings', 'categories'],
        ['project-categories'],
        ['widget-profiles'],
        ['reports'],
        ['dashboard'],
      ],
    ],
    ['channels.updated', [['settings', 'channels'], ['project-channels'], ['reports']]],
  ])('refreshes the data behind a %s hint', (type, queryKeys) => {
    const { source, invalidate } = openStream();
    source.dispatchEvent(new MessageEvent(type, { data: '{}' }));
    expect(invalidate).toHaveBeenCalledTimes(queryKeys.length);
    for (const queryKey of queryKeys) expect(invalidate).toHaveBeenCalledWith({ queryKey });
  });

  it.each([true, false])('keeps workflow refresh scope for layoutOnly=%s', (layoutOnly) => {
    const { source, invalidate } = openStream();
    source.dispatchEvent(
      new MessageEvent('workflow.updated', { data: JSON.stringify({ layoutOnly }) })
    );
    const keys = [['settings', 'workflow'], ['project-workflow']];
    if (!layoutOnly) {
      keys.push(
        ['reports'],
        ['report-view-counts'],
        ['pinned-projects'],
        ['project-summaries'],
        ['dashboard'],
        ['dashboard-stats']
      );
    }
    expect(invalidate).toHaveBeenCalledTimes(keys.length);
    for (const queryKey of keys) expect(invalidate).toHaveBeenCalledWith({ queryKey });
  });

  it('opens no stream while staff data is unavailable', () => {
    vi.stubGlobal('EventSource', TestEventSource);
    renderWithQuery(<Harness enabled={false} />);
    expect(TestEventSource.instances).toHaveLength(0);
  });
});
