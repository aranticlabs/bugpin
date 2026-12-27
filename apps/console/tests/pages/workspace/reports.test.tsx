import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { defaultCategorySettings } from '@shared/categories';
import { server } from '../../mocks/server';
import { mockReports, mockUsers } from '../../mocks/handlers';
import { Route, Routes } from 'react-router-dom';
import { createTestQueryClient, renderWithProviders } from '../../utils';
import { ReportDetail } from '../../../src/pages/workspace/ReportDetail';
import { Reports } from '../../../src/pages/workspace/Reports';
import { api } from '../../../src/api/client';
import * as reportDownload from '../../../src/lib/reportDownload';

describe('Reports Page', () => {
  it.each(['list', 'board'])(
    'resolves a renamed category per project and filters historical records on the %s',
    async (view) => {
      const requests: URLSearchParams[] = [];
      const category = {
        id: 'feature-request',
        label: 'Feature Request',
        icon: 'lightbulb',
        color: 'blue',
      };
      server.use(
        http.get('/api/v2/settings/categories', () =>
          HttpResponse.json({
            success: true,
            categories: { categories: [category] },
            projectCategories: {
              'project-1': {
                categories: [{ ...category, label: 'Project wishlist', archived: true }],
              },
            },
          })
        ),
        http.get('/api/v2/reports', ({ request }) => {
          const params = new URL(request.url).searchParams;
          requests.push(params);
          const data =
            !params.has('status') || params.get('status') === 'open'
              ? [
                  { ...mockReports[0], categoryId: category.id, originalCategoryLabel: 'Old name' },
                  { ...mockReports[1], projectId: 'project-2', categoryId: category.id },
                ]
              : [];
          return HttpResponse.json({
            success: true,
            data,
            total: data.length,
            page: 1,
            limit: 20,
            totalPages: 1,
          });
        })
      );
      const user = userEvent.setup();
      renderWithProviders(<Reports />, {
        initialEntries: [
          `/reports?categoryId=feature-request&priority=high&channel=email&view=${view}`,
        ],
      });
      expect((await screen.findAllByText('Project wishlist')).length).toBeGreaterThan(0);
      expect(screen.getAllByText('Feature Request').length).toBeGreaterThan(0);
      expect(requests.every((params) => params.get('categoryId') === category.id)).toBe(true);
      await user.click(screen.getByRole('combobox', { name: 'Filter by category' }));
      expect(
        await screen.findByRole('option', { name: /Project wishlist .*archived.*Feature Request/ })
      ).toBeInTheDocument();
      await user.click(screen.getByRole('option', { name: 'Uncategorized' }));
      await waitFor(() =>
        expect(
          requests.some(
            (params) =>
              params.get('categoryId') === 'uncategorized' &&
              params.get('priority') === 'high' &&
              params.get('channel') === 'email'
          )
        ).toBe(true)
      );
    }
  );

  it.each(['list', 'board'])(
    'keeps the new-activity filter in the %s view and renders its indicator',
    async (view) => {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          const params = new URL(request.url).searchParams;
          requests.push(params);
          const data =
            !params.has('status') || params.get('status') === 'open'
              ? [{ ...mockReports[0], hasNewReporterActivity: true }]
              : [];
          return HttpResponse.json({
            success: true,
            data,
            total: data.length,
            page: 1,
            limit: 20,
            totalPages: 1,
          });
        })
      );
      const user = userEvent.setup();
      renderWithProviders(<Reports />, {
        initialEntries: [`/reports?reporterActivity=new&channel=email&priority=high&view=${view}`],
      });
      await waitFor(() =>
        expect(
          screen.getAllByRole('img', { name: 'New reporter activity' }).length
        ).toBeGreaterThan(0)
      );
      expect(
        requests.every(
          (params) => params.get('channel') === 'email' && params.get('priority') === 'high'
        )
      ).toBe(true);
      expect(requests.every((params) => params.get('reporterActivity') === 'new')).toBe(true);
      await user.click(screen.getByRole('combobox', { name: 'Filter by reporter activity' }));
      await user.click(await screen.findByRole('option', { name: 'All activity' }));
      await waitFor(() =>
        expect(requests.some((params) => !params.has('reporterActivity'))).toBe(true)
      );
    }
  );

  it.each(['list', 'board'])(
    'keeps the reporter filter in the %s view and lets staff clear it',
    async (view) => {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          requests.push(new URL(request.url).searchParams);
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
      const user = userEvent.setup();
      renderWithProviders(<Reports />, {
        initialEntries: [`/reports?reporterId=rptr_jane&view=${view}`],
      });
      await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(view === 'board' ? 4 : 1));
      expect(requests.every((params) => params.get('reporterId') === 'rptr_jane')).toBe(true);
      if (view === 'board')
        expect(new Set(requests.map((params) => params.get('status')))).toEqual(
          new Set(['open', 'in_progress', 'resolved', 'closed'])
        );
      await user.click(screen.getByRole('button', { name: 'Clear reporter filter' }));
      await waitFor(() => expect(requests.some((params) => !params.has('reporterId'))).toBe(true));
      expect(screen.queryByText('Filtered by reporter')).not.toBeInTheDocument();
    }
  );

  it('renders reports page heading', async () => {
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    });
  });

  it('handles empty reports state', async () => {
    server.use(
      http.get('/api/v2/reports', () => {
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

    renderWithProviders(<Reports />);

    // Table should render but body should be empty
    await waitFor(
      () => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
  });

  it('keeps a search draft across pages and applies or clears it only on submit', async () => {
    const user = userEvent.setup();
    const requests: URLSearchParams[] = [];
    const latest = () => requests[requests.length - 1];
    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        return HttpResponse.json({
          success: true,
          data: mockReports,
          total: 60,
          page: Number(params.get('page')),
          limit: 10,
          totalPages: 6,
        });
      })
    );
    renderWithProviders(<Reports />, {
      initialEntries: ['/reports?search=old&priority=high&page=2'],
    });

    const input = await screen.findByRole('textbox', { name: 'Search reports' });
    expect(input).toHaveValue('old');
    await user.clear(input);
    await user.type(input, '新 & new');
    await user.click((await screen.findAllByRole('button', { name: 'Next page' }))[0]);
    await waitFor(() => expect(latest().get('page')).toBe('3'));
    expect(requests.every((params) => params.get('search') === 'old')).toBe(true);
    expect(input).toHaveValue('新 & new');

    await user.click(input);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(latest().get('search')).toBe('新 & new'));
    expect(latest().get('page')).toBe('1');
    expect(latest().get('priority')).toBe('high');

    await user.clear(input);
    expect(latest().get('search')).toBe('新 & new');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(latest().has('search')).toBe(false));
    expect(latest().get('priority')).toBe('high');
  });

  it('navigates to the next page', async () => {
    const requestedPages: string[] = [];
    const user = userEvent.setup();

    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const url = new URL(request.url);
        const page = url.searchParams.get('page') || '1';
        requestedPages.push(page);

        const reportTitle = page === '2' ? 'Second page issue' : 'First page issue';

        return HttpResponse.json({
          success: true,
          data: [
            {
              id: `report-${page}`,
              source: 'widget',
              title: reportTitle,
              status: 'open',
              priority: 'medium',
              projectId: 'project-1',
              projectName: 'Test Project',
              createdAt: '2024-01-15T10:30:00Z',
              updatedAt: '2024-01-15T10:30:00Z',
              metadata: { timestamp: '2024-01-15T10:30:00Z' },
            },
          ],
          total: 60,
          page: Number(page),
          limit: 10,
          totalPages: 6,
        });
      })
    );

    renderWithProviders(<Reports />, {
      initialEntries: ['/reports?page=1'],
    });

    await waitFor(() => {
      expect(screen.getAllByText('First page issue')[0]).toBeInTheDocument();
    });

    expect(screen.getAllByText('60 reports')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Page 1 of 6')[0]).toBeInTheDocument();
    const nextButtons = screen.getAllByRole('button', { name: 'Next page' });
    await user.click(nextButtons[nextButtons.length - 1]);

    await waitFor(() => {
      expect(screen.getAllByText('Second page issue')[0]).toBeInTheDocument();
    });

    expect(requestedPages).toContain('2');
  });

  it('requests the chosen page size and starts again on the first page', async () => {
    const requests: { page: string; limit: string }[] = [];
    const user = userEvent.setup();

    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const url = new URL(request.url);
        requests.push({
          page: url.searchParams.get('page') ?? '',
          limit: url.searchParams.get('limit') ?? '',
        });
        return HttpResponse.json({
          success: true,
          data: [],
          total: 60,
          page: Number(url.searchParams.get('page')),
          limit: Number(url.searchParams.get('limit')),
          totalPages: 3,
        });
      })
    );

    renderWithProviders(<Reports />, { initialEntries: ['/reports?page=2'] });

    await waitFor(() => expect(requests).toContainEqual({ page: '2', limit: '10' }));
    const pageSizeTriggers = await screen.findAllByRole('combobox', { name: 'Rows per page' });
    await user.click(pageSizeTriggers[pageSizeTriggers.length - 1]);
    await user.click(await screen.findByRole('option', { name: '25' }));

    await waitFor(() => expect(requests).toContainEqual({ page: '1', limit: '25' }));
  });
});

