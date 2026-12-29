import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { InfiniteData } from '@tanstack/react-query';
import type { PaginatedResponse, Report, ReportStatus } from '@shared/types';
import { DEFAULT_WORKFLOW_SETTINGS, type WorkflowSettings } from '@shared/workflow';
import { server } from '../../mocks/server';
import { mockReports as untypedReports } from '../../mocks/handlers';
import { renderWithProviders } from '../../utils';
import { Reports } from '../../../src/pages/workspace/Reports';
import type { DraggableReportBoard as DraggableReportBoardType } from '../../../src/components/report-board/DraggableReportBoard';

type DraggableProps = ComponentProps<typeof DraggableReportBoardType<Report>>;

// The shared mocks keep statuses and priorities as plain strings.
const mockReports = untypedReports as unknown as Report[];

// jsdom has no layout, so the drag sensors cannot run; the board's drop callback is driven directly.
const board: { props: DraggableProps | null } = { props: null };

vi.mock('../../../src/components/report-board/DraggableReportBoard', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../../src/components/report-board/DraggableReportBoard')
    >();
  const { ReportBoard } = await import('@shared-ui/components/report-board/ReportBoard');
  return {
    ...original,
    DraggableReportBoard: (props: DraggableProps) => {
      board.props = props;
      const { onReorder: _onReorder, ...rest } = props;
      return <ReportBoard {...rest} />;
    },
  };
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

interface Move {
  id: string;
  body: Record<string, unknown>;
}

/** A fake server that keeps each column in order and applies the moves it accepts */
function boardServer() {
  const columns: Record<ReportStatus, Report[]> = {
    open: mockReports.filter((report) => report.status === 'open'),
    in_progress: mockReports.filter((report) => report.status === 'in_progress'),
    resolved: [],
    closed: [],
  };
  const moves: Move[] = [];
  const listRequests: URLSearchParams[] = [];
  let failMoves = false;

  const place = (id: string, status: ReportStatus, previousId?: unknown, nextId?: unknown) => {
    const report = Object.values(columns)
      .flat()
      .find((candidate) => candidate.id === id);
    if (!report) return;
    for (const key of Object.keys(columns) as ReportStatus[]) {
      columns[key] = columns[key].filter((candidate) => candidate.id !== id);
    }
    columns[status] ??= [];
    const target = columns[status];
    const previousIndex = target.findIndex((candidate) => candidate.id === previousId);
    const nextIndex = target.findIndex((candidate) => candidate.id === nextId);
    const index = previousIndex !== -1 ? previousIndex + 1 : nextIndex !== -1 ? nextIndex : 0;
    target.splice(index, 0, { ...report, status });
  };

  server.use(
    http.get('/api/v2/user-preferences/me', () =>
      HttpResponse.json({ success: true, preferences: { reportsView: 'board' } })
    ),
    http.get('/api/v2/reports', ({ request }) => {
      const params = new URL(request.url).searchParams;
      listRequests.push(params);
      const data = (params.get('status') ?? '')
        .split(',')
        .flatMap((status) => columns[status as ReportStatus] ?? []);
      return HttpResponse.json({
        success: true,
        data,
        total: data.length,
        page: 1,
        limit: 20,
        totalPages: 1,
        nextCursor: null,
      });
    }),
    http.post('/api/v2/reports/bulk-board-position', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown> & { ids: string[] };
      moves.push({ id: body.ids.join(','), body });
      if (failMoves) {
        return HttpResponse.json(
          { success: false, error: 'NOT_FOUND', message: 'Report not found' },
          { status: 404 }
        );
      }
      body.ids.forEach((id, index) =>
        place(
          id,
          body.status as ReportStatus,
          index === 0 ? body.previousId : body.ids[index - 1],
          body.nextId
        )
      );
      return HttpResponse.json({ success: true, reports: [] });
    }),
    http.post('/api/v2/reports/bulk-update', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      moves.push({ id: 'bulk-update', body });
      return HttpResponse.json({ success: true, updated: 2 });
    }),
    http.patch('/api/v2/reports/:id/board-position', async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      moves.push({ id: String(params.id), body });
      if (failMoves) {
        return HttpResponse.json(
          { success: false, error: 'NOT_FOUND', message: 'Report not found' },
          { status: 404 }
        );
      }
      place(String(params.id), body.status as ReportStatus, body.previousId, body.nextId);
      return HttpResponse.json({ success: true, report: {} });
    }),
    http.patch('/api/v2/reports/:id', async ({ params, request }) => {
      const body = (await request.json()) as { status: ReportStatus };
      moves.push({ id: String(params.id), body });
      place(String(params.id), body.status);
      return HttpResponse.json({ success: true, report: {} });
    })
  );

  return {
    moves,
    listRequests,
    failNextMoves: () => {
      failMoves = true;
    },
  };
}

