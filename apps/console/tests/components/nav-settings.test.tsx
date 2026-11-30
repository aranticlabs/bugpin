import type { ReactNode } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router-dom';
import { renderWithProviders, screen, userEvent } from '../utils';
import { NavSettings } from '../../src/components/sidebar/NavSettings';
import { SidebarProvider, SidebarTrigger } from '../../src/components/ui/sidebar';
import { useAuth } from '../../src/contexts/AuthContext';
import { server } from '../mocks/server';
import { mockUsers } from '../mocks/handlers';
import type { User } from '@shared/types';

const ADMIN_GROUPS = ['Workspace', 'Widget Defaults', 'Team', 'Security & Privacy', 'System'];

function signInAs(user: Partial<User> & Pick<User, 'id' | 'email' | 'name' | 'role'>) {
  server.use(
    http.get('/api/v2/auth/me', () =>
      HttpResponse.json({ success: true, authenticated: true, user })
    )
  );
}

function SignedIn({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  return isLoading || !user ? null : <>{children}</>;
}

function CurrentPath() {
  return <output aria-label="Current path">{useLocation().pathname}</output>;
}

function renderNav() {
  return renderWithProviders(
    <SignedIn>
      <SidebarProvider defaultOpen={true}>
        <SidebarTrigger />
        <NavSettings />
        <CurrentPath />
      </SidebarProvider>
    </SignedIn>,
    { initialEntries: ['/settings/account/profile'] }
  );
}

// The sidebar keeps its open state in a cookie, which would carry over to the next test.
afterEach(() => {
  document.cookie = 'sidebar:state=; path=/; max-age=0';
});

describe('NavSettings', () => {
  it('shows every group and API Tokens to admins', async () => {
    renderNav();

    expect(await screen.findByRole('link', { name: 'General' })).toBeInTheDocument();
    for (const group of ['Account', ...ADMIN_GROUPS]) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: /API Tokens/ })).toHaveAttribute(
      'href',
      '/settings/account/api-tokens'
    );
  });

  it('narrows the list while searching and restores it on Escape', async () => {
    const user = userEvent.setup();
    renderNav();
    const search = await screen.findByRole('searchbox', { name: 'Search settings' });

    await user.type(search, 'smtp');
    expect(screen.getByRole('link', { name: 'Email' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'General' })).not.toBeInTheDocument();
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Console' })).toBeInTheDocument();

    await user.type(search, 'zzz');
    expect(screen.getByText('No settings found').closest('[role="status"]')).not.toBeNull();

    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(screen.getByRole('link', { name: 'General' })).toBeInTheDocument();
  });

  it('opens the first match with Enter and clears the search', async () => {
    const user = userEvent.setup();
    renderNav();
    const search = await screen.findByRole('searchbox', { name: 'Search settings' });

    await user.type(search, 'smtp{Enter}');

    expect(screen.getByLabelText('Current path')).toHaveTextContent('/settings/email');
    expect(search).toHaveValue('');
  });

  it('shows every page while the sidebar is collapsed and the search field hidden', async () => {
    const user = userEvent.setup();
    renderNav();
    await user.type(await screen.findByRole('searchbox', { name: 'Search settings' }), 'zzz');
    expect(screen.queryByRole('link', { name: 'General' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));

    expect(screen.getByRole('link', { name: 'General' })).toBeInTheDocument();
    expect(screen.queryByText('No settings found')).not.toBeInTheDocument();
  });

  it('finds no admin pages for viewers', async () => {
    signInAs(mockUsers.viewer);
    const user = userEvent.setup();
    renderNav();

    await user.type(await screen.findByRole('searchbox', { name: 'Search settings' }), 'smtp');

    expect(screen.getByText('No settings found')).toBeInTheDocument();
  });

  it('hides the admin-only groups from viewers', async () => {
    signInAs(mockUsers.viewer);
    renderNav();

    expect(await screen.findByRole('link', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByText('Account')).toBeInTheDocument();
    for (const group of ADMIN_GROUPS) {
      expect(screen.queryByText(group)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });

  it.each([
    [true, 'shows'],
    [false, 'hides'],
  ])('with apiAccessEnabled %s it %s API Tokens for viewers', async (apiAccessEnabled) => {
    signInAs({ ...mockUsers.viewer, apiAccessEnabled });
    renderNav();

    expect(await screen.findByRole('link', { name: 'Profile' })).toBeInTheDocument();
    const apiTokens = screen.queryByRole('link', { name: /API Tokens/ });
    if (apiAccessEnabled) {
      expect(apiTokens).toHaveAttribute('href', '/settings/account/api-tokens');
    } else {
      expect(apiTokens).not.toBeInTheDocument();
    }
  });
});