describe('Reports Page - GitHub Sync Status', () => {
  it('displays all column headers including checkbox', async () => {
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument();
    });

    const headers = screen.getAllByRole('columnheader');
    expect(headers.length).toBe(8); // Checkbox, Report, Project, Status, Priority, Assignee, GitHub, Created
  });

  it('shows synced status with link to GitHub issue', async () => {
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    const githubLinks = screen.getAllByRole('link', { name: '' });
    const githubLink = githubLinks.find((el) => el.getAttribute('href')?.includes('github.com'));
    expect(githubLink).toHaveAttribute('href', 'https://github.com/testorg/testrepo/issues/42');
  });

  it('shows pending sync status indicator', async () => {
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Form validation issue')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // The pending report should show a loading spinner (Loader2 component)
    // We can check for the presence of the animate-spin class
    const spinners = document.querySelectorAll('.animate-spin');
    expect(spinners.length).toBeGreaterThan(0);
  });

  it('shows error sync status indicator', async () => {
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Page layout broken')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // The error report should show an alert circle icon
    // We verify by checking the text-destructive class exists
    const errorIndicators = document.querySelectorAll('.text-destructive');
    expect(errorIndicators.length).toBeGreaterThan(0);
  });

  it('shows tooltip on hover for synced reports', async () => {
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // The synced indicator should be inside a TooltipTrigger
    const githubLinks = screen.getAllByRole('link', { name: '' });
    const githubLink = githubLinks.find((el) => el.getAttribute('href')?.includes('github.com'));
    expect(githubLink).toBeInTheDocument();
  });
});