function cardTitles(columnName: RegExp): string[] {
  return within(screen.getByRole('region', { name: columnName }))
    .queryAllByRole('button', { name: /^Open / })
    .map((button) => button.getAttribute('aria-label')?.replace(/^Open /, '') ?? '');
}

/** Names of the board's columns, left to right */
function columnNames(): string[] {
  return screen
    .getAllByRole('region')
    .map((region) => region.getAttribute('aria-label') ?? '')
    .filter((label) => /, \d+ reports?$/.test(label))
    .map((label) => label.split(',')[0]!);
}

function report(id: string): Report {
  const found = mockReports.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Unknown report ${id}`);
  return found;
}

async function drop(
  id: string,
  placement: { status: ReportStatus; previousId: string | null; nextId: string | null },
  origin: { status: ReportStatus; previousId: string | null; nextId: string | null }
) {
  await waitFor(() => expect(board.props).not.toBeNull());
  await act(async () => {
    board.props?.onReorder(report(id), placement, origin);
  });
}

describe('reports board moves', () => {
  beforeEach(() => {
    window.localStorage.clear();
    board.props = null;
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });
  afterEach(() => window.localStorage.clear());

  it('saves a drop between its neighbors and shows the card there', async () => {
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });

    await drop(
      'report-1',
      { status: 'in_progress', previousId: null, nextId: 'report-2' },
      { status: 'open', previousId: null, nextId: 'report-3' }
    );

    await waitFor(() =>
      expect(cardTitles(/^In Progress/)).toEqual(['Button not working', 'Page layout broken'])
    );
    await waitFor(() =>
      expect(api.moves).toEqual([
        {
          id: 'report-1',
          body: {
            status: 'in_progress',
            previousId: null,
            nextId: 'report-2',
          },
        },
      ])
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Moved "Button not working" to In Progress',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) })
      )
    );
  });

  it('saves the sorted order only for the reports the board shows, then switches to Manual', async () => {
    const api = boardServer();
    renderWithProviders(<Reports />, {
      initialEntries: [
        '/reports?sort=priority&dir=desc&status=open,in_progress&priority=high,bogus&projectId=project-1&assignedTo=__me__&search=crash',
      ],
    });
    await screen.findByRole('region', { name: /^Open, / });

    await drop(
      'report-3',
      { status: 'open', previousId: null, nextId: 'report-1' },
      { status: 'open', previousId: 'report-1', nextId: null }
    );

    await waitFor(() => expect(api.moves).toHaveLength(1));
    expect(api.moves[0].body.adoptSort).toEqual({
      sortBy: 'priority',
      sortOrder: 'desc',
      scope: {
        projectId: 'project-1',
        status: ['open', 'in_progress'],
        statusCategory: 'open',
        priority: ['high'],
        assignedTo: '__me__',
        search: 'crash',
      },
    });
    await waitFor(() =>
      expect(api.listRequests.some((params) => params.get('sortBy') === 'position')).toBe(true)
    );
    expect(toast.success).toHaveBeenCalledWith('Switched the board to Manual order');
  });

  it('puts only the failed card back where it was', async () => {
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    expect(cardTitles(/^Open/)).toEqual(['Button not working', 'Form validation issue']);
    api.failNextMoves();

    await drop(
      'report-1',
      { status: 'resolved', previousId: null, nextId: null },
      { status: 'open', previousId: null, nextId: 'report-3' }
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Report not found'));
    expect(cardTitles(/^Resolved/)).toEqual([]);
    expect(cardTitles(/^Open/)).toEqual(['Button not working', 'Form validation issue']);
  });

  it('undoes a menu move back to the spot the card came from', async () => {
    const user = userEvent.setup();
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

    await user.click(
      await screen.findByRole('button', { name: 'Actions for Form validation issue' })
    );
    await user.click(await screen.findByRole('menuitem', { name: /Closed/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    const [, options] = vi.mocked(toast.success).mock.calls[0];
    const action = (options as { action?: { onClick: () => void } }).action;
    await act(async () => action?.onClick());

    await waitFor(() => expect(api.moves).toHaveLength(2));
    expect(api.moves[1]).toEqual({
      id: 'report-3',
      body: {
        status: 'open',
        previousId: 'report-1',
        nextId: null,
      },
    });
    await waitFor(() =>
      expect(cardTitles(/^Open/)).toEqual(['Button not working', 'Form validation issue'])
    );
  });
});

describe('reports board selection', () => {
  beforeEach(() => {
    window.localStorage.clear();
    board.props = null;
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });
  afterEach(() => window.localStorage.clear());

  it('selects cards with Cmd + click and changes them from the bulk bar', async () => {
    const user = userEvent.setup();
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

    fireEvent.click(await screen.findByRole('button', { name: 'Open Button not working' }), {
      metaKey: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open Page layout broken' }), {
      metaKey: true,
    });

    expect(await screen.findByText('2 reports selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Set Status' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Resolved' }));

    await waitFor(() =>
      expect(api.moves).toEqual([
        {
          id: 'bulk-update',
          body: { ids: ['report-1', 'report-2'], updates: { status: 'resolved' } },
        },
      ])
    );
    await waitFor(() => expect(screen.queryByText(/reports? selected$/)).not.toBeInTheDocument());
  });

  it('selects and deselects a card from its menu', async () => {
    const user = userEvent.setup();
    boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

    await user.click(await screen.findByRole('button', { name: 'Actions for Button not working' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));
    expect(await screen.findByText('1 report selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actions for Button not working' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deselect' }));
    await waitFor(() => expect(screen.queryByText('1 report selected')).not.toBeInTheDocument());
  });

  it('moves the selected cards together as one block', async () => {
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderGroup).toBeDefined());

    await act(async () => {
      board.props?.onReorderGroup?.([report('report-1'), report('report-3')], {
        status: 'in_progress',
        previousId: 'report-2',
        nextId: null,
      });
    });

    await waitFor(() =>
      expect(cardTitles(/^In Progress/)).toEqual([
        'Page layout broken',
        'Button not working',
        'Form validation issue',
      ])
    );
    expect(cardTitles(/^Open/)).toEqual([]);
    await waitFor(() =>
      expect(api.moves).toEqual([
        {
          id: 'report-1,report-3',
          body: {
            ids: ['report-1', 'report-3'],
            status: 'in_progress',
            previousId: 'report-2',
            nextId: null,
          },
        },
      ])
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Moved 2 reports to In Progress', {
        description: undefined,
      })
    );
  });

  async function pendingMove() {
    boardServer();
    let disconnect!: () => void;
    const pending = new Promise<Response>((resolve) => {
      disconnect = () => resolve(HttpResponse.error());
    });
    server.use(
      http.post('/api/v2/reports/bulk-board-position', () => pending),
      http.patch('/api/v2/reports/:id/board-position', () => pending)
    );
    const { queryClient } = renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await screen.findByRole('region', { name: 'In Progress, 1 report' });
    // The test must observe rollback itself, before a successful list refetch can mask a bug.
    vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    function column(status: string) {
      const queryKey = ['reports', 'board', status];
      const [[key]] = queryClient.getQueriesData({ queryKey });
      const read = () => queryClient.getQueryData<InfiniteData<PaginatedResponse<Report>>>(key)!;
      return {
        read,
        refetch: () => queryClient.refetchQueries({ queryKey: key }),
        seed(pages: Report[][]) {
          const total = new Set(pages.flat().map((item) => item.id)).size;
          queryClient.setQueryData(key, {
            pageParams: pages.map((_, i) => (i ? String(i) : null)),
            pages: pages.map((data, i) => ({ ...read().pages[0], data, total, page: i + 1 })),
          });
        },
        ids: () => read().pages.flatMap((page) => page.data.map((item) => item.id)),
        totals: () => read().pages.map((page) => page.total),
        writes: () => queryClient.getQueryState(key)!.dataUpdateCount,
      };
    }
    return { open: column('open'), progress: column('in_progress'), disconnect };
  }

  it('batches mixed sources and rolls back only their cards on a dropped connection', async () => {
    const { open, progress, disconnect } = await pendingMove();
    const [first, second, third] = ['report-1', 'report-2', 'report-3'].map(report);
    const anchor = { ...second, id: 'anchor', title: 'Anchor' };
    await act(async () => {
      open.seed([[first], [first, third]]);
      progress.seed([[second, anchor]]);
    });
    const writes = [open.writes(), progress.writes()];
    await act(async () => {
      board.props!.onReorderGroup!([first, third, second], {
        status: 'in_progress',
        previousId: 'gone',
        nextId: null,
      });
    });
    await waitFor(() => expect(progress.ids()).toEqual(['anchor', first.id, third.id, second.id]));
    expect(open.ids()).toEqual([]);
    expect(open.totals()).toEqual([0, 0]);
    expect(progress.totals()).toEqual([4]);
    expect([open.writes(), progress.writes()]).toEqual(writes.map((n) => n + 1));

    // Another update arrives before the POST fails.
    const newer = { ...first, id: 'newer', title: 'Newer' };
    await act(async () => {
      open.seed([[newer], []]);
      disconnect();
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(open.ids()).toEqual([first.id, third.id, newer.id]);
    expect(open.totals()).toEqual([3, 3]);
    expect(progress.ids()).toEqual([second.id, anchor.id]);
    expect(progress.totals()).toEqual([2]);
    expect([open.writes(), progress.writes()]).toEqual([writes[0] + 3, writes[1] + 2]);
    await waitFor(() =>
      expect(cardTitles(/^Open/)).toEqual([first.title, third.title, newer.title])
    );
  });

  it.each(['partial', 'full', 'overlapping pages'])(
    'restores only missing cards after a source refetch (%s)',
    async (restored) => {
      const { open, progress, disconnect } = await pendingMove();
      const [first, second, third] = ['report-1', 'report-2', 'report-3'].map(report);
      const lead = { ...first, id: 'lead', title: 'Lead' };
      const middle = { ...first, id: 'middle', title: 'Middle' };
      const tail = { ...first, id: 'tail', title: 'Tail' };
      await act(async () => open.seed([[lead], [first, middle, third, tail]]));
      await act(async () => {
        board.props!.onReorderGroup!([first, third], {
          status: 'in_progress',
          previousId: second.id,
          nextId: null,
        });
      });
      await waitFor(() => expect(open.ids()).toEqual([lead.id, middle.id, tail.id]));

      // A second mutation can refetch the source before the pending move fails.
      const updated = { ...first, title: 'Edited while saving' };
      const overlap = restored === 'overlapping pages';
      const firstPage = overlap ? [lead, updated] : [lead];
      const remaining = [overlap ? first : updated, middle, tail];
      if (restored !== 'partial') remaining.splice(2, 0, third);
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          const after = new URL(request.url).searchParams.get('after');
          return HttpResponse.json({
            success: true,
            data: after ? remaining : firstPage,
            total: 1 + remaining.length,
            page: after ? 2 : 1,
            limit: 20,
            totalPages: 2,
            nextCursor: after ? null : 'cursor',
          });
        })
      );
      await act(async () => open.refetch());
      expect(open.ids()).toEqual([...firstPage, ...remaining].map((item) => item.id));
      const writes = open.writes();
      disconnect();
      await waitFor(() => expect(toast.error).toHaveBeenCalled());

      expect(open.totals()).toEqual([5, 5]);
      expect(open.read().pageParams).toEqual([null, 'cursor']);
      expect(open.read().pages.map((page) => page.data)).toEqual([
        firstPage,
        overlap ? [middle, third, tail] : [updated, middle, third, tail],
      ]);
      expect(progress.ids()).toEqual([second.id]);
      expect(progress.totals()).toEqual([1]);
      expect(open.writes() - writes).toBeLessThanOrEqual(1);
    }
  );

  it('counts a stale destination card once during a single move and rollback', async () => {
    const { open, progress, disconnect } = await pendingMove();
    const first = report('report-1');
    const second = report('report-2');
    const stale = { ...first, status: second.status };
    await act(async () => progress.seed([[stale], [stale, second]]));
    const writes = progress.writes();
    await act(async () => {
      board.props!.onReorder!(
        first,
        { status: second.status, previousId: second.id, nextId: null },
        { status: first.status, previousId: null, nextId: 'report-3' }
      );
    });
    await waitFor(() => expect(progress.writes()).toBe(writes + 1));
    expect(progress.totals()).toEqual([2, 2]);
    expect(open.totals()).toEqual([1]);
    disconnect();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(progress.ids()).toEqual([second.id]);
    expect(progress.totals()).toEqual([1, 1]);
    expect(open.totals()).toEqual([2]);
  });

  it('keeps the group together at the first visible copy of a stale destination card', async () => {
    const { progress, disconnect } = await pendingMove();
    const [first, second, third] = ['report-1', 'report-2', 'report-3'].map(report);
    const stale = { ...first, status: second.status };
    await act(async () => progress.seed([[stale], [stale, second]]));
    const writes = progress.writes();
    await act(async () => {
      board.props!.onReorderGroup!([first, third], {
        status: 'in_progress',
        previousId: second.id,
        nextId: null,
      });
    });
    await waitFor(() =>
      expect(cardTitles(/^In Progress/)).toEqual([first.title, third.title, second.title])
    );
    expect(progress.writes()).toBe(writes + 1);
    expect(progress.totals()).toEqual([3, 3]);
    disconnect();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(progress.ids()).toEqual([second.id]);
    expect(progress.totals()).toEqual([1, 1]);
    expect(progress.writes()).toBe(writes + 2);
  });

  it('publishes a same-column group once per phase and restores separated cards', async () => {
    const { open, disconnect } = await pendingMove();
    const first = report('report-1');
    const third = report('report-3');
    const second = { ...first, id: 'second', title: 'Second' };
    const last = { ...first, id: 'last', title: 'Last' };
    await act(async () =>
      open.seed([
        [first, second],
        [third, last],
      ])
    );
    const writes = open.writes();
    await act(async () => {
      board.props!.onReorderGroup!([first, third], {
        status: 'open',
        previousId: 'gone',
        nextId: last.id,
      });
    });
    await waitFor(() => expect(open.ids()).toEqual([second.id, first.id, third.id, last.id]));
    expect(open.totals()).toEqual([4, 4]);
    expect(open.writes()).toBe(writes + 1);
    disconnect();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(open.ids()).toEqual([first.id, second.id, third.id, last.id]);
    expect(open.totals()).toEqual([4, 4]);
    expect(open.writes()).toBe(writes + 2);
  });

  it('keeps a dragged column order for the save bar and saves it to the global workflow', async () => {
    const user = userEvent.setup();
    boardServer();
    const puts: { workflow: WorkflowSettings }[] = [];
    server.use(
      http.put('/api/v2/settings', async ({ request }) => {
        puts.push((await request.json()) as { workflow: WorkflowSettings });
        return HttpResponse.json({ success: true, settings: {} });
      }),
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: puts[puts.length - 1]?.workflow ?? DEFAULT_WORKFLOW_SETTINGS,
          projectWorkflows: {},
        })
      )
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));

    // The board shows the new order right away, but nothing is saved until the save bar is used.
    await waitFor(() =>
      expect(columnNames()).toEqual(['In Progress', 'Resolved', 'Open', 'Closed'])
    );
    expect(puts).toHaveLength(0);
    const saveBar = screen.getByRole('region', { name: 'Unsaved changes' });
    await user.click(within(saveBar).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.workflow.statuses.map((status) => status.id)).toEqual([
      'in_progress',
      'resolved',
      'open',
      'closed',
    ]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Column order saved for every project that uses the global workflow'
      )
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument()
    );
    expect(columnNames()).toEqual(['In Progress', 'Resolved', 'Open', 'Closed']);
  });

  it('keeps an order dragged while the previous one is saving', async () => {
    const user = userEvent.setup();
    boardServer();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.put('/api/v2/settings', async () => {
        await pending;
        return HttpResponse.json({ success: true, settings: {} });
      })
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));
    const saveBar = await screen.findByRole('region', { name: 'Unsaved changes' });
    await user.click(within(saveBar).getByRole('button', { name: 'Save changes' }));
    await act(async () => board.props?.onReorderColumns?.(0, 1));
    await act(async () => release());

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument();
    expect(columnNames()).toEqual(['Resolved', 'In Progress', 'Open', 'Closed']);
  });

  it('keeps the dragged order and the save bar while saving it fails', async () => {
    const user = userEvent.setup();
    boardServer();
    server.use(
      http.put('/api/v2/settings', () =>
        HttpResponse.json({ success: false, message: 'Save failed' }, { status: 500 })
      )
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));
    const saveBar = await screen.findByRole('region', { name: 'Unsaved changes' });
    await user.click(within(saveBar).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument();
    expect(columnNames()).toEqual(['In Progress', 'Resolved', 'Open', 'Closed']);
  });

  it('asks about an unsaved column order before switching to the list view', async () => {
    const user = userEvent.setup();
    boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));
    await screen.findByRole('region', { name: 'Unsaved changes' });
    await user.click(screen.getByRole('tab', { name: 'List' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(columnNames()).toEqual(['In Progress', 'Resolved', 'Open', 'Closed']);

    await user.click(screen.getByRole('tab', { name: 'List' }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).getByRole(
        'button',
        { name: 'Discard changes' }
      )
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Open, 2 reports' })).not.toBeInTheDocument()
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument();
  });

  it('asks about an unsaved column order before the tab query parameter changes', async () => {
    const user = userEvent.setup();
    boardServer();
    renderWithProviders(
      <>
        <Link to="/reports?tab=workflow">Switch tab</Link>
        <Reports />
      </>,
      { initialEntries: ['/reports'] }
    );
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));
    await screen.findByRole('region', { name: 'Unsaved changes' });
    await user.click(screen.getByRole('link', { name: 'Switch tab' }));

    expect(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).toBeInTheDocument();
  });

  it('puts the columns back when the dragged order is discarded', async () => {
    const user = userEvent.setup();
    boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(0, 2));
    const saveBar = await screen.findByRole('region', { name: 'Unsaved changes' });
    await user.click(within(saveBar).getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(columnNames()).toEqual(['Open', 'In Progress', 'Resolved', 'Closed'])
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument();
  });

  it('puts every card of a failed group move back where it was', async () => {
    const api = boardServer();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: 'Open, 2 reports' });
    await waitFor(() => expect(board.props?.onReorderGroup).toBeDefined());
    api.failNextMoves();

    await act(async () => {
      board.props?.onReorderGroup?.([report('report-1'), report('report-3')], {
        status: 'closed',
        previousId: null,
        nextId: null,
      });
    });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Report not found'));
    expect(cardTitles(/^Closed/)).toEqual([]);
    expect(cardTitles(/^Open/)).toEqual(['Button not working', 'Form validation issue']);
  });
});

const CUSTOM_WORKFLOW: WorkflowSettings = {
  ...DEFAULT_WORKFLOW_SETTINGS,
  statuses: [
    ...DEFAULT_WORKFLOW_SETTINGS.statuses,
    { id: 'review', label: 'Review', category: 'open', color: 'violet', icon: 'eye' },
    {
      id: 'triage',
      label: 'Triage',
      category: 'open',
      color: 'amber',
      icon: 'flag',
      hiddenFromBoard: true,
    },
  ],
  transitions: [
    ...['open', 'in_progress', 'review', 'triage', 'closed'].map((to) => ({
      id: `any_to_${to}`,
      from: 'any',
      to,
    })),
    { id: 'in_progress_to_resolved', from: 'in_progress', to: 'resolved' },
  ],
};

function useCustomWorkflow() {
  server.use(
    http.get('/api/v2/settings/workflow', () =>
      HttpResponse.json({
        success: true,
        workflow: DEFAULT_WORKFLOW_SETTINGS,
        projectWorkflows: { 'project-1': CUSTOM_WORKFLOW },
      })
    )
  );
}

describe('reports board with a custom workflow', () => {
  beforeEach(() => {
    window.localStorage.clear();
    board.props = null;
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });
  afterEach(() => window.localStorage.clear());

  it('moves selected cards into a custom status column', async () => {
    const api = boardServer();
    useCustomWorkflow();
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });
    await screen.findByRole('region', { name: 'Review, 0 reports' });
    await waitFor(() => expect(board.props?.onReorderGroup).toBeDefined());

    await act(async () => {
      board.props?.onReorderGroup?.([report('report-2'), report('report-1')], {
        status: 'review',
        previousId: null,
        nextId: null,
      });
    });

    await waitFor(() =>
      expect(api.moves).toEqual([
        {
          id: 'report-2,report-1',
          body: {
            ids: ['report-2', 'report-1'],
            status: 'review',
            previousId: null,
            nextId: null,
          },
        },
      ])
    );
    await waitFor(() =>
      expect(cardTitles(/^Review/)).toEqual(['Page layout broken', 'Button not working'])
    );
    expect(toast.success).toHaveBeenCalledWith('Moved 2 reports to Review', {
      description: undefined,
    });
  });

  it.each([
    { name: 'offers Undo when the workflow allows moving back', backTransition: true },
    { name: 'offers no Undo when the workflow has no way back', backTransition: false },
  ])('$name', async ({ backTransition }) => {
    const user = userEvent.setup();
    boardServer();
    const projectWorkflow: WorkflowSettings = {
      ...CUSTOM_WORKFLOW,
      transitions: [
        { id: 'open_to_review', from: 'open', to: 'review' },
        ...(backTransition ? [{ id: 'review_to_open', from: 'review', to: 'open' }] : []),
      ],
    };
    server.use(
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: DEFAULT_WORKFLOW_SETTINGS,
          projectWorkflows: { 'project-1': projectWorkflow },
        })
      )
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });

    await user.click(
      await screen.findByRole('button', { name: 'Actions for Form validation issue' })
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Review' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Moved "Form validation issue" to Review',
        expect.anything()
      )
    );
    const [, options] = vi.mocked(toast.success).mock.calls[0]!;
    const action = (options as { action?: { label: string } }).action;
    if (backTransition) expect(action?.label).toBe('Undo');
    else expect(action).toBeUndefined();
  });

  it('moves a card from its menu to an allowed status that is hidden from the board', async () => {
    const user = userEvent.setup();
    const api = boardServer();
    useCustomWorkflow();
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });

    await user.click(await screen.findByRole('button', { name: 'Actions for Page layout broken' }));
    expect(screen.queryByRole('menuitem', { name: 'Move to In Progress' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Triage' }));

    await waitFor(() =>
      expect(api.moves).toEqual([{ id: 'report-2', body: { status: 'triage' } }])
    );
    expect(toast.success).toHaveBeenCalledWith(
      'Moved "Page layout broken" to Triage',
      expect.anything()
    );
  });

  it('puts a dropped card back and asks for a reason when the step needs one', async () => {
    const user = userEvent.setup();
    const api = boardServer();
    server.use(
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: {
            ...DEFAULT_WORKFLOW_SETTINGS,
            transitions: [
              { id: 'reject', from: 'open', to: 'closed', label: 'Reject', requiresReason: true },
              { id: 'stop', from: 'in_progress', to: 'closed', label: 'Stop' },
            ],
          },
        })
      )
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('button', { name: 'Actions for Button not working' });
    await waitFor(() => expect(board.props?.onReorder).toBeDefined());

    const placement = { status: 'closed', previousId: null, nextId: null };
    const origin = { status: 'open', previousId: null, nextId: null };
    await waitFor(() => {
      let accepted: boolean | void = true;
      act(() => {
        accepted = board.props?.onReorder(report('report-1'), placement, origin);
      });
      expect(accepted).toBe(false);
      expect(screen.getByRole('dialog', { name: 'Reject' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.moves).toEqual([]);

    act(() => {
      board.props?.onReorderGroup?.([report('report-1'), report('report-2')], placement);
    });
    const dialog = await screen.findByRole('dialog', { name: 'Move to Closed' });
    expect(within(dialog).getByText(/1 of the 2 reports needs/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reason'), 'Duplicate');
    await user.click(within(dialog).getByRole('button', { name: 'Move to Closed' }));
    await waitFor(() =>
      expect(api.moves).toEqual([
        {
          id: 'report-1,report-2',
          body: {
            ids: ['report-1', 'report-2'],
            status: 'closed',
            previousId: null,
            nextId: null,
            reason: 'Duplicate',
          },
        },
      ])
    );
  });

  it('names only the blocked cards when a mixed group still waits for a reason', async () => {
    const user = userEvent.setup();
    const api = boardServer();
    server.use(
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: {
            ...DEFAULT_WORKFLOW_SETTINGS,
            transitions: [
              { id: 'reject', from: 'open', to: 'closed', label: 'Reject', requiresReason: true },
            ],
          },
        })
      )
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('button', { name: 'Actions for Button not working' });
    await waitFor(() => expect(board.props?.onReorderGroup).toBeDefined());

    const placement = { status: 'closed', previousId: null, nextId: null };
    await waitFor(() => {
      vi.mocked(toast.error).mockClear();
      act(() => {
        board.props?.onReorderGroup?.([report('report-1'), report('report-2')], placement);
      });
      expect(screen.getByRole('dialog', { name: 'Reject' })).toBeInTheDocument();
    });
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      ['Transition to Closed is not allowed for "Page layout broken"'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.moves).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('asks once for a bulk change across projects and reports the skipped ones', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const reject = { id: 'reject', from: 'open', to: 'closed', label: 'Reject' };
    server.use(
      http.get('/api/v2/reports', () =>
        HttpResponse.json({
          success: true,
          data: [report('report-1'), { ...report('report-3'), projectId: 'project-2' }],
          total: 2,
          page: 1,
          limit: 20,
          totalPages: 1,
          nextCursor: null,
        })
      ),
      http.get('/api/v2/user-preferences/me', () =>
        HttpResponse.json({ success: true, preferences: { reportsView: 'list' } })
      ),
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: { ...DEFAULT_WORKFLOW_SETTINGS, transitions: [reject] },
          projectWorkflows: {
            'project-2': {
              ...DEFAULT_WORKFLOW_SETTINGS,
              transitions: [{ ...reject, requiresReason: true }],
            },
          },
        })
      ),
      http.post('/api/v2/reports/bulk-update', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ success: true, updated: 1 });
      })
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    const table = await screen.findByRole('table');
    await within(table).findByText('Form validation issue');
    await user.click(within(table).getAllByRole('checkbox')[1]!);
    await user.click(within(table).getAllByRole('checkbox')[2]!);
    await user.click(await screen.findByRole('button', { name: 'Set Status' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Closed' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject' });
    expect(within(dialog).getByText(/1 of the 2 reports needs/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reason'), 'Duplicate');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    await waitFor(() =>
      expect(sent).toEqual([
        { ids: ['report-1', 'report-3'], updates: { status: 'closed', reason: 'Duplicate' } },
      ])
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Updated status to "Closed" for 1 report')
    );
    expect(toast.error).toHaveBeenCalledWith('1 report was not updated. Check it and try again.');
  });

  it('gives every status a column except the ones hidden from the board', async () => {
    boardServer();
    useCustomWorkflow();
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });

    await screen.findByRole('region', { name: 'Review, 0 reports' });
    const columns = screen
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-label')?.split(',')[0]);
    expect(columns).toEqual(['Open', 'In Progress', 'Resolved', 'Closed', 'Review']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('saves a dragged column order to the project workflow', async () => {
    const user = userEvent.setup();
    boardServer();
    useCustomWorkflow();
    const puts: { url: string; body: WorkflowSettings }[] = [];
    server.use(
      http.get('/api/v2/projects/:id/workflow', () =>
        HttpResponse.json({ success: true, workflow: CUSTOM_WORKFLOW, isCustom: true })
      ),
      http.put('/api/v2/projects/:id/workflow', async ({ request }) => {
        puts.push({
          url: new URL(request.url).pathname,
          body: (await request.json()) as WorkflowSettings,
        });
        return HttpResponse.json({ success: true, workflow: CUSTOM_WORKFLOW, isCustom: true });
      })
    );
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });
    await screen.findByRole('region', { name: 'Review, 0 reports' });
    await waitFor(() => expect(board.props?.onReorderColumns).toBeDefined());

    await act(async () => board.props?.onReorderColumns?.(4, 0));
    await user.click(
      within(await screen.findByRole('region', { name: 'Unsaved changes' })).getByRole('button', {
        name: 'Save changes',
      })
    );

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.url).toBe('/api/v2/projects/project-1/workflow');
    // The hidden Triage status keeps its place; the shown statuses take the new column order.
    expect(puts[0]!.body.statuses.map((status) => status.id)).toEqual([
      'review',
      'open',
      'in_progress',
      'resolved',
      'closed',
      'triage',
    ]);
  });

  it('offers no column dragging on All Projects while a project has its own workflow', async () => {
    boardServer();
    useCustomWorkflow();
    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });
    await screen.findByRole('region', { name: /^Open/ });
    await waitFor(() => expect(board.props).not.toBeNull());
    expect(board.props?.onReorderColumns).toBeUndefined();
  });

  it('disables bulk status targets the workflow does not allow for every selected report', async () => {
    const user = userEvent.setup();
    boardServer();
    useCustomWorkflow();
    renderWithProviders(<Reports />, { initialEntries: ['/reports?projectId=project-1'] });

    fireEvent.click(await screen.findByRole('button', { name: 'Open Button not working' }), {
      metaKey: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open Page layout broken' }), {
      metaKey: true,
    });
    expect(await screen.findByText('2 reports selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Set Status' }));

    expect(await screen.findByRole('menuitem', { name: 'Resolved' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    expect(screen.getByRole('menuitem', { name: 'Closed' })).not.toHaveAttribute('aria-disabled');
  });
});

describe('reports board columns', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  function savedView(view: 'list' | 'board') {
    server.use(
      http.get('/api/v2/user-preferences/me', () =>
        HttpResponse.json({ success: true, preferences: { reportsView: view } })
      )
    );
  }

  it('loads the next page with a cursor and shows each card once', async () => {
    const user = userEvent.setup();
    savedView('board');
    const cursors: (string | null)[] = [];
    const [first, second] = [report('report-1'), report('report-3')];
    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const params = new URL(request.url).searchParams;
        const page = (data: Report[], nextCursor: string | null) =>
          HttpResponse.json({
            success: true,
            data,
            total: 2,
            page: 1,
            limit: 20,
            totalPages: 1,
            nextCursor,
          });
        if (params.get('status') !== 'open') return page([], null);
        cursors.push(params.get('after'));
        return params.get('after') === 'cursor-1'
          ? page([first, second], null)
          : page([first], 'cursor-1');
      })
    );

    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

    await user.click(await screen.findByRole('button', { name: /Show more \(1 remaining\)/ }));

    await waitFor(() =>
      expect(cardTitles(/^Open/)).toEqual(['Button not working', 'Form validation issue'])
    );
    expect(cursors).toEqual([null, 'cursor-1']);
  });

  it('shows a retry in a column that failed to load', async () => {
    const user = userEvent.setup();
    savedView('board');
    let closedFails = true;
    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const status = new URL(request.url).searchParams.get('status');
        if (status === 'closed' && closedFails) return HttpResponse.error();
        return HttpResponse.json({
          success: true,
          data: [],
          total: 0,
          page: 1,
          limit: 20,
          totalPages: 0,
        });
      })
    );

    renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

    const closed = await screen.findByRole('region', { name: /^Closed/ });
    expect(await within(closed).findByRole('alert')).toHaveTextContent("Couldn't load reports");
    expect(within(closed).queryByText('No reports')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: /^Open/ })).getByText('No reports')
    ).toBeInTheDocument();

    closedFails = false;
    await user.click(within(closed).getByRole('button', { name: 'Retry' }));

    expect(await within(closed).findByText('No reports')).toBeInTheDocument();
    expect(within(closed).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens the view named in the URL over the saved one', async () => {
    savedView('list');

    renderWithProviders(<Reports />, { initialEntries: ['/reports?view=board'] });

    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Open, 2 reports' })).toBeInTheDocument()
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('starts the list on its first page after switching views', async () => {
    const user = userEvent.setup();
    savedView('list');
    const pages: (string | null)[] = [];
    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.get('status')) pages.push(params.get('page'));
        return HttpResponse.json({
          success: true,
          data: [],
          total: 0,
          page: 1,
          limit: 20,
          totalPages: 0,
        });
      })
    );

    renderWithProviders(<Reports />, { initialEntries: ['/reports?page=3'] });
    await waitFor(() => expect(pages).toEqual(['3']));

    await user.click(screen.getByRole('tab', { name: 'Board' }));
    await screen.findByRole('region', { name: /^Open, / });
    await user.click(screen.getByRole('tab', { name: 'List' }));

    await waitFor(() => expect(pages[pages.length - 1]).toBe('1'));
  });
});
