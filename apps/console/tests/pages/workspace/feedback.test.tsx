import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { renderWithProviders } from '../../utils';
import { server } from '../../mocks/server';
import { mockUsers } from '../../mocks/handlers';
import {
  FeedbackFilters,
  FeedbackOverview as FeedbackOverviewView,
} from '../../../src/components/dashboard/FeedbackOverview';
import { DEFAULT_DASHBOARD_FILTERS } from '../../../src/components/dashboard/DashboardFilters';
import { FeedbackLink } from '../../../src/components/sidebar/FeedbackLink';
import { SidebarProvider, SidebarMenu } from '../../../src/components/ui/sidebar';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { Dashboard } from '../../../src/pages/workspace/Dashboard';
import { Feedback, FeedbackPage } from '../../../src/pages/workspace/Feedback';
import type { FeedbackEntry, FeedbackFacets, FeedbackOverview } from '@shared/feedback';
import type { DashboardSelection } from '../../../src/hooks/useDashboard';

function FeedbackCharts({ selection }: { selection: DashboardSelection }) {
  const [filters, setFilters] = useState(DEFAULT_DASHBOARD_FILTERS);
  return (
    <>
      <FeedbackFilters selection={selection} filters={filters} onChange={setFilters} enabled />
      <FeedbackOverviewView selection={selection} filters={filters} />
    </>
  );
}