describe('Reports Page - Bulk Actions', () => {
  it('shows assignee names in the list', async () => {
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getAllByText('Editor User')[0]).toBeInTheDocument();
    });
  });

  it('shows bulk actions toolbar when reports are selected', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]); // First row checkbox (not header)

    await waitFor(() => {
      expect(screen.getByText(/1 report selected/)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /Set Status/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Set Priority/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete/i })).toBeInTheDocument();
  });

  it('opens share dropdown with excel and csv options', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);

    await waitFor(() => {
      expect(screen.getByText(/1 report selected/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Share/i }));

    expect(await screen.findByText(/Download Excel/i)).toBeInTheDocument();
    expect(screen.getByText(/Download CSV/i)).toBeInTheDocument();
  });

  it('keeps CSV usable while Excel loads and exports the selection at click time', async () => {
    const user = userEvent.setup();
    const csv = vi.spyOn(reportDownload, 'downloadTextFile').mockImplementation(() => {});
    const downloadReportsAsExcel = vi.fn();
    let finishLoading!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    const load = vi.fn(async () => {
      await pending;
      return { downloadReportsAsExcel };
    });
    vi.doMock('../../../src/lib/reportsExcelExport', load);
    try {
      renderWithProviders(<Reports />);
      const checkboxes = await screen.findAllByRole('checkbox', {
        name: /Select Button not working/,
      });
      await user.click(checkboxes[0]);
      const openShare = () => user.click(screen.getByRole('button', { name: 'Share' }));
      expect(load).not.toHaveBeenCalled();
      await openShare();
      expect(await screen.findByText('Loading Excel…')).toHaveAttribute('aria-disabled', 'true');
      await user.click(screen.getByText(/Download CSV/));
      expect(csv).toHaveBeenCalledTimes(1);
      expect(csv.mock.calls[0][0]).toContain('Button not working');

      await user.click(checkboxes[0]);
      await user.click(screen.getAllByRole('checkbox', { name: /Select Page layout broken/ })[0]);
      await openShare();
      finishLoading();
      const excel = await screen.findByText(/Download Excel/);
      expect(downloadReportsAsExcel).not.toHaveBeenCalled();
      await user.click(excel);
      expect(downloadReportsAsExcel).toHaveBeenCalledTimes(1);
      expect(downloadReportsAsExcel).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'report-2' }),
      ]);
    } finally {
      finishLoading();
      csv.mockRestore();
      vi.doUnmock('../../../src/lib/reportsExcelExport');
    }
  });

  it('keeps CSV available if the Excel module cannot load', async () => {
    const user = userEvent.setup();
    const csv = vi.spyOn(reportDownload, 'downloadTextFile').mockImplementation(() => {});
    vi.doMock('../../../src/lib/reportsExcelExport', () => {
      throw new Error('Failed to fetch');
    });
    try {
      renderWithProviders(<Reports />);
      await user.click(
        (await screen.findAllByRole('checkbox', { name: /Select Button not working/ }))[0]
      );
      await user.click(screen.getByRole('button', { name: 'Share' }));
      expect(await screen.findByRole('menuitem', { name: 'Retry Excel' })).toBeEnabled();
      await user.click(screen.getByText(/Download CSV/));
      expect(csv).toHaveBeenCalledTimes(1);
    } finally {
      csv.mockRestore();
      vi.doUnmock('../../../src/lib/reportsExcelExport');
    }
  });

  it('retries Excel in the open menu without losing the selection or starting a download', async () => {
    const user = userEvent.setup();
    const downloadReportsAsExcel = vi.fn();
    vi.doMock('../../../src/lib/reportsExcelExport', () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    try {
      renderWithProviders(<Reports />);
      await user.click(
        (await screen.findAllByRole('checkbox', { name: /Select Button not working/ }))[0]
      );
      await user.click(screen.getByRole('button', { name: 'Share' }));
      const retry = await screen.findByRole('menuitem', { name: 'Retry Excel' });
      vi.doMock('../../../src/lib/reportsExcelExport', () => ({ downloadReportsAsExcel }));
      await user.click(retry);
      const excel = await screen.findByRole('menuitem', { name: /Download Excel/ });
      expect(downloadReportsAsExcel).not.toHaveBeenCalled();
      await user.click(excel);
      expect(downloadReportsAsExcel).toHaveBeenCalledTimes(1);
      expect(downloadReportsAsExcel).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'report-1' }),
      ]);
    } finally {
      vi.doUnmock('../../../src/lib/reportsExcelExport');
    }
  });

  it('asks the server for open reports by category, not by status', async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        queries.push(new URL(request.url).searchParams);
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
    renderWithProviders(<Reports />, { initialEntries: ['/reports?statusCategory=open'] });

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Filter by status' })).toHaveTextContent(
        'Open + In Progress'
      )
    );
    await waitFor(() => expect(queries[queries.length - 1]?.get('statusCategory')).toBe('open'));
    expect(queries[queries.length - 1]?.has('status')).toBe(false);

    // Picking a status replaces the category, and picking "All open" brings it back.
    const user = userEvent.setup();
    const picker = screen.getByRole('combobox', { name: 'Filter by status' });
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'Resolved' }));
    await waitFor(() => expect(queries[queries.length - 1]?.get('status')).toBe('resolved'));
    expect(queries[queries.length - 1]?.has('statusCategory')).toBe(false);

    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'Open + In Progress' }));
    await waitFor(() => expect(picker).toHaveTextContent('Open + In Progress'));
  });

  it('filters reports by assignee', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
    });

    await user.click(screen.getByRole('combobox', { name: 'Filter by assignee' }));
    const assigneeOptions = await screen.findAllByText('Editor User');
    await user.click(assigneeOptions[assigneeOptions.length - 1]);

    await waitFor(() => {
      expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      expect(screen.queryByText('Page layout broken')).not.toBeInTheDocument();
    });
  });

  it('creates a manual report from the modal', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        report: {
          id: 'report-new',
          source: 'manual',
          title: 'Escalated QA issue',
          status: 'open',
          priority: 'medium',
          projectId: 'project-1',
          createdAt: '2024-01-17T12:00:00Z',
          updatedAt: '2024-01-17T12:00:00Z',
          metadata: {
            timestamp: '2024-01-17T12:00:00Z',
            manualContext: {
              channel: 'qa',
              submittedByUserId: 'user-1',
            },
          },
        },
      },
    } as never);

    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create Report' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Create Report' }));
    await user.type(screen.getByLabelText('Title'), 'Escalated QA issue');
    await user.type(screen.getByLabelText('Description'), 'Created manually from support.');
    await user.type(screen.getByLabelText('URL'), 'bugpin.io');
    await user.tab();
    const createButtons = screen.getAllByRole('button', { name: 'Create Report' });
    await user.click(createButtons[createButtons.length - 1]);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalled();
    });

    const formData = postSpy.mock.calls[0]?.[1] as FormData;
    const data = JSON.parse(String(formData.get('data') ?? '{}')) as {
      title?: string;
      url?: string;
    };
    expect(data.title).toBe('Escalated QA issue');
    expect(data.url).toBe('https://bugpin.io');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    });
    postSpy.mockRestore();
  });

  it('clears a short-title error when an optional title is emptied', async () => {
    const categories = defaultCategorySettings();
    categories.categories[0].fields.title = 'optional';
    server.use(
      http.get('/api/v2/settings/categories', () =>
        HttpResponse.json({ success: true, categories, projectCategories: {} })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<Reports />);
    await user.click(await screen.findByRole('button', { name: 'Create Report' }));
    const title = await screen.findByLabelText('Title');
    expect(title).not.toBeRequired();
    await user.type(title, 'ABC{Enter}');
    expect(title).toHaveAccessibleDescription('Title must be at least 4 characters');
    await user.clear(title);
    expect(title).toHaveAttribute('aria-invalid', 'false');
  });

  it('keeps the title across category changes and resets it on cancel', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);
    await user.click(await screen.findByRole('button', { name: 'Create Report' }));
    const dialog = within(await screen.findByRole('dialog'));
    const title = dialog.getByLabelText('Title');
    await user.type(title, '  {Enter}');
    expect(title).toHaveAccessibleDescription('Title is required');
    await user.type(title, 'ABC');
    expect(title).toHaveAccessibleDescription('Title must be at least 4 characters');
    await user.type(title, 'D');
    expect(title).toHaveAttribute('aria-invalid', 'false');

    await user.click(dialog.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: /rating/i }));
    expect(dialog.queryByLabelText('Title')).not.toBeInTheDocument();
    await user.click(dialog.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: 'Bug Report' }));
    expect(dialog.getByLabelText('Title')).toHaveValue('  ABCD');

    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Create Report' }));
    expect(screen.getByLabelText('Title')).toHaveValue('');
  });

  it('clears the title when Create Report reopens before the dialog unmounts', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);
    const open = await screen.findByRole('button', { name: 'Create Report' });
    await user.click(open);
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Title'), 'Discarded draft');
    const cancel = dialog.getByRole('button', { name: 'Cancel' });

    // Batch both clicks to keep the dialog mounted, as during its exit animation.
    act(() => {
      cancel.click();
      open.click();
    });

    expect(screen.getByLabelText('Title')).toHaveValue('');
  });

  it('preserves the title on failure and submits the latest edit on retry', async () => {
    const user = userEvent.setup();
    let fail!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const post = vi
      .spyOn(api, 'post')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ data: { report: mockReports[0] } });
    try {
      renderWithProviders(<Reports />);
      await user.click(await screen.findByRole('button', { name: 'Create Report' }));
      const dialog = within(await screen.findByRole('dialog'));
      const title = dialog.getByLabelText('Title');
      await user.type(title, '  Slow button{Enter}');
      expect(await dialog.findByRole('button', { name: /Creating/ })).toBeDisabled();
      expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(title).toBeDisabled();
      await user.keyboard('{Escape}');
      expect(title).toBeInTheDocument();
      fail(new Error('Upload failed'));
      expect(await dialog.findByRole('button', { name: 'Create Report' })).toBeEnabled();
      expect(title).toHaveValue('  Slow button');
      await user.type(title, ' click  {Enter}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      const attempts = post.mock.calls.map(([, body]) =>
        JSON.parse(String((body as FormData).get('data')))
      );
      expect(attempts.map(({ title }) => title)).toEqual(['Slow button', 'Slow button click']);
      expect(attempts[0].submissionId).toMatch(/.+/);
      expect(attempts[1].submissionId).toBe(attempts[0].submissionId);
      await user.click(screen.getByRole('button', { name: 'Create Report' }));
      expect(screen.getByLabelText('Title')).toHaveValue('');
    } finally {
      post.mockRestore();
    }
  });

  it.each(['unchanged', 'title', 'attachment', 'title then another lost response'])(
    'handles a replayed submission after a lost response (%s)',
    async (scenario) => {
      const user = userEvent.setup();
      const loseTwice = scenario === 'title then another lost response';
      const post = vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('Lost response'));
      if (loseTwice) post.mockRejectedValueOnce(new Error('Lost second response'));
      post.mockResolvedValueOnce({ data: { report: mockReports[0], replayed: true } });
      try {
        renderWithProviders(<Reports />);
        await user.click(await screen.findByRole('button', { name: 'Create Report' }));
        const dialog = within(await screen.findByRole('dialog'));
        const title = dialog.getByLabelText('Title');
        await user.type(title, mockReports[0].title + '{Enter}');
        await waitFor(() => expect(title).toBeEnabled());
        if (scenario === 'attachment') {
          const file = new File(['details'], 'notes.txt', { type: 'text/plain' });
          await user.upload(dialog.getByTestId('file-dropzone-input'), file);
        }
        const edit = scenario === 'title' || loseTwice ? ' on mobile' : '';
        await user.type(title, edit + '{Enter}');
        if (loseTwice) {
          await waitFor(() => expect(title).toBeEnabled());
          await user.type(title, '{Enter}');
        }
        expect(post).toHaveBeenCalledTimes(loseTwice ? 3 : 2);
        if (scenario === 'unchanged') {
          await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
          return;
        }
        expect(await dialog.findByRole('alert')).toHaveTextContent(
          'Your earlier submission was saved'
        );
        expect(title).toHaveValue(mockReports[0].title + edit);
        if (scenario === 'attachment') expect(dialog.getByText('notes.txt')).toBeInTheDocument();
        expect(dialog.getByRole('link', { name: 'Open saved submission' })).toHaveAttribute(
          'href',
          `/reports/${mockReports[0].id}`
        );
        expect(dialog.getByRole('button', { name: 'Create Report' })).toBeDisabled();
        await user.click(dialog.getByRole('button', { name: 'Done' }));
        await user.click(screen.getByRole('button', { name: 'Create Report' }));
        expect(screen.getByLabelText('Title')).toHaveValue('');
        expect(screen.queryByText(/Your earlier submission/)).not.toBeInTheDocument();
      } finally {
        post.mockRestore();
      }
    }
  );

  it('validates reporter email before submitting a manual report', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        report: {
          id: 'rpt_manual_email',
          projectId: 'proj-1',
          source: 'manual',
          title: 'Escalated QA issue',
          status: 'open',
          priority: 'medium',
          reporterEmail: 'qa@example.com',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    } as never);

    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create Report' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Create Report' }));
    await user.type(screen.getByLabelText('Title'), 'Escalated QA issue');
    const emailInput = screen.getByLabelText('Reporter Email');
    await user.type(emailInput, 'rter');

    const createButtons = screen.getAllByRole('button', { name: 'Create Report' });
    await user.click(createButtons[createButtons.length - 1]);

    expect(screen.getByText('Please enter a valid email address')).toBeInTheDocument();
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(postSpy).not.toHaveBeenCalled();

    await user.clear(emailInput);
    await user.type(emailInput, 'qa@example.com');

    expect(screen.queryByText('Please enter a valid email address')).not.toBeInTheDocument();
    expect(emailInput).toHaveAttribute('aria-invalid', 'false');

    await user.click(createButtons[createButtons.length - 1]);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });

    const formData = postSpy.mock.calls[0]?.[1] as FormData;
    const data = JSON.parse(String(formData.get('data') ?? '{}')) as {
      reporterEmail?: string;
    };
    expect(data.reporterEmail).toBe('qa@example.com');
    postSpy.mockRestore();
  });

  it('selects all reports when header checkbox is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    const selectAllCheckbox = screen.getByRole('checkbox', { name: /select all/i });
    await user.click(selectAllCheckbox);

    // Should show multiple reports selected
    await waitFor(() => {
      expect(screen.getByText(/reports selected/)).toBeInTheDocument();
    });
  });

  it('clears selection when Clear button is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Reports />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Select a report
    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);

    await waitFor(() => {
      expect(screen.getByText(/1 report selected/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Clear/i }));

    await waitFor(() => {
      expect(screen.queryByText(/report selected/)).not.toBeInTheDocument();
    });
  });

  it('refreshes Recent after a partial deletion and keeps only failed reports selected', async () => {
    const user = userEvent.setup();
    server.use(
      http.delete('/api/v2/reports/report-2', () => HttpResponse.json({}, { status: 409 }))
    );
    const { queryClient } = renderWithProviders(<Reports />);
    const key = ['viewed-reports'];
    queryClient.setQueryDefaults(key, { gcTime: Infinity });
    queryClient.setQueryData(key, mockReports.slice(0, 2));
    const table = within(await screen.findByRole('table'));
    const first = await table.findByRole('checkbox', { name: 'Select Button not working' });
    const second = table.getByRole('checkbox', { name: 'Select Page layout broken' });
    await user.click(first);
    await user.click(second);
    await user.click(screen.getByRole('button', { name: /Delete/i }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    );
    await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
    expect(await screen.findByText('1 report selected')).toBeInTheDocument();
    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
  });

  it('confirms deletion and refreshes Recent', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders(<Reports />);
    const key = ['viewed-reports'];
    queryClient.setQueryDefaults(key, { gcTime: Infinity });
    queryClient.setQueryData(key, [mockReports[0]]);

    await waitFor(
      () => {
        expect(screen.getAllByText('Button not working')[0]).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Select a report
    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);

    await waitFor(() => {
      expect(screen.getByText(/1 report selected/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Delete/i }));

    await waitFor(() => {
      expect(screen.getByText(/Delete 1 reports\?/)).toBeInTheDocument();
      expect(screen.getByText(/This action cannot be undone/)).toBeInTheDocument();
    });
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    );
    await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
  });
});

