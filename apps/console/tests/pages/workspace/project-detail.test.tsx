import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server';
import { mockUsers } from '../../mocks/handlers';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';
import { useAuth } from '../../../src/contexts/AuthContext';
import { ProjectDetail } from '../../../src/pages/workspace/ProjectDetail';
import type { User } from '@shared/types';

vi.mock('../../../src/pages/workspace/Reports', () => ({
  Reports: ({ projectId, headerStart }: { projectId?: string; headerStart?: ReactNode }) => (
    <>
      {headerStart}
      <p>Reports for {projectId}</p>
    </>
  ),
}));

vi.mock('../../../src/pages/settings/Webhooks', () => ({
  Webhooks: ({ projectId }: { projectId?: string }) => <p>Webhooks for {projectId}</p>,
}));

vi.mock('../../../src/components/project/ProjectIntegrations', () => ({
  ProjectIntegrations: ({ projectId }: { projectId: string }) => (
    <p>Integrations for {projectId}</p>
  ),
}));

vi.mock('../../../src/components/project/ProjectSettingsPanel', () => ({
  ProjectSettingsPanel: ({ section }: { section: string }) => <p>Settings section {section}</p>,
}));

vi.mock('../../../src/pages/widget/profiles/ProjectWidgetTab', () => ({
  ProjectWidgetTab: ({ projectId }: { projectId: string }) => {
    if (projectId === 'project-2') throw new Error('Failed to fetch dynamically imported module');
    return <p>Widget for {projectId}</p>;
  },
}));

vi.mock('../../../src/components/project/ProjectWorkflow', () => ({
  ProjectWorkflow: () => <input aria-label="Workflow draft" />,
}));

vi.mock('../../../src/components/project/ProjectPrioritiesChannels', () => ({
  ProjectPrioritiesChannels: () => <input aria-label="Report Settings draft" />,
}));