const entry: FeedbackEntry = {
  id: 'r1',
  title: 'Checkout',
  source: 'manual',
  projectId: 'project-1',
  projectName: 'Test Project',
  createdAt: '2026-03-01T10:00:00Z',
  message: 'The checkout was easy',
  rating: 5,
  review: 'new',
  categoryId: 'feature',
  originalCategoryId: 'survey',
  originalCategoryLabel: 'Original feedback',
  invitationId: 'checkout',
  invitationQuestion: 'Ready?',
};
const overview: FeedbackOverview = {
  period: { start: '2026-03-01', end: '2026-03-02', interval: 'day', previousStart: '2026-02-27' },
  current: { average: 10 / 3, ratings: 3, satisfaction: 200 / 3, written: 1, requests: 0 },
  previous: { average: 3, ratings: 2, satisfaction: 50, written: 0, requests: 0 },
  distribution: [1, 0, 0, 1, 1],
  trend: [
    { date: '2026-03-01', ratings: 3, stars: 10 },
    { date: '2026-03-02', ratings: 0, stars: 0 },
  ],
  categories: [{ id: 'survey', label: 'Product', count: 4, projectId: 'project-1' }],
  categoryOptions: [{ id: 'survey', label: 'Product', projectId: 'project-1' }],
  invitations: [{ projectId: 'project-1', projectName: 'Test Project', id: 'checkout' }],
  sources: [{ source: 'manual', count: 4 }],
  outstanding: 1,
  followUp: [{ ...entry, id: 'low', rating: 1, message: 'Hard to find the invoice' }],
  praise: [entry],
  ratingOrigins: {
    feedback: { ratings: 2, average: 4.5 },
    reports: { ratings: 1, average: 1 },
  },
  featureRequests: {
    feedback: 1,
    reports: 2,
    categoryId: 'feature-request',
    latest: [
      { ...entry, id: 'idea', message: 'Add dark mode', rating: null, review: null },
      { ...entry, id: 'wish', message: 'Export to PDF', rating: null },
    ],
  },
};
const facets: FeedbackFacets = {
  status: { all: 2, new: 1, reviewed: 1 },
  ratings: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 3, none: 0 },
  categories: [],
  sources: [{ source: 'manual', count: 3 }],
};
function workspace(entries: FeedbackEntry[], viewer = false, path = '/feedback') {
  const review = vi.fn(async () => undefined);
  const category = vi.fn((item: Pick<FeedbackEntry, 'categoryId'>) => (
    <span>{item.categoryId}</span>
  ));
  const requests: URLSearchParams[] = [];
  if (viewer)
    server.use(
      http.get('/api/v2/auth/me', () =>
        HttpResponse.json({ success: true, authenticated: true, user: mockUsers.viewer })
      )
    );
  server.use(
    http.get('/api/v2/dashboard/submissions', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({
        submissions: { entries, total: entries.length, pageSize: 25, facets },
      });
    })
  );
  renderWithProviders(<Feedback category={category} review={review} pending={false} />, {
    initialEntries: [path],
  });
  return { review, requests, category };
}
describe('Feedback workspace', () => {
  it('starts on the review queue, shows the message once and switches lists', async () => {
    const user = userEvent.setup();
    const { requests, review } = workspace([entry]);
    expect(await screen.findByRole('link', { name: 'The checkout was easy' })).toHaveAttribute(
      'href',
      '/reports/r1'
    );
    expect(screen.getByRole('link', { name: 'Open Checkout' })).toHaveAttribute(
      'href',
      '/reports/r1'
    );
    expect(screen.queryByRole('tablist', { name: 'Feedback workspace' })).toBeNull();
    expect(screen.getByText('Moved from Original feedback')).toBeInTheDocument();
    expect(screen.getByText('Invited · checkout')).toBeInTheDocument();
    expect(screen.getByText('feature')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '5 out of 5 stars' })).toBeInTheDocument();
    expect(Object.fromEntries(requests[0])).toEqual({ status: 'new', page: '1' });
    expect(screen.getByRole('tab', { name: 'Needs review (1)' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await user.click(screen.getByRole('tab', { name: 'All (2)' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('status')).toBe('all'));
    await user.click(screen.getByRole('button', { name: '5 stars (3)' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('rating')).toBe('5'));
    await user.type(screen.getByLabelText('Search feedback'), 'menu{Enter}');
    await waitFor(() => expect(requests[requests.length - 1]?.get('search')).toBe('menu'));
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(requests[requests.length - 1]?.has('rating')).toBe(false));
    expect(review).not.toHaveBeenCalled();
  });
  it('keeps search edits local until submit and syncs the draft when the query changes', async () => {
    const user = userEvent.setup();
    const { requests, category } = workspace([entry], false, '/feedback?q=old&page=2&rating=5');
    await user.click(await screen.findByLabelText('Select Checkout'));
    const input = screen.getByRole('searchbox', { name: 'Search feedback' });
    expect(input).toHaveValue('old');
    expect(category).toHaveBeenCalled();
    category.mockClear();
    await user.clear(input);
    await user.type(input, '  menu  ');
    expect(category).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(Object.fromEntries(requests[1])).toEqual({
      status: 'new',
      page: '1',
      rating: '5',
      search: 'menu',
    });
    expect(input).toHaveValue('menu');
    expect(await screen.findByLabelText('Select Checkout')).not.toBeChecked();
    await user.type(input, ' draft');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(input).toHaveValue(''));
  });
  it.each(['log', ''])(
    'keeps newer edits while navigation for search "%s" is pending',
    async (submitted) => {
      const { requests } = workspace([entry], false, '/feedback?q=old');
      await screen.findByLabelText('Select Checkout');
      const input = screen.getByRole<HTMLInputElement>('searchbox');
      fireEvent.change(input, { target: { value: submitted } });

      // Batch the events so the next edit arrives before the router commits.
      act(() => {
        fireEvent.submit(input.form!);
        fireEvent.change(input, { target: { value: 'login' } });
      });
      await waitFor(() => expect(requests[1]?.get('search')).toBe(submitted || null));
      expect(input).toHaveValue('login');

      fireEvent.submit(input.form!);
      await waitFor(() => expect(requests[2]?.get('search')).toBe('login'));
    }
  );
  it('only reviews explicitly selected items', async () => {
    const user = userEvent.setup();
    const { review } = workspace([
      entry,
      { ...entry, id: 'r2', title: 'Search' },
      { ...entry, id: 'r3', title: 'Home', review: 'reviewed' },
    ]);
    await user.click(await screen.findByLabelText('Select Checkout'));
    await user.click(screen.getByLabelText('Select Search'));
    await user.click(screen.getByRole('button', { name: 'Mark reviewed (2)' }));
    expect(review).toHaveBeenCalledWith({ ids: ['r1', 'r2'], reviewed: true });
    await user.click(screen.getByRole('button', { name: 'Return to New' }));
    expect(review).toHaveBeenCalledWith({ ids: ['r3'], reviewed: false });
  });
  it('has no Promoted view and leaves viewers read-only', async () => {
    workspace([entry], true);
    expect(await screen.findByRole('tab', { name: 'All (2)' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Promoted/ })).toBeNull();
    expect(screen.queryByText('Mark reviewed')).not.toBeInTheDocument();
  });
  it('recovers from a project that is no longer available without dropping the review filter', async () => {
    const user = userEvent.setup();
    const requests: URLSearchParams[] = [];
    server.use(
      http.get('/api/v2/dashboard/submissions', ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        if (params.has('projectId')) {
          return HttpResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
        }
        return HttpResponse.json({
          submissions: { entries: [entry], total: 1, pageSize: 25, facets },
        });
      })
    );
    renderWithProviders(<FeedbackPage />, {
      initialEntries: ['/feedback?projectId=locked&new=true'],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('This project is unavailable.');
    expect(screen.getByLabelText('Filter by project')).toHaveTextContent('Project unavailable');
    await user.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(await screen.findByRole('link', { name: 'The checkout was easy' })).toBeVisible();
    expect(screen.getByLabelText('Filter by project')).toHaveTextContent('All projects');
    expect(requests[requests.length - 1]?.has('projectId')).toBe(false);
    expect(requests[requests.length - 1]?.get('status')).toBe('new');
  });
  it('celebrates an empty review queue', async () => {
    workspace([]);
    expect(await screen.findByText('All caught up')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Configure categories' })).toBeNull();
  });
  it.each([true, false])('offers configuration only to admins (viewer %s)', async (viewer) => {
    workspace([], viewer, '/feedback?status=all');
    expect(await screen.findByText('No matching feedback')).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('link', { name: 'Configure categories' }))).toBe(!viewer);
  });
});

describe('Dashboard feedback', () => {
  it('shows the shared queue count in the active sidebar link', async () => {
    renderWithProviders(
      <SidebarProvider>
        <SidebarMenu>
          <FeedbackLink count={7} onNavigate={() => undefined} />
        </SidebarMenu>
      </SidebarProvider>,
      { initialEntries: ['/feedback'] }
    );
    const link = screen.getByRole('link', { name: 'Feedback' });
    expect(link).toHaveAttribute('href', '/feedback');
    expect(link).toHaveAttribute('data-active', 'true');
    expect(screen.getByLabelText('7 feedback submissions need review')).toHaveTextContent('7');
  });
  it('links the review queue and follow-up records while retaining the chart during filter changes', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    let resolve: () => void = () => undefined;
    const pending = new Promise<void>((done) => {
      resolve = done;
    });
    const requests: URLSearchParams[] = [];
    server.use(
      http.get('/api/v2/dashboard/feedback', async ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        if (params.has('source')) await pending;
        return HttpResponse.json({ overview });
      })
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 7, projectId: 'project-1' }} />);
    const queue = await screen.findByRole('link', { name: /open review queue/ });
    expect(queue).toHaveAttribute('href', '/feedback?projectId=project-1');
    expect(screen.getByText('Hard to find the invoice').closest('a')).toHaveAttribute(
      'href',
      '/reports/low'
    );
    expect(screen.getByLabelText('Where the ratings came from')).toHaveTextContent(
      'Feedback forms4.50 ★ · 2Report forms1.00 ★ · 1'
    );
    expect(screen.getByRole('link', { name: '2 in Reports →' })).toHaveAttribute(
      'href',
      '/reports?projectId=project-1&categoryId=feature-request'
    );
    expect(screen.getByRole('link', { name: '1 in Feedback →' })).toHaveAttribute(
      'href',
      '/feedback?projectId=project-1&status=all&category=feature-request'
    );
    expect(screen.getByText('Add dark mode').closest('a')).toHaveTextContent('Reports');
    expect(screen.getByText('Export to PDF').closest('a')).toHaveTextContent(
      'Feedback · Needs review'
    );
    const table = screen.getByRole('table', { name: 'Average rating over time' });
    expect(within(table).getByText('Mar 1')).toBeInTheDocument();
    expect(within(table).getAllByText('3.33 ★')).toHaveLength(2);
    expect(screen.getByText('Period 3.33')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Submission source'));
    await user.click(await screen.findByRole('option', { name: 'Manual' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('source')).toBe('manual'));
    expect(screen.getByText('3.33')).toBeInTheDocument();
    expect(screen.getByLabelText('Submission source')).toHaveTextContent('Manual');
    resolve();
    await waitFor(() => expect(document.querySelector('[aria-busy=true]')).toBeNull());
    await user.click(screen.getByLabelText('Submission source'));
    await user.click(await screen.findByRole('option', { name: 'All sources' }));
    await waitFor(() => expect(requests[requests.length - 1]?.has('source')).toBe(false));
  });
  it('uses global category styling for shared IDs and project styling for local IDs', async () => {
    const shared = { id: 'survey', label: 'Product', icon: 'star', color: 'blue', archived: true };
    const local = { id: 'local', label: 'Support', icon: 'heart', color: 'red' };
    server.use(
      http.get('/api/v2/settings/categories', () =>
        HttpResponse.json({
          categories: { categories: [shared] },
          projectCategories: {
            'project-1': { categories: [{ ...shared, label: 'Override' }, local] },
          },
        })
      ),
      http.get('/api/v2/dashboard/feedback', () =>
        HttpResponse.json({
          overview: {
            ...overview,
            categories: [
              { id: 'survey', label: 'Product', count: 3 },
              { id: 'local', label: 'Support', count: 1, projectId: 'project-1' },
            ],
          },
        })
      )
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 30 }} />);
    await waitFor(() => {
      expect(screen.getByText('Product').parentElement?.querySelector('svg')).toHaveClass(
        'lucide-star',
        WORKFLOW_COLOR_TEXT.blue
      );
      expect(screen.getByText('Support').parentElement?.querySelector('svg')).toHaveClass(
        'lucide-heart',
        WORKFLOW_COLOR_TEXT.red
      );
    });
  });
  it('shows overlapping counts, scores and accessible links', async () => {
    server.use(http.get('/api/v2/dashboard/feedback', () => HttpResponse.json({ overview })));
    renderWithProviders(<FeedbackCharts selection={{ range: 30 }} />);
    expect(await screen.findByText('3.33')).toBeInTheDocument();
    expect(screen.getByText('+0.33 stars')).toBeInTheDocument();
    expect(screen.getByText('67% positive')).toBeInTheDocument();
    expect(screen.getByText('0% neutral · 33% negative')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: '2 positive, 0 neutral, 1 negative ratings' })
    ).toBeInTheDocument();
    expect(screen.getByText('The checkout was easy').closest('a')).toHaveAttribute(
      'href',
      '/reports/r1'
    );
    expect(screen.getByText('Manual')).toBeInTheDocument();
  });
  it('displays empty periods without suggesting a zero score', async () => {
    server.use(
      http.get('/api/v2/dashboard/feedback', () =>
        HttpResponse.json({
          overview: {
            ...overview,
            previous: null,
            followUp: [],
            praise: [],
            outstanding: 0,
            current: { average: null, ratings: 0, requests: 0, written: 0, satisfaction: null },
            distribution: [0, 0, 0, 0, 0],
            categories: [],
          },
        })
      )
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 'all' }} />);
    expect(await screen.findAllByText('No ratings in this period.')).toHaveLength(2);
    expect(screen.getByText('No low ratings in this period.')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });
  it('keeps project and dates across views and saves the selected view', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const saved: unknown[] = [];
    const requests: URLSearchParams[] = [];
    server.use(
      http.get('/api/v2/dashboard/feedback', ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ overview });
      }),
      http.patch('/api/v2/user-preferences/me', async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({ preferences: saved[saved.length - 1] });
      })
    );
    renderWithProviders(<Dashboard />);
    expect(await screen.findByText('Active reports')).toBeInTheDocument();
    const choose = async (label: string, name: string) => {
      await user.click(screen.getByLabelText(label));
      await user.click(await screen.findByRole('option', { name }));
    };
    await choose('Filter by project', 'Test Project');
    await choose('Time range', 'Custom dates');
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-03-02' } });
    await user.click(screen.getByRole('tab', { name: 'Feedback' }));
    expect(await screen.findByText('3.33')).toBeInTheDocument();
    expect(screen.getByText('+0.33 stars')).toBeInTheDocument();
    expect(screen.getByText('67% positive')).toBeInTheDocument();
    expect(screen.getByText('The checkout was easy').closest('a')).toHaveAttribute(
      'href',
      '/reports/r1'
    );
    expect(Object.fromEntries(requests[0])).toMatchObject({
      projectId: 'project-1',
      range: 'custom',
      start: '2026-03-01',
      end: '2026-03-02',
    });
    await choose('Submission source', 'Manual');
    await screen.findByText('3.33');
    await choose('Original category', 'Product');
    await waitFor(() =>
      expect(Object.fromEntries(requests[requests.length - 1]!)).toMatchObject({
        categoryId: 'survey',
        source: 'manual',
      })
    );
    await user.click(screen.getByRole('tab', { name: 'Reports' }));
    expect(await screen.findByText('Active reports')).toBeInTheDocument();
    expect(screen.getByLabelText('Start date')).toHaveValue('2026-03-01');
    expect(screen.getByLabelText('Filter by project')).toHaveTextContent('Test Project');
    expect(saved).toContainEqual({ dashboardView: 'feedback' });
  });
  it('restores Feedback from user preferences and displays empty periods', async () => {
    const reports = vi.fn();
    server.use(
      http.get('/api/v2/dashboard/overview', () => {
        reports();
        return HttpResponse.json({});
      }),
      http.get('/api/v2/user-preferences/me', async () => {
        await delay(50);
        return HttpResponse.json({ preferences: { dashboardView: 'feedback' } });
      }),
      http.get('/api/v2/dashboard/feedback', () =>
        HttpResponse.json({
          overview: {
            ...overview,
            previous: null,
            followUp: [],
            praise: [],
            outstanding: 0,
            current: { average: null, ratings: 0, requests: 0, written: 0, satisfaction: null },
            distribution: [0, 0, 0, 0, 0],
            categories: [],
          },
        })
      )
    );
    renderWithProviders(<Dashboard />);
    expect(await screen.findAllByText('No ratings in this period.')).toHaveLength(2);
    expect(reports).not.toHaveBeenCalled();
    expect(screen.getByText('No five-star messages in this period.')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });
});