describe('Reports back link', () => {
  function renderFlow(entry: string, queryClient = createTestQueryClient()) {
    return renderWithProviders(
      <Routes>
        <Route path="/reports" element={<Reports />} />
        <Route path="/projects/:id" element={<Reports projectId="project-1" />} />
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: [entry], queryClient }
    );
  }

  async function openFirstReport() {
    const user = userEvent.setup();
    await user.click((await screen.findAllByText('Button not working'))[0]);
    return user;
  }

  it('links back to the project the report was opened from', async () => {
    const queryClient = createTestQueryClient();
    renderFlow('/projects/project-1', queryClient);
    await waitFor(() => expect(queryClient.getQueryData(['project-summaries'])).toBeDefined());
    const user = await openFirstReport();

    const back = await screen.findByRole('button', { name: 'Back to Test Project' });
    await user.click(back);
    expect(await screen.findAllByText('Button not working')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it('links back to the filtered reports list', async () => {
    renderFlow('/reports?priority=high');
    await openFirstReport();

    expect(await screen.findByRole('button', { name: 'Back to Reports' })).toBeInTheDocument();
  });
});

describe('Reports Page - Sorting', () => {
  it('sorts by a column on the server and flips the direction on a second click', async () => {
    const requests: { sortBy: string; sortOrder: string; page: string }[] = [];
    const user = userEvent.setup();

    server.use(
      http.get('/api/v2/reports', ({ request }) => {
        const url = new URL(request.url);
        requests.push({
          sortBy: url.searchParams.get('sortBy') ?? '',
          sortOrder: url.searchParams.get('sortOrder') ?? '',
          page: url.searchParams.get('page') ?? '',
        });
        return HttpResponse.json({
          success: true,
          data: [],
          total: 0,
          page: 1,
          limit: 10,
          totalPages: 0,
        });
      })
    );

    renderWithProviders(<Reports />, { initialEntries: ['/reports?page=3'] });

    await waitFor(() =>
      expect(requests).toContainEqual({ sortBy: 'createdAt', sortOrder: 'desc', page: '3' })
    );
    const created = screen.getByRole('button', { name: /^created/i });
    expect(created.closest('th')).toHaveAttribute('aria-sort', 'descending');

    await user.click(screen.getByRole('button', { name: /^priority/i }));
    await waitFor(() =>
      expect(requests).toContainEqual({ sortBy: 'priority', sortOrder: 'desc', page: '1' })
    );

    await user.click(screen.getByRole('button', { name: /^priority/i }));
    await waitFor(() =>
      expect(requests).toContainEqual({ sortBy: 'priority', sortOrder: 'asc', page: '1' })
    );

    await user.click(screen.getByRole('button', { name: /^report/i }));
    await waitFor(() =>
      expect(requests).toContainEqual({ sortBy: 'title', sortOrder: 'asc', page: '1' })
    );
    expect(screen.getByRole('button', { name: /^report/i }).closest('th')).toHaveAttribute(
      'aria-sort',
      'ascending'
    );
  });

  describe('board view', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(() => window.localStorage.clear());

    function savedView(view: 'list' | 'board') {
      server.use(
        http.get('/api/v2/user-preferences/me', () =>
          HttpResponse.json({ success: true, preferences: { reportsView: view } })
        )
      );
    }

    function recordStatusRequests(): string[] {
      const statuses: string[] = [];
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          const status = new URL(request.url).searchParams.get('status') ?? '';
          statuses.push(status);
          const data = mockReports.filter((report) => !status || report.status === status);
          return HttpResponse.json({
            success: true,
            data,
            total: data.length,
            page: 1,
            limit: 20,
            totalPages: data.length > 0 ? 1 : 0,
          });
        })
      );
      return statuses;
    }

    it('loads each status column separately and shows its total', async () => {
      savedView('board');
      const statuses = recordStatusRequests();

      renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

      expect(await screen.findByRole('region', { name: 'Open, 2 reports' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'In Progress, 1 report' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Resolved, 0 reports' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Closed, 0 reports' })).toBeInTheDocument();
      expect(new Set(statuses.filter(Boolean))).toEqual(
        new Set(['open', 'in_progress', 'resolved', 'closed'])
      );
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sort cards' })).toBeInTheDocument();
    });

    it('shows only the columns that match the status filter', async () => {
      savedView('board');
      const statuses = recordStatusRequests();

      renderWithProviders(<Reports />, { initialEntries: ['/reports?status=open,in_progress'] });

      expect(await screen.findByRole('region', { name: 'Open, 2 reports' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'In Progress, 1 report' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /^Resolved/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /^Closed/ })).not.toBeInTheDocument();
      expect(statuses).not.toContain('resolved');
      expect(statuses).not.toContain('closed');
    });

    it('orders the board by hand by default and keeps the list on its own sort', async () => {
      const user = userEvent.setup();
      const sorts: string[] = [];
      savedView('board');
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          const params = new URL(request.url).searchParams;
          sorts.push(
            `${params.get('status') ?? 'all'}:${params.get('sortBy')}:${params.get('sortOrder')}`
          );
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

      await waitFor(() => expect(sorts).toContain('open:position:asc'));
      await user.click(screen.getByRole('button', { name: 'Sort cards' }));
      expect(await screen.findByRole('menuitemradio', { name: 'Manual' })).toHaveAttribute(
        'aria-checked',
        'true'
      );
      await user.keyboard('{Escape}');

      await user.click(screen.getByRole('tab', { name: 'List' }));
      await waitFor(() => expect(sorts).toContain('all:createdAt:desc'));
    });

    it('sorts the cards from the sort button', async () => {
      const user = userEvent.setup();
      const sorts: string[] = [];
      savedView('board');
      server.use(
        http.get('/api/v2/reports', ({ request }) => {
          const params = new URL(request.url).searchParams;
          sorts.push(`${params.get('sortBy')}:${params.get('sortOrder')}`);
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

      await user.click(await screen.findByRole('button', { name: 'Sort cards' }));
      await user.click(await screen.findByRole('menuitemradio', { name: 'Priority' }));

      await waitFor(() => expect(sorts).toContain('priority:desc'));
    });

    it('remembers the board when the user switches views', async () => {
      const user = userEvent.setup();
      const saved: unknown[] = [];
      server.use(
        http.patch('/api/v2/user-preferences/me', async ({ request }) => {
          const body = await request.json();
          saved.push(body);
          return HttpResponse.json({ success: true, preferences: body });
        })
      );

      renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

      await screen.findByRole('table');
      await user.type(screen.getByRole('textbox', { name: 'Search reports' }), 'draft');
      await user.click(screen.getByRole('tab', { name: 'Board' }));

      expect(await screen.findByRole('region', { name: /^Open, / })).toBeInTheDocument();
      await waitFor(() => expect(saved).toContainEqual({ reportsView: 'board' }));
      expect(screen.getByRole('textbox', { name: 'Search reports' })).toHaveValue('draft');
    });

    it('changes the status through the card menu', async () => {
      const user = userEvent.setup();
      const updates: { id: string; body: unknown }[] = [];
      savedView('board');
      recordStatusRequests();
      server.use(
        http.patch('/api/v2/reports/:id', async ({ params, request }) => {
          const body = await request.json();
          updates.push({ id: String(params.id), body });
          return HttpResponse.json({ success: true, report: {} });
        })
      );

      renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

      await user.click(
        await screen.findByRole('button', { name: 'Actions for Button not working' })
      );
      await user.click(await screen.findByRole('menuitem', { name: /Resolved/ }));

      await waitFor(() =>
        expect(updates).toEqual([{ id: 'report-1', body: { status: 'resolved' } }])
      );
    });

    it('shows a read-only board to viewers', async () => {
      savedView('board');
      recordStatusRequests();
      server.use(
        http.get('/api/v2/auth/me', () =>
          HttpResponse.json({ success: true, authenticated: true, user: mockUsers.viewer })
        )
      );

      renderWithProviders(<Reports />, { initialEntries: ['/reports'] });

      expect(await screen.findByRole('region', { name: 'Open, 2 reports' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open Button not working' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
    });
  });
});

it('records a standalone manual score with its channel and no hidden fields', async () => {
  const user = userEvent.setup();
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { report: { ...mockReports[0], status: null } } });
  try {
    renderWithProviders(<Reports />);
    await user.click(await screen.findByRole('button', { name: 'Create Report' }));
    await user.type(screen.getByLabelText('Title'), 'Hidden draft');
    await user.click(await screen.findByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: /rating/i }));
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Priority')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '2 out of 5 stars' }));
    await user.click(screen.getByRole('combobox', { name: 'Channel' }));
    await user.click(await screen.findByRole('option', { name: 'Email' }));
    await user.click(screen.getByRole('button', { name: 'Record feedback' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const data = JSON.parse(String((post.mock.calls[0][1] as FormData).get('data')));
    expect(data).toMatchObject({ categoryId: 'rating', rating: 2, channel: 'email' });
    expect(data).not.toHaveProperty('priority');
    expect(data).not.toHaveProperty('title');
  } finally {
    post.mockRestore();
  }
});
