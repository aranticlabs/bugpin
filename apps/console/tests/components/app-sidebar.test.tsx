import { describe, it, expect } from 'vitest';
import { Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../utils';
import { AppSidebar } from '../../src/components/sidebar/AppSidebar';
import { SidebarProvider } from '../../src/components/ui/sidebar';
import { BrandingProvider } from '../../src/contexts/BrandingContext';
import { server } from '../mocks/server';
import { mockUsers } from '../mocks/handlers';
import type { User } from '@shared/types';

function CurrentPath() {
  const location = useLocation();
  return <output aria-label="Current path">{location.pathname}</output>;
}

function renderSidebar(entry = '/') {
  return renderWithProviders(
    <BrandingProvider>
      <SidebarProvider defaultOpen={true}>
        <Routes>
          <Route path="*" element={<AppSidebar />} />
        </Routes>
        <CurrentPath />
      </SidebarProvider>
    </BrandingProvider>,
    { initialEntries: [entry] }
  );
}

function signInAs(user: Partial<User> & Pick<User, 'id' | 'email' | 'name' | 'role'>) {
  server.use(
    http.get('/api/v2/auth/me', () =>
      HttpResponse.json({ success: true, authenticated: true, user })
    )
  );
}

describe('AppSidebar', () => {
  it('puts Feedback directly after Reports and shows the shared count for viewers', async () => {
    signInAs(mockUsers.viewer);
    server.use(
      http.get('/api/v2/reports/feedback/count', () =>
        HttpResponse.json({ success: true, count: 3 })
      )
    );
    renderSidebar('/feedback');
    expect(await screen.findByLabelText('3 feedback submissions need review')).toBeInTheDocument();
    const reports = screen.getByRole('link', { name: 'Reports' });
    expect(reports.closest('li')?.nextElementSibling).toContainElement(
      screen.getByRole('link', { name: 'Feedback' })
    );
  });

  it('refreshes the new-reporter-activity count and removes its badge at zero', async () => {
    let count = 3;
    server.use(
      http.get('/api/v2/reports/reporter-activity/count', () =>
        HttpResponse.json({ success: true, count })
      )
    );
    const { queryClient } = renderSidebar();
    expect(await screen.findByLabelText('3 reports with new reporter activity')).toHaveTextContent(
      '3'
    );
    count = 0;
    await queryClient.invalidateQueries({ queryKey: ['reporter-activity-count'] });
    await waitFor(() =>
      expect(
        screen.queryByLabelText('3 reports with new reporter activity')
      ).not.toBeInTheDocument()
    );
  });

  it('shows the workspace navigation for admins', async () => {
    renderSidebar();

    expect(await screen.findByText('Admin User')).toBeInTheDocument();
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    expect(screen.queryByText('Widget')).not.toBeInTheDocument();
    expect(screen.queryByText('Console')).not.toBeInTheDocument();
  });

  it('switches to the settings navigation inside /settings', async () => {
    renderSidebar('/settings/general');

    expect(await screen.findByRole('link', { name: 'Back to Console' })).toHaveAttribute(
      'href',
      '/'
    );
    for (const group of [
      'Account',
      'Workspace',
      'Widget',
      'Team',
      'Security & Privacy',
      'System',
    ]) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('data-active', 'true');
    expect(screen.queryByRole('link', { name: /Reports/ })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('link', { name: 'Storage' })).queryByText('Enterprise feature')
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('link', { name: /Branding/ })).getByText('Enterprise feature')
    ).toBeInTheDocument();
  });

  it('opens account pages from the user menu', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderSidebar();

    const userButton = (await screen.findByText('Admin User')).closest('button');
    expect(userButton).not.toBeNull();
    await user.click(userButton as HTMLButtonElement);
    await user.click(await screen.findByRole('menuitem', { name: /notifications/i }));
    expect(screen.getByLabelText('Current path')).toHaveTextContent(
      '/settings/account/notifications'
    );
  });

  it('keeps admin navigation from non-admin users', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    signInAs(mockUsers.viewer);
    renderSidebar();

    expect(await screen.findByText('Viewer User')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Projects' })).toBeInTheDocument();

    const userButton = screen.getByText('Viewer User').closest('button');
    await user.click(userButton as HTMLButtonElement);
    expect(await screen.findByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
    expect(await screen.findByRole('menuitem', { name: /profile/i })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /api tokens/i })).not.toBeInTheDocument();
  });

  it('shows only account settings to non-admin users', async () => {
    signInAs(mockUsers.editor);
    renderSidebar('/settings/account/profile');

    expect(await screen.findByRole('link', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.queryByText('System')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /API Tokens/ })).not.toBeInTheDocument();
  });
  it('offers API tokens in the sidebar, not the user menu, to non-admins with API access', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    signInAs({ ...mockUsers.viewer, apiAccessEnabled: true });
    renderSidebar('/settings/account/profile');

    expect(await screen.findByRole('link', { name: /API Tokens/ })).toBeInTheDocument();
    const userButton = screen.getByText('Viewer User').closest('button');
    await user.click(userButton as HTMLButtonElement);
    expect(await screen.findByRole('menuitem', { name: /profile/i })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /api tokens/i })).not.toBeInTheDocument();
  });
  it('links the report views with their counts', async () => {
    renderSidebar();

    const badgeOf = (name: string) =>
      screen
        .getByRole('link', { name })
        .closest('li')
        ?.querySelector('[data-sidebar="menu-badge"]');
    await waitFor(() => expect(badgeOf('Open')).toHaveTextContent('7'));
    expect(badgeOf('Assigned to me')).toHaveTextContent('2');
    expect(badgeOf('Unassigned')).toHaveTextContent('3');
    expect(badgeOf('Reports')).toHaveTextContent('17');
    expect(await screen.findByRole('link', { name: 'Assigned to me' })).toHaveAttribute(
      'href',
      '/reports?assignedTo=__me__&statusCategory=open'
    );
    expect(screen.getByRole('link', { name: 'Unassigned' })).toHaveAttribute(
      'href',
      '/reports?assignedTo=__unassigned__&statusCategory=open'
    );
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      '/reports?statusCategory=open'
    );
  });

  it('highlights the view that matches the current filters', async () => {
    renderSidebar('/reports?statusCategory=open');

    expect(await screen.findByRole('link', { name: 'Open' })).toHaveAttribute(
      'data-active',
      'true'
    );
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('data-active', 'false');
  });

  it('nests pinned projects under Projects and lists recent reports', async () => {
    server.use(
      http.get('/api/v2/projects/pinned', () =>
        HttpResponse.json({
          success: true,
          projects: [
            { id: 'project-1', name: 'Test Project', isActive: true, openReportsCount: 4 },
          ],
        })
      ),
      http.get('/api/v2/reports/recent', () =>
        HttpResponse.json({
          success: true,
          reports: [
            {
              id: 'report-9',
              title: 'Checkout button not clickable',
              projectId: 'project-1',
              status: 'open',
              viewedAt: '2026-11-05T10:00:00Z',
            },
          ],
        })
      )
    );
    renderSidebar('/projects/project-1');

    const pinned = await screen.findByRole('list', { name: 'Pinned projects' });
    const link = within(pinned).getByRole('link', { name: /^Test Project/ });
    expect(link).toHaveAttribute('href', '/projects/project-1');
    expect(link).toHaveAttribute('data-active', 'true');
    expect(
      await screen.findByRole('link', { name: 'Checkout button not clickable' })
    ).toHaveAttribute('href', '/reports/report-9');
  });

  it('shows five recent reports and reveals more on demand', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    server.use(
      http.get('/api/v2/reports/recent', () =>
        HttpResponse.json({
          success: true,
          reports: Array.from({ length: 12 }, (_, index) => ({
            id: `report-${index + 1}`,
            title: `Recent report ${index + 1}`,
            projectId: 'project-1',
            status: 'open',
            viewedAt: '2026-11-05T10:00:00Z',
          })),
        })
      )
    );
    renderSidebar();

    expect(await screen.findByRole('link', { name: 'Recent report 5' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Recent report 6' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('link', { name: 'Recent report 10' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Recent report 11' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('link', { name: 'Recent report 12' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByRole('link', { name: 'Recent report 6' })).not.toBeInTheDocument();
  });

  it('hides the Recent group until a report was opened', async () => {
    renderSidebar();

    expect(await screen.findByRole('link', { name: 'Open' })).toBeInTheDocument();
    expect(screen.queryByText('Recent')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Pinned projects' })).not.toBeInTheDocument();
  });
  it('collapses and expands the pinned projects and remembers the choice', async () => {
    const user = userEvent.setup();
    let stored: Record<string, unknown> = {};
    server.use(
      http.get('/api/v2/user-preferences/me', () =>
        HttpResponse.json({ success: true, preferences: stored })
      ),
      http.patch('/api/v2/user-preferences/me', async ({ request }) => {
        stored = { ...stored, ...((await request.json()) as Record<string, unknown>) };
        return HttpResponse.json({ success: true, preferences: stored });
      })
    );
    server.use(
      http.get('/api/v2/projects/pinned', () =>
        HttpResponse.json({
          success: true,
          projects: [
            { id: 'project-1', name: 'Test Project', isActive: true, openReportsCount: 4 },
          ],
        })
      )
    );
    const view = renderSidebar('/projects/project-1');

    expect(await screen.findByRole('list', { name: 'Pinned projects' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('data-active', 'false');

    await user.click(screen.getByRole('button', { name: 'Hide pinned projects' }));
    expect(screen.queryByRole('list', { name: 'Pinned projects' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('data-active', 'true');
    await waitFor(() => expect(stored).toEqual({ pinnedProjectsOpen: false }));

    view.unmount();
    renderSidebar('/projects/project-1');
    expect(await screen.findByRole('button', { name: 'Show pinned projects' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Pinned projects' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show pinned projects' }));
    expect(await screen.findByRole('list', { name: 'Pinned projects' })).toBeInTheDocument();
  });

  it('shows no collapse toggle without pinned projects', async () => {
    renderSidebar();

    expect(await screen.findByRole('link', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pinned projects/i })).not.toBeInTheDocument();
  });

  it('links to the Reporter Portal team sign-in from the user menu while it is available', async () => {
    server.use(
      http.get('/api/v2/auth/portal-team-sign-in', () =>
        HttpResponse.json({
          success: true,
          url: 'https://portal.example.com/reporter-portal/team-login',
        })
      )
    );
    renderSidebar();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Admin User/ }));
    const item = await screen.findByRole('menuitem', {
      name: /^Reporter Portal\s*\(opens in a new tab\)$/,
    });
    expect(item).toHaveAttribute('href', 'https://portal.example.com/reporter-portal/team-login');
    expect(item).toHaveAttribute('target', '_blank');
    expect(item).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('hides the Reporter Portal item while team sign-in is unavailable', async () => {
    let checks = 0;
    server.use(
      http.get('/api/v2/auth/portal-team-sign-in', () => {
        checks++;
        return HttpResponse.json({ success: true, url: null });
      })
    );
    renderSidebar();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Admin User/ }));
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    await waitFor(() => expect(checks).toBeGreaterThan(0));
    expect(
      screen.queryByRole('menuitem', { name: /^Reporter Portal\s*\(opens in a new tab\)$/ })
    ).not.toBeInTheDocument();
  });

  it('checks team sign-in again each time the user menu opens', async () => {
    let url: string | null = null;
    server.use(
      http.get('/api/v2/auth/portal-team-sign-in', () => HttpResponse.json({ success: true, url }))
    );
    renderSidebar();
    const user = userEvent.setup();
    const trigger = await screen.findByRole('button', { name: /Admin User/ });
    await user.click(trigger);
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: /^Reporter Portal\s*\(opens in a new tab\)$/ })
    ).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    url = 'https://portal.example.com/reporter-portal/team-login';
    await user.click(trigger);
    expect(
      await screen.findByRole('menuitem', { name: /^Reporter Portal\s*\(opens in a new tab\)$/ })
    ).toHaveAttribute('href', url);
  });
});