describe('Feedback setup', () => {
  it.each([
    [
      false,
      'Start collecting feedback',
      'Set up Feedback & Ratings',
      '/projects/project-1?tab=widget&profileTab=forms',
    ],
    [
      true,
      'Ready to receive feedback',
      'Test the launcher',
      '/projects/project-1?tab=widget&profileTab=forms#widget-preview',
    ],
  ] as const)('uses project settings when ready is %s', async (ready, title, button, href) => {
    server.use(
      http.get('/api/v2/dashboard/submissions', () =>
        HttpResponse.json({
          submissions: {
            entries: [],
            total: 0,
            pageSize: 25,
            collection: {
              hasProjects: true,
              feedbackProjectId: ready ? 'project-1' : undefined,
            },
          },
        })
      )
    );
    renderWithProviders(<Feedback category={() => null} review={vi.fn()} pending={false} />, {
      initialEntries: ['/feedback?projectId=project-1'],
    });
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('link', { name: button })).toHaveAttribute('href', href);
  });
  it('explains setup without linking viewers to admin settings', async () => {
    server.use(
      http.get('/api/v2/auth/me', () =>
        HttpResponse.json({ success: true, authenticated: true, user: mockUsers.viewer })
      ),
      http.get('/api/v2/dashboard/submissions', () =>
        HttpResponse.json({
          submissions: {
            entries: [],
            total: 0,
            pageSize: 25,
            collection: { hasProjects: true },
          },
        })
      )
    );
    renderWithProviders(<Feedback category={() => null} review={vi.fn()} pending={false} />);
    expect(await screen.findByText(/An administrator can set up/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Set up Feedback & Ratings' })).toBeNull();
  });
  it('offers global setup on an empty dashboard and hides it for filtered results', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v2/dashboard/feedback', () =>
        HttpResponse.json({
          overview: {
            ...overview,
            categories: [],
            current: { ratings: 0, average: null, written: 0, requests: 0, satisfaction: null },
            outstanding: 0,
            followUp: [],
            praise: [],
            sources: [],
            collection: { hasProjects: true },
          },
        })
      )
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 7 }} />);
    const setup = await screen.findByRole('link', { name: 'Set up Feedback & Ratings' });
    expect(setup).toHaveAttribute('href', '/settings/widget/profiles');
    await user.click(screen.getByLabelText('Submission source'));
    await user.click(screen.getByRole('option', { name: 'Widget' }));
    await waitFor(() => expect(setup).not.toBeInTheDocument());
  });
});