function SignedIn({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  return isLoading || !user ? null : <>{children}</>;
}

function CurrentUrl() {
  const location = useLocation();
  return (
    <output aria-label="Current URL">{location.pathname + location.search + location.hash}</output>
  );
}

function renderProject(entry: string) {
  return renderWithProviders(
    <SignedIn>
      <Routes>
        <Route path="/projects/:id" element={<ProjectDetail />} />
      </Routes>
      <CurrentUrl />
    </SignedIn>,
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

describe('ProjectDetail', () => {
  it('opens on the project reports for admins', async () => {
    renderProject('/projects/project-1');

    expect(await screen.findByRole('heading', { name: 'Test Project' })).toBeInTheDocument();
    expect(screen.getByText('Reports for project-1')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Reports',
      'Widget',
      'General',
      'Notifications',
      'Reporter Portal',
      'Workflow',
      'Report Settings',
      'Integrations',
    ]);
  });

  it.each([
    ['workflow', 'Workflow'],
    ['priorities-channels', 'Report Settings'],
  ])('opens a %s deep link and preserves the draft across tab switches', async (tab, label) => {
    const user = userEvent.setup();
    renderProject('/projects/project-1?tab=' + tab);

    const draft = await screen.findByLabelText(label + ' draft', {}, { timeout: 5000 });
    await user.type(draft, 'Edit');
    await user.click(screen.getByRole('tab', { name: 'Reports' }));
    expect(screen.getByText('Reports for project-1')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: label }));
    expect(screen.getByLabelText(label + ' draft')).toHaveValue('Edit');
    expect(screen.getByRole('tab', { name: label })).toHaveAttribute('data-state', 'active');
  });

  it('keeps the workflow draft accessible when another tab fails', async () => {
    const user = userEvent.setup();
    renderProject('/projects/project-2?tab=workflow');
    await user.type(await screen.findByLabelText('Workflow draft'), 'Edit');

    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await user.click(screen.getByRole('tab', { name: 'Widget' }));
      expect(await screen.findByRole('button', { name: 'Reload page' })).toBeVisible();
      await user.click(screen.getByRole('tab', { name: 'Workflow' }));
      expect(screen.getByLabelText('Workflow draft')).toHaveValue('Edit');
    } finally {
      error.mockRestore();
    }
  });

  it('switches settings sections through the URL', async () => {
    const user = userEvent.setup();
    renderProject('/projects/project-1');

    await user.click(await screen.findByRole('tab', { name: 'General' }));
    expect(screen.getByText('Settings section general').closest('div')).not.toHaveClass('hidden');
    expect(screen.getByLabelText('Current URL')).toHaveTextContent(
      '/projects/project-1?tab=general'
    );

    await user.click(screen.getByRole('tab', { name: 'Reports' }));
    expect(screen.getByLabelText('Current URL')).toHaveTextContent(/^\/projects\/project-1$/);
    expect(screen.getByText('Settings section general').closest('div')).toHaveClass('hidden');
  });

  it.each([
    ['launcher', 'launcher'],
    ['dialog', 'dialog'],
    ['feedback-ratings', 'invitations'],
    ['prompts', 'invitations'],
    ['language', 'language'],
    ['capture', 'capture'],
  ])('redirects %s to the shared editor', async (legacy, tab) => {
    renderProject('/projects/project-1?tab=' + legacy);
    await waitFor(() =>
      expect(screen.getByLabelText('Current URL')).toHaveTextContent(
        '/projects/project-1?tab=widget&profileTab=' + tab
      )
    );
    expect(screen.getByRole('tab', { name: 'Widget' })).toHaveAttribute('data-state', 'active');
  });
  it('preserves the preview fragment and other parameters on legacy widget links', async () => {
    renderProject('/projects/project-1?tab=prompts&source=setup#feedback-preview');
    expect(await screen.findByText('Widget for project-1')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByLabelText('Current URL')).toHaveTextContent(
        '/projects/project-1?tab=widget&source=setup&profileTab=invitations#feedback-preview'
      )
    );
  });

  it.each([mockUsers.editor, mockUsers.viewer])(
    'keeps the Widget tab private for $role users',
    async (user) => {
      signInAs(user);
      renderProject('/projects/project-1?tab=widget&profileTab=dialog');
      expect(await screen.findByText('Reports for project-1')).toBeVisible();
      expect(screen.queryByRole('tab', { name: 'Widget' })).toBeNull();
    }
  );

  it('groups issue trackers and webhooks under Integrations', async () => {
    renderProject('/projects/project-1?tab=integrations');

    expect(await screen.findByText('Integrations for project-1')).toBeInTheDocument();
    expect(screen.getByText('Webhooks for project-1')).toBeInTheDocument();
  });

  it('opens the visible Reporter Portal tab for admins', async () => {
    renderProject('/projects/project-1?tab=reporter-portal');
    expect(await screen.findByRole('tab', { name: 'Reporter Portal' })).toHaveAttribute(
      'data-state',
      'active'
    );
    expect(screen.getByText('Settings section reporter-portal').closest('div')).not.toHaveClass(
      'hidden'
    );
  });

  it('shows viewers only the reports, even with a settings tab in the URL', async () => {
    signInAs(mockUsers.viewer);
    renderProject('/projects/project-1?tab=general');

    expect(await screen.findByText('Reports for project-1')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByText(/Settings section/)).not.toBeInTheDocument();
  });

  it('lets anyone pin the project', async () => {
    const user = userEvent.setup();
    const pinned: string[] = [];
    signInAs(mockUsers.viewer);
    server.use(
      http.put('/api/v2/projects/:id/pin', ({ params }) => {
        pinned.push(String(params.id));
        return HttpResponse.json({ success: true });
      })
    );
    renderProject('/projects/project-1');

    await user.click(await screen.findByRole('button', { name: 'Pin Test Project' }));
    await waitFor(() => expect(pinned).toEqual(['project-1']));
  });

  it('shows an icon-only pin next to the title, filled once pinned', async () => {
    server.use(
      http.get('/api/v2/projects/pinned', () =>
        HttpResponse.json({
          success: true,
          projects: [
            { id: 'project-1', name: 'Test Project', isActive: true, openReportsCount: 0 },
          ],
        })
      )
    );
    renderProject('/projects/project-1');

    const pin = await screen.findByRole('button', { name: 'Unpin Test Project' });
    expect(pin).toHaveAttribute('aria-pressed', 'true');
    expect(pin).not.toHaveTextContent(/pin/i);
    expect(pin.querySelector('svg')).toHaveClass('fill-current', 'text-primary');
    expect(screen.getByRole('heading', { name: 'Test Project' }).parentElement).toContainElement(
      pin
    );
  });

  it('shows the status pill next to the title for active projects too', async () => {
    renderProject('/projects/project-1');

    const heading = await screen.findByRole('heading', { name: 'Test Project' });
    expect(heading.parentElement).toHaveTextContent('Active');
  });

  it('explains an unknown project', async () => {
    renderProject('/projects/missing');

    expect(
      await screen.findByText('This project does not exist or was deleted.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All Projects' })).toHaveAttribute('href', '/projects');
  });
});
