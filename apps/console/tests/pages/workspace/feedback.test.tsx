import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { renderWithProviders } from '../../utils';
import { server } from '../../mocks/server';
import { mockUsers } from '../../mocks/handlers';
import { FeedbackOverview as FeedbackCharts } from '../../../src/components/dashboard/FeedbackOverview';
import { FeedbackLink } from '../../../src/components/sidebar/FeedbackLink';
import { SidebarProvider, SidebarMenu } from '../../../src/components/ui/sidebar';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { Dashboard } from '../../../src/pages/workspace/Dashboard';
import { Feedback, FeedbackPage } from '../../../src/pages/workspace/Feedback';
import type { FeedbackEntry, FeedbackOverview } from '@shared/feedback';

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
    { date: '2026-03-01', satisfaction: 200 / 3 },
    { date: '2026-03-02', satisfaction: null },
  ],
  categories: [{ id: 'survey', label: 'Product', count: 4, projectId: 'project-1' }],
  categoryOptions: [{ id: 'survey', label: 'Product', projectId: 'project-1' }],
  invitations: [{ projectId: 'project-1', projectName: 'Test Project', id: 'checkout' }],
  outstanding: 1,
  needsReview: [entry],
  recent: [],
};
function workspace(entries: FeedbackEntry[], viewer = false) {
  const review = vi.fn(async () => undefined);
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
      return HttpResponse.json({ submissions: { entries, total: entries.length, pageSize: 25 } });
    })
  );
  renderWithProviders(
    <Feedback
      category={(item) => <span>{item.categoryId}</span>}
      review={review}
      pending={false}
    />,
    { initialEntries: ['/feedback'] }
  );
  return { review, requests };
}
describe('Feedback workspace', () => {
  it('starts on unpromoted feedback across all dates, opens one record and switches lists', async () => {
    const user = userEvent.setup();
    const { requests, review } = workspace([entry]);
    expect(await screen.findByRole('link', { name: 'Checkout' })).toHaveAttribute(
      'href',
      '/reports/r1'
    );
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByText('Submitted as Original feedback')).toBeInTheDocument();
    expect(screen.getByText('feature')).toBeInTheDocument();
    expect(Object.fromEntries(requests[0])).toEqual({
      tab: 'feedback',
      includePromoted: 'false',
      onlyNew: 'false',
      page: '1',
    });
    await user.click(screen.getByLabelText('Include promoted'));
    await waitFor(() => expect(requests[requests.length - 1]?.get('includePromoted')).toBe('true'));
    await user.click(screen.getByRole('tab', { name: 'Ratings' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('tab')).toBe('ratings'));
    await user.click(screen.getByRole('tab', { name: 'Feature Requests' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('tab')).toBe('features'));
    expect(review).not.toHaveBeenCalled();
  });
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
  it('shows promoted links and leaves viewers read-only', async () => {
    workspace([entry, { ...entry, id: 'other', review: 'promoted' }], true);
    expect(await screen.findByRole('link', { name: 'View report' })).toHaveAttribute(
      'href',
      '/reports/other'
    );
    expect(screen.getByText('Promoted')).toBeInTheDocument();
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
        return HttpResponse.json({ submissions: { entries: [entry], total: 1, pageSize: 25 } });
      })
    );
    renderWithProviders(<FeedbackPage />, {
      initialEntries: ['/feedback?projectId=locked&new=true'],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('This project is unavailable.');
    expect(screen.getByLabelText('Filter by project')).toHaveTextContent('Project unavailable');
    await user.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(await screen.findByRole('link', { name: 'Checkout' })).toBeVisible();
    expect(screen.getByLabelText('Filter by project')).toHaveTextContent('All projects');
    expect(requests[requests.length - 1]?.has('projectId')).toBe(false);
    expect(requests[requests.length - 1]?.get('onlyNew')).toBe('true');
  });
  it.each([true, false])('offers configuration only to admins (viewer %s)', async (viewer) => {
    workspace([], viewer);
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
  it('links the project-wide review queue and individual recent records while retaining the chart during filter changes', async () => {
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
        return HttpResponse.json({
          overview: {
            ...overview,
            recent: [{ ...entry, id: 'direct', message: 'A recent rating' }],
          },
        });
      })
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 7, projectId: 'project-1' }} />);
    const queue = await screen.findByRole('link', { name: 'Open review queue' });
    expect(queue).toHaveAttribute('href', '/feedback?projectId=project-1&new=true');
    expect(screen.getByText(/Only the project filter applies/)).toBeInTheDocument();
    expect(screen.getByText('A recent rating').closest('a')).toHaveAttribute(
      'href',
      '/reports/direct'
    );
    expect(screen.getAllByRole('link')).toHaveLength(3);
    const table = screen.getByRole('table', { name: 'Satisfaction' });
    expect(within(table).getByText('66.67%')).toBeInTheDocument();
    expect(within(table).getByText('No data')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Submission source'));
    await user.click(await screen.findByRole('option', { name: 'Manual' }));
    await waitFor(() => expect(requests[requests.length - 1]?.get('source')).toBe('manual'));
    expect(screen.getByText('3.33')).toBeInTheDocument();
    expect(screen.getByLabelText('Submission source')).toHaveTextContent('Manual');
    expect(queue).toHaveAttribute('href', '/feedback?projectId=project-1&new=true');
    resolve();
    await waitFor(() => expect(document.querySelector('[aria-busy=true]')).toBeNull());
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
    expect(screen.getByText('+0.33 stars vs previous period')).toBeInTheDocument();
    expect(screen.getByText('+50.0% vs previous period')).toBeInTheDocument();
    expect(screen.getByText(/66.67% four or five stars/)).toHaveTextContent(
      '+16.67 percentage points'
    );
    expect(screen.getByText('The checkout was easy').closest('a')).toHaveAttribute(
      'href',
      '/reports/r1'
    );
  });
  it('displays empty periods without suggesting a zero score', async () => {
    server.use(
      http.get('/api/v2/dashboard/feedback', () =>
        HttpResponse.json({
          overview: {
            ...overview,
            previous: null,
            needsReview: [],
            outstanding: 0,
            current: { average: null, ratings: 0, requests: 0, written: 0, satisfaction: null },
            distribution: [0, 0, 0, 0, 0],
            categories: [],
          },
        })
      )
    );
    renderWithProviders(<FeedbackCharts selection={{ range: 'all' }} />);
    expect(await screen.findByText('No ratings in this period.')).toBeInTheDocument();
    expect(screen.getByText('No feedback needs review.')).toBeInTheDocument();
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
    expect(screen.getByText('+0.33 stars vs previous period')).toBeInTheDocument();
    expect(screen.getByText('+50.0% vs previous period')).toBeInTheDocument();
    expect(screen.getByText(/66.67% four or five stars/)).toHaveTextContent(
      '+16.67 percentage points'
    );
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
    await choose('Invitation', 'Test Project · checkout');
    await waitFor(() =>
      expect(requests[requests.length - 1]?.get('invitationId')).toBe('checkout')
    );
    await choose('Submission source', 'Manual');
    await screen.findByText('3.33');
    await choose('Original category', 'Product');
    await waitFor(() =>
      expect(Object.fromEntries(requests[requests.length - 1]!)).toMatchObject({
        categoryId: 'survey',
        source: 'manual',
        invitationProjectId: 'project-1',
        invitationId: 'checkout',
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
            needsReview: [],
            outstanding: 0,
            current: { average: null, ratings: 0, requests: 0, written: 0, satisfaction: null },
            distribution: [0, 0, 0, 0, 0],
            categories: [],
          },
        })
      )
    );
    renderWithProviders(<Dashboard />);
    expect(await screen.findByText('No ratings in this period.')).toBeInTheDocument();
    expect(reports).not.toHaveBeenCalled();
    expect(screen.getByText('No feedback needs review.')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });
});
