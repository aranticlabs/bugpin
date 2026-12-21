import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { renderWithQuery, screen, userEvent, waitFor } from '../../utils';
import {
  UnsavedChangesBar,
  UnsavedChangesProvider,
} from '../../../src/components/UnsavedChangesGuard';
import {
  ProjectSettingsPanel,
  type ProjectSettingsSection,
} from '../../../src/components/project/ProjectSettingsPanel';
import type { Project, ProjectNotificationDefaults } from '@shared/types';
import { toast } from 'sonner';

const { mockGet, mockPatch, mockDelete } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPatch: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock('../../../src/api/client', () => ({
  api: {
    get: mockGet,
    patch: mockPatch,
    delete: mockDelete,
  },
}));

vi.mock('../../../src/components/NotificationSettingsForm', () => ({
  NotificationSettingsForm: ({ disabled }: { disabled?: boolean }) => (
    <p data-disabled={disabled ? 'true' : 'false'}>Team notification fields</p>
  ),
}));

vi.mock('../../../src/components/project/ProjectWhitelistForm', () => ({
  ProjectWhitelistForm: ({ disabled }: { disabled?: boolean }) => (
    <p data-disabled={disabled ? 'true' : 'false'}>Allowed domain fields</p>
  ),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const mockToast = toast as unknown as { success: ReturnType<typeof vi.fn> };

const baseProject: Project = {
  id: 'project-1',
  name: 'Project',
  apiKey: 'api-key',
  reportsCount: 0,
  isActive: true,
  position: 0,
  settings: {
    security: {
      allowedOrigins: ['example.com'],
    },
    defaultAssigneeUserId: 'user-2',
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const notificationDefaults: ProjectNotificationDefaults = {
  id: 'defaults-1',
  projectId: 'project-1',
  defaultEmailEnabled: true,
  defaultNotifyOnNewReport: true,
  defaultNotifyOnStatusChange: false,
  defaultNotifyOnPriorityChange: false,
  defaultNotifyOnAssignment: true,
  defaultNotifyOnDeletion: true,
  defaultNotifyOnNewFeedback: false,
  defaultNotifyOnReporterReply: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function setupMockResponses(
  defaults: ProjectNotificationDefaults | null,
  euPrivacyMode = false,
  project: Project = baseProject
) {
  mockGet.mockImplementation((url: string) => {
    if (url === '/projects/project-1') {
      return Promise.resolve({ data: { project } });
    }
    if (url === '/settings') {
      return Promise.resolve({
        data: {
          settings: {
            privacy: { euPrivacyMode },
          },
        },
      });
    }
    if (url === '/users/assignable') {
      return Promise.resolve({
        data: {
          users: [
            { id: 'user-1', name: 'Admin User', email: 'admin@example.com' },
            { id: 'user-2', name: 'Editor User', email: 'editor@example.com' },
          ],
        },
      });
    }
    if (url === '/notification-preferences/projects/project-1/defaults') {
      return Promise.resolve({ data: { defaults } });
    }
    return Promise.resolve({ data: {} });
  });

  mockPatch.mockResolvedValue({ data: { success: true } });
  mockDelete.mockResolvedValue({ data: { success: true } });
}

const SECTIONS: ProjectSettingsSection[] = ['general', 'notifications', 'reporter-portal'];

function PanelPage({ initial }: { initial: ProjectSettingsSection }) {
  const [section, setSection] = useState<ProjectSettingsSection>(initial);
  return (
    <>
      {SECTIONS.map((item) => (
        <button key={item} type="button" onClick={() => setSection(item)}>
          {`Show ${item}`}
        </button>
      ))}
      <Link to="/elsewhere">Leave page</Link>
      <Link to="/?tab=reports">Switch tab</Link>
      <ProjectSettingsPanel projectId="project-1" section={section} />
    </>
  );
}

function Harness({ initial = 'general' }: { initial?: ProjectSettingsSection }) {
  const [router] = useState(() =>
    createMemoryRouter([
      {
        path: '/',
        element: (
          <UnsavedChangesProvider>
            <PanelPage initial={initial} />
            <UnsavedChangesBar />
          </UnsavedChangesProvider>
        ),
      },
      { path: '/elsewhere', element: <p>Elsewhere page</p> },
    ])
  );
  return <RouterProvider router={router} />;
}

async function makeUnsavedChange(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('combobox', { name: /default assignee/i }));
  await user.click(await screen.findByRole('option', { name: 'Admin User' }));
}

describe('ProjectSettingsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves the portal switches through the existing unsaved-changes flow', async () => {
    setupMockResponses(notificationDefaults, false, {
      ...baseProject,
      reporterPortalPrerequisites: [],
    });
    const user = userEvent.setup();
    renderWithQuery(<Harness initial="reporter-portal" />);
    await user.click(
      await screen.findByRole('switch', { name: 'Use custom reporter portal settings' })
    );
    await user.click(screen.getByRole('switch', { name: 'Let reporters see their reports' }));
    await user.click(screen.getByRole('switch', { name: 'Allow new reports from the portal' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith('/projects/project-1', {
        settings: expect.objectContaining({
          reporterPortal: { enabled: true, allowNewReports: true },
        }),
      })
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    );
  });

  it('saves unrelated General settings without resending an enabled portal after prerequisites fail', async () => {
    setupMockResponses(notificationDefaults, false, {
      ...baseProject,
      reporterPortalPrerequisites: ['smtp'],
      settings: {
        ...baseProject.settings,
        reporterPortal: { enabled: true, allowNewReports: false },
      },
    });
    mockPatch.mockImplementation(async (path: string, body: { settings?: Project['settings'] }) => {
      if (path === '/projects/project-1' && body.settings?.reporterPortal)
        throw { response: { status: 409, data: { message: 'Portal prerequisites missing' } } };
      return { data: { success: true } };
    });
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.click(await screen.findByRole('combobox', { name: /default assignee/i }));
    await user.click(screen.getByRole('option', { name: 'Admin User' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('Settings saved successfully')
    );
    const update = mockPatch.mock.calls.find(([path]) => path === '/projects/project-1')![1] as {
      settings: Project['settings'];
    };
    expect(update.settings).not.toHaveProperty('reporterPortal');
  });

  it('saves project settings and notification defaults', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness />);

    await screen.findByRole('combobox', { name: /default assignee/i });
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    await makeUnsavedChange(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith('/projects/project-1', {
        settings: expect.objectContaining({
          defaultAssigneeUserId: 'user-1',
          security: baseProject.settings?.security,
        }),
      });
    });

    expect(mockPatch).toHaveBeenCalledWith(
      '/notification-preferences/projects/project-1/defaults',
      {
        defaultEmailEnabled: true,
        defaultNotifyOnNewReport: true,
        defaultNotifyOnStatusChange: false,
        defaultNotifyOnPriorityChange: false,
        defaultNotifyOnAssignment: true,
        defaultNotifyOnDeletion: true,
        defaultNotifyOnNewFeedback: false,
        defaultNotifyOnReporterReply: true,
      }
    );

    expect(mockToast.success).toHaveBeenCalled();
  });

  it('deletes notification defaults when custom notifications are turned off', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();
    renderWithQuery(<Harness initial="notifications" />);
    await user.click(
      await screen.findByRole('switch', { name: 'Use custom notification settings' })
    );
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith(
        '/notification-preferences/projects/project-1/defaults'
      )
    );
    expect(mockPatch).toHaveBeenCalledWith('/projects/project-1', {
      settings: expect.objectContaining({ reporterNotifications: null }),
    });
  });

  it('updates the default assignee', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness />);

    await screen.findByRole('combobox', { name: /default assignee/i });

    await user.click(screen.getByRole('button', { name: 'Show general' }));
    await user.click(screen.getByRole('combobox', { name: /default assignee/i }));
    await user.click(await screen.findByText('Admin User'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith('/projects/project-1', {
        settings: expect.objectContaining({
          defaultAssigneeUserId: 'user-1',
        }),
      });
    });
  });

  it('leaves without asking when nothing changed', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness initial="general" />);

    await screen.findByRole('combobox', { name: /default assignee/i });
    await user.click(screen.getByRole('link', { name: 'Leave page' }));

    expect(await screen.findByText('Elsewhere page')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('keeps unsaved changes without asking when only the tab changes', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness initial="general" />);

    await makeUnsavedChange(user);
    await user.click(screen.getByRole('link', { name: 'Switch tab' }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /default assignee/i })).toHaveTextContent(
      'Admin User'
    );
  });

  it('stays on the page when leaving with unsaved changes is canceled', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness initial="general" />);

    await makeUnsavedChange(user);
    await user.click(screen.getByRole('link', { name: 'Leave page' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Unsaved changes');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.queryByText('Elsewhere page')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /default assignee/i })).toHaveTextContent(
      'Admin User'
    );
  });

  it('discards unsaved changes when leaving', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness initial="general" />);

    await makeUnsavedChange(user);
    await user.click(screen.getByRole('link', { name: 'Leave page' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));

    expect(await screen.findByText('Elsewhere page')).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('saves unsaved changes before leaving', async () => {
    setupMockResponses(notificationDefaults);
    const user = userEvent.setup();

    renderWithQuery(<Harness initial="general" />);

    await makeUnsavedChange(user);
    await user.click(screen.getByRole('link', { name: 'Leave page' }));
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Elsewhere page')).toBeInTheDocument();
    expect(mockPatch).toHaveBeenCalledWith('/projects/project-1', {
      settings: expect.objectContaining({ defaultAssigneeUserId: 'user-1' }),
    });
  });
});
