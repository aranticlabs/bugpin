import { beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server';
import {
  fireEvent,
  renderWithQueryAndRouter,
  screen,
  userEvent,
  waitFor,
  within,
} from '../../utils';
import {
  ProjectSettingsPanel,
  type ProjectSettingsSection,
} from '../../../src/components/project/ProjectSettingsPanel';
import type { Project, ProjectNotificationDefaults, ProjectSettings } from '@shared/types';

const overrides: ProjectSettings = {
  security: { allowedOrigins: ['example.com'] },
  reporterNotifications: { emailEnabled: true },
};

const OVERRIDE_KEYS = ['security', 'reporterNotifications'] as const;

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
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeProject(settings: ProjectSettings): Project {
  return {
    id: 'project-1',
    name: 'Project',
    apiKey: 'api-key',
    reportsCount: 0,
    isActive: true,
    position: 0,
    settings,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

let storedProject: Project;
let patchBodies: unknown[];

function mockServer(settings: ProjectSettings, defaults: ProjectNotificationDefaults | null) {
  storedProject = makeProject(settings);
  server.use(
    http.get('/api/v2/projects/:id', () =>
      HttpResponse.json({ success: true, project: storedProject })
    ),
    http.patch('/api/v2/projects/:id', async ({ request }) => {
      patchBodies.push(await request.json());
      return HttpResponse.json({ success: true, project: storedProject });
    }),
    http.get('/api/v2/notification-preferences/projects/:id/defaults', () =>
      HttpResponse.json({ success: true, defaults })
    ),
    http.patch('/api/v2/notification-preferences/projects/:id/defaults', () =>
      HttpResponse.json({ success: true })
    ),
    http.delete('/api/v2/notification-preferences/projects/:id/defaults', () =>
      HttpResponse.json({ success: true })
    )
  );
}

function lastPatchBody() {
  return patchBodies[patchBodies.length - 1];
}

function renderPanel(section: ProjectSettingsSection) {
  return renderWithQueryAndRouter(<ProjectSettingsPanel projectId="project-1" section={section} />);
}

describe('ProjectSettingsPanel overrides', () => {
  beforeEach(() => {
    patchBodies = [];
  });

  it('waits for the global settings before offering inherited values', async () => {
    mockServer({}, null);
    server.use(http.get('/api/v2/settings', () => new HttpResponse(null, { status: 403 })));
    const user = userEvent.setup();
    renderPanel('general');
    expect(
      await screen.findByText(/load upload limits and correspondence language/)
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Maximum image size (MB)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Correspondence Language')).not.toBeInTheDocument();
    server.use(
      http.get('/api/v2/settings', () =>
        HttpResponse.json({
          settings: { uploadLimits: { maxImageUploadSizeMb: 23 }, correspondenceLanguage: 'de' },
        })
      )
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Maximum image size (MB)')).toHaveValue(23);
    expect(screen.getByRole('combobox', { name: 'Correspondence Language' })).toHaveTextContent(
      'Global default (Deutsch)'
    );
    expect(patchBodies).toHaveLength(0);
  });

  it('inherits limits separately, keeps explicit values and saves a correspondence override', async () => {
    mockServer({ uploadLimits: { maxImageUploadSizeMb: 30, maxVideoUploadMbPerDay: 0 } }, null);
    server.use(
      http.get('/api/v2/settings', () =>
        HttpResponse.json({
          settings: {
            uploadLimits: {
              maxImageUploadSizeMb: 12,
              maxVideoUploadSizeMb: 80,
              maxVideoUploadMbPerDay: 500,
            },
            correspondenceLanguage: 'de',
          },
        })
      )
    );
    const user = userEvent.setup();
    renderPanel('general');
    const video = await screen.findByLabelText('Maximum video size (MB)');
    expect(video).toHaveValue(80);
    expect(video).toBeDisabled();
    expect(screen.getByLabelText('Daily video upload quota (MB)')).toHaveValue(0);
    expect(screen.getByLabelText('Daily video upload quota (MB)')).toBeEnabled();
    await user.click(screen.getByRole('switch', { name: 'Use custom maximum image size' }));
    expect(screen.getByLabelText('Maximum image size (MB)')).toHaveValue(12);
    expect(screen.getByLabelText('Maximum image size (MB)')).toBeDisabled();
    await user.click(screen.getByRole('switch', { name: 'Use custom maximum video size' }));
    expect(video).toBeEnabled();
    fireEvent.change(video, { target: { value: '101' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(patchBodies).toHaveLength(0);
    fireEvent.change(video, { target: { value: '80' } });
    const language = screen.getByRole('combobox', { name: 'Correspondence Language' });
    expect(language).toHaveTextContent('Global default (Deutsch)');
    await user.click(language);
    await user.click(screen.getByRole('option', { name: 'Français' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(lastPatchBody()).toEqual({
      settings: {
        uploadLimits: { maxVideoUploadSizeMb: 80, maxVideoUploadMbPerDay: 0 },
        correspondenceLanguage: 'fr',
      },
    });
  });

  it('sends null for the final limit and language when returning to global defaults', async () => {
    mockServer({ uploadLimits: { maxVideoUploadMbPerDay: 0 }, correspondenceLanguage: 'fr' }, null);
    let deleted = false;
    server.use(
      http.delete('/api/v2/notification-preferences/projects/:id/defaults', () => {
        deleted = true;
        return HttpResponse.json({ success: true });
      })
    );
    const user = userEvent.setup();
    renderPanel('general');
    await user.click(
      await screen.findByRole('switch', { name: 'Use custom daily video upload quota' })
    );
    await user.click(screen.getByRole('combobox', { name: 'Correspondence Language' }));
    await user.click(screen.getByRole('option', { name: /Global default/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    );
    expect(lastPatchBody()).toEqual({
      settings: { uploadLimits: null, correspondenceLanguage: null },
    });
    expect(deleted).toBe(false);
  });

  it('saves the project reporter-reply default using its project field name', async () => {
    mockServer(overrides, notificationDefaults);
    const bodies: unknown[] = [];
    server.use(
      http.patch('/api/v2/notification-preferences/projects/:id/defaults', async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ success: true });
      })
    );
    const user = userEvent.setup();
    renderPanel('notifications');
    await user.click(await screen.findByRole('switch', { name: 'Reporter replies' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toHaveProperty('defaultNotifyOnReporterReply', false);
  });

  it.each<{
    section: ProjectSettingsSection;
    switches: RegExp[];
    cleared: (typeof OVERRIDE_KEYS)[number][];
  }>([
    {
      section: 'notifications',
      switches: [/use custom notification settings/i],
      cleared: ['reporterNotifications'],
    },
  ])(
    'sends null for $cleared when Custom is turned off',
    async ({ section, switches, cleared }) => {
      mockServer(overrides, notificationDefaults);
      const user = userEvent.setup();

      renderPanel(section);

      for (const name of switches) {
        const saves = patchBodies.length + 1;
        await user.click(await screen.findByRole('switch', { name }));
        await waitFor(() => expect(patchBodies).toHaveLength(saves));
      }

      const body = lastPatchBody();
      for (const key of OVERRIDE_KEYS) {
        if (cleared.includes(key)) {
          expect(body).toHaveProperty(['settings', key], null);
        } else {
          expect(body).toHaveProperty(['settings', key], overrides[key]);
        }
      }
    }
  );

  it('keeps unsaved edits and adopts untouched fields when the project is refetched', async () => {
    mockServer(overrides, notificationDefaults);
    const user = userEvent.setup();
    const { queryClient } = renderPanel('general');
    const domainRow = (await screen.findByText('example.com')).parentElement;
    if (!domainRow) throw new Error('Domain row not found');
    await user.click(within(domainRow).getByRole('button'));
    storedProject = makeProject({ ...overrides, defaultAssigneeUserId: 'updated-user' });
    await queryClient.refetchQueries({ queryKey: ['project', 'project-1'] });

    expect(await screen.findByText('Current assignee unavailable')).toBeVisible();
    expect(screen.queryByText('example.com')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(lastPatchBody()).toMatchObject({
      settings: { security: null, defaultAssigneeUserId: 'updated-user' },
    });
  });

  it('sends null for the allowed domains when the last domain is removed', async () => {
    mockServer(overrides, notificationDefaults);
    const user = userEvent.setup();

    renderPanel('general');

    const domainRow = (await screen.findByText('example.com')).parentElement;
    if (!domainRow) throw new Error('Domain row not found');
    await user.click(within(domainRow).getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(lastPatchBody()).toHaveProperty(['settings', 'security'], null);
    expect(lastPatchBody()).not.toHaveProperty(['settings', 'widgetLauncherButton']);
  });
});
