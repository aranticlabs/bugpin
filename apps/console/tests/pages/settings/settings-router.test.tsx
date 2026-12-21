import type { ReactNode } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server';
import { mockUsers } from '../../mocks/handlers';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import { mockSettingsServer } from './settingsServer';
import { useAuth } from '../../../src/contexts/AuthContext';
import { SettingsRouter } from '../../../src/pages/settings/SettingsRouter';
import { api } from '../../../src/api/client';
import type { User } from '@shared/types';

function CurrentPath() {
  const location = useLocation();
  return <output aria-label="Current path">{location.pathname}</output>;
}

function SignedIn({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  return isLoading || !user ? null : <>{children}</>;
}

function renderSettings(entry: string) {
  return renderWithProviders(
    <SignedIn>
      <Routes>
        <Route path="/" element={<p>Dashboard</p>} />
        <Route path="/projects" element={<p>Projects list</p>} />
        <Route path="/settings/*" element={<SettingsRouter />} />
      </Routes>
      <Link to="/projects">Leave settings</Link>
      <CurrentPath />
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SettingsRouter', () => {
  it('opens the reporters tab of the Reporter Portal for admins', async () => {
    server.use(
      http.get('/api/v2/reporters', () =>
        HttpResponse.json({ reporters: [], total: 0, nextCursor: null })
      )
    );
    renderSettings('/settings/reporter-portal?tab=reporters');
    expect(await screen.findByRole('heading', { name: 'Reporter Portal' })).toBeInTheDocument();
    expect(await screen.findByText('No reporters yet', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it.each(['editor', 'viewer'] as const)(
    'denies the Reporter Portal page to %s users before fetching reporters',
    async (role) => {
      signInAs(mockUsers[role]);
      let requested = false;
      server.use(
        http.get('/api/v2/reporters', () => {
          requested = true;
          return HttpResponse.json({ reporters: [] });
        })
      );
      renderSettings('/settings/reporter-portal?tab=reporters');
      expect(
        await screen.findByRole('heading', { name: 'Profile' }, { timeout: 5000 })
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
      expect(requested).toBe(false);
    }
  );

  it('offers Settings, Reporters and Rate Limits tabs on the Reporter Portal page', async () => {
    const user = userEvent.setup();
    renderSettings('/settings/reporter-portal');

    const tabs = await screen.findAllByRole('tab', {}, { timeout: 5000 });
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Settings', 'Reporters', 'Rate Limits']);
    expect(await screen.findByLabelText('Portal Base URL')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Rate Limits' }));
    expect(await screen.findByLabelText('Event streams per session')).toBeVisible();
  });

  it('opens the Settings tab when saving from another tab finds an invalid portal address', async () => {
    const settingsServer = mockSettingsServer();
    const user = userEvent.setup();
    renderSettings('/settings/reporter-portal');
    await user.type(
      await screen.findByLabelText('Portal Base URL', {}, { timeout: 5000 }),
      'not-a-url'
    );
    await user.click(screen.getByRole('tab', { name: 'Rate Limits' }));
    const streams = await screen.findByLabelText('Event streams per session');
    await user.clear(streams);
    await user.type(streams, '4');

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('data-state', 'active')
    );
    expect(screen.getByText('Please enter a valid URL')).toBeInTheDocument();
    expect(settingsServer.puts).toHaveLength(0);

    // The edit on the other tab is still there and is saved once the address is fixed.
    await user.clear(screen.getByLabelText('Portal Base URL'));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() =>
      expect(settingsServer.puts).toEqual([{ reporterPortalLimits: { sseStreamsPerSession: 4 } }])
    );
  });

  it('stays on the invalid portal address when saving from the leave dialog fails', async () => {
    mockSettingsServer();
    const user = userEvent.setup();
    renderSettings('/settings/reporter-portal');
    await user.type(
      await screen.findByLabelText('Portal Base URL', {}, { timeout: 5000 }),
      'not-a-url'
    );
    await user.click(screen.getByRole('tab', { name: 'Rate Limits' }));
    await user.click(screen.getByRole('link', { name: 'Leave settings' }));

    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/reporter-portal');
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('data-state', 'active');
    expect(screen.getByText('Please enter a valid URL')).toBeInTheDocument();

    // Leaving still asks, so the edit is not lost silently.
    await user.click(screen.getByRole('link', { name: 'Leave settings' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  it('rechecks the portal requirements after the portal address is saved', async () => {
    const settingsServer = mockSettingsServer();
    let prerequisites = ['https'];
    settingsServer.onPut(() => {
      prerequisites = [];
    });
    server.use(
      http.get('/api/v2/settings/reporter-portal', () =>
        HttpResponse.json({ success: true, prerequisites, claimableReports: 0 })
      )
    );
    const user = userEvent.setup();
    renderSettings('/settings/reporter-portal');
    expect(
      await screen.findByRole('link', { name: 'secure portal URLs' }, { timeout: 5000 })
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Portal Base URL'), 'https://portal.example.com');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'secure portal URLs' })).not.toBeInTheDocument()
    );
  });

  it('opens the White-label tab of Branding from the query', async () => {
    renderSettings('/settings/branding?tab=white-label');

    const tabs = await screen.findAllByRole('tab', {}, { timeout: 5000 });
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Branding', 'White-label']);
    expect(screen.getByRole('tab', { name: 'White-label' })).toHaveAttribute(
      'data-state',
      'active'
    );
  });

  it('points from Users to the reporter accounts', async () => {
    renderSettings('/settings/users');

    expect(
      await screen.findByRole('link', { name: 'Reporter Portal › Reporters' }, { timeout: 5000 })
    ).toHaveAttribute('href', '/settings/reporter-portal?tab=reporters');
  });

  it('opens General for admins at /settings', async () => {
    renderSettings('/settings');

    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/general');
  });

  it('splits /settings/data-privacy into Privacy and Data tabs', async () => {
    renderSettings('/settings/data-privacy');

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Privacy', 'Data']);
    await userEvent.click(screen.getByRole('tab', { name: 'Data' }));

    expect(await screen.findByText('Data Retention')).toBeInTheDocument();
    expect(
      screen.getByText('Delete All Data', { selector: '[class*="font-semibold"]' })
    ).toBeInTheDocument();
  });

  it('shows Account and Security tabs on the profile and opens the tab from the query', async () => {
    renderSettings('/settings/account/profile?tab=security');

    const tabs = await screen.findAllByRole('tab', {}, { timeout: 5000 });
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Account', 'Security']);
    expect(screen.getByRole('tab', { name: 'Security' })).toHaveAttribute('data-state', 'active');
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
  });

  it('maps a former Settings tab hash to its new page', async () => {
    renderSettings('/settings#smtp');

    expect(await screen.findByText('SMTP Server', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/email');
  });

  it.each([
    ['/settings/authentication', ['Sessions', 'Two-Factor Authentication', 'Password Policy']],
    ['/settings/network', ['Network']],
  ])('stacks the sections of %s on one page', async (path, titles) => {
    renderSettings(path);

    for (const title of titles) {
      expect(await screen.findByText(title)).toBeInTheDocument();
    }
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it.each([
    ['Community Edition', { eeAvailable: false, features: {} }],
    [
      'unlicensed Enterprise Edition',
      {
        eeAvailable: true,
        features: { 's3-storage': false, 'api-access': false, webhooks: false },
      },
    ],
  ])('shows upgrade cards for Enterprise pages in %s', async (_edition, features) => {
    server.use(http.get('/api/v2/license/features', () => HttpResponse.json(features)));
    const get = vi.spyOn(api, 'get');

    for (const path of ['/settings/storage', '/settings/account/api-tokens']) {
      const view = renderSettings(path);
      expect(
        await screen.findByText('This feature requires an Enterprise license.')
      ).toBeInTheDocument();
      view.unmount();
    }

    expect(get).not.toHaveBeenCalledWith('/tokens');
    expect(get).not.toHaveBeenCalledWith('/webhooks');
    expect(get).not.toHaveBeenCalledWith('/storage/stats');
  });

  it.each([mockUsers.editor, mockUsers.viewer])(
    'opens the personal profile for $role users at /settings',
    async (user) => {
      signInAs(user);
      renderSettings('/settings');

      expect(await screen.findByRole('tab', { name: 'Account' })).toBeInTheDocument();
      expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
    }
  );

  it.each([
    '/settings/general',
    '/settings/users',
    '/settings/users/user-3',
    '/settings/priorities-channels',
  ])('sends viewers from the admin-only page %s to their profile', async (path) => {
    signInAs(mockUsers.viewer);
    renderSettings(path);

    expect(await screen.findByRole('tab', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it.each([
    ['editor', '/settings/widget/profiles'],
    ['viewer', '/settings/widget/profiles/main/dialog'],
    ['editor', '/settings/widget-defaults/dialog'],
  ] as const)('blocks %s access to %s', async (role, path) => {
    signInAs(mockUsers[role]);
    const get = vi.spyOn(api, 'get');
    renderSettings(path);
    expect(await screen.findByRole('tab', { name: 'Account' })).toBeVisible();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
    expect(get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/widget-profiles/));
  });

  it('keeps API tokens from users without API access', async () => {
    signInAs({ ...mockUsers.viewer, apiAccessEnabled: false });
    renderSettings('/settings/account/api-tokens');

    expect(await screen.findByRole('tab', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
  });

  it('follows the API tokens hash for users an admin allowed API access', async () => {
    signInAs({ ...mockUsers.viewer, apiAccessEnabled: true });
    server.use(http.get('/api/v2/tokens', () => HttpResponse.json({ success: true, tokens: [] })));
    renderSettings('/settings#api-tokens');

    expect(await screen.findByRole('button', { name: 'Create token' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/api-tokens');
  });

  it('sends non-admins following the hash of an admin page to their profile', async () => {
    signInAs({ ...mockUsers.viewer, apiAccessEnabled: true });
    renderSettings('/settings#smtp');

    expect(await screen.findByRole('tab', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/profile');
  });

  it('opens API tokens for users an admin allowed API access', async () => {
    signInAs({ ...mockUsers.viewer, apiAccessEnabled: true });
    server.use(http.get('/api/v2/tokens', () => HttpResponse.json({ success: true, tokens: [] })));
    renderSettings('/settings/account/api-tokens');

    expect(await screen.findByRole('button', { name: 'Create token' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/account/api-tokens');
  });

  it('opens the detail page of a user', async () => {
    renderSettings('/settings/users/user-3');

    expect(await screen.findByRole('heading', { name: 'Viewer User' })).toBeInTheDocument();
    expect(screen.getByText('Sign-in and Security')).toBeInTheDocument();
  });

  it('falls back to the settings start page for unknown paths', async () => {
    renderSettings('/settings/does-not-exist');

    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument();
  });
});
