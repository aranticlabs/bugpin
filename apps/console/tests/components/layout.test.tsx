import { beforeEach, describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/server';
import { mockUsers } from '../mocks/handlers';
import { Routes, Route } from 'react-router-dom';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../utils';
import { Layout } from '../../src/components/Layout';
import { BrandingProvider } from '../../src/contexts/BrandingContext';
import { useUsers } from '../../src/components/users/useUsers';

function UserDetailStub() {
  const { data } = useUsers();
  return <div>{data ? 'Detail Content' : 'Loading'}</div>;
}

describe('Layout', () => {
  beforeEach(() => {
    server.use(
      http.get('/api/v2/license/status', () =>
        HttpResponse.json({ eeAvailable: true, licensed: false })
      )
    );
  });

  it('updates the enterprise badge when the license changes and links admins to License', async () => {
    let licensed = false;
    server.use(
      http.get('/api/v2/license/status', () => HttpResponse.json({ eeAvailable: true, licensed }))
    );
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders(
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<div>Home Content</div>} />
          <Route path="settings/license" element={<div>License Content</div>} />
        </Route>
      </Routes>
    );
    await waitFor(() =>
      expect(queryClient.getQueryData(['license-status'])).toEqual({
        eeAvailable: true,
        licensed: false,
      })
    );
    expect(screen.queryByLabelText('Enterprise license active')).not.toBeInTheDocument();

    licensed = true;
    await queryClient.invalidateQueries({ queryKey: ['license-status'] });
    const badge = await screen.findByRole('link', {
      name: 'Enterprise license active',
    });
    expect(badge).toHaveAttribute('href', '/settings/license');
    await user.hover(badge);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Enterprise license active');
    await user.click(badge);
    expect(await screen.findByText('License Content')).toBeInTheDocument();

    licensed = false;
    await queryClient.invalidateQueries({ queryKey: ['license-status'] });
    await waitFor(() =>
      expect(screen.queryByLabelText('Enterprise license active')).not.toBeInTheDocument()
    );
  });

  it('shows the active badge to viewers without linking to the admin License page', async () => {
    server.use(
      http.get('/api/v2/auth/me', () =>
        HttpResponse.json({
          success: true,
          authenticated: true,
          user: mockUsers.viewer,
        })
      ),
      http.get('/api/v2/license/status', () =>
        HttpResponse.json({ eeAvailable: true, licensed: true })
      )
    );
    renderWithProviders(<Layout />);
    expect(await screen.findByLabelText('Enterprise license active')).toHaveAttribute(
      'tabindex',
      '0'
    );
    expect(
      screen.queryByRole('link', { name: 'Enterprise license active' })
    ).not.toBeInTheDocument();
  });

  it('hides the badge if refreshing the license status fails', async () => {
    server.use(
      http.get('/api/v2/license/status', () =>
        HttpResponse.json({ eeAvailable: true, licensed: true })
      )
    );
    const { queryClient } = renderWithProviders(<Layout />);
    expect(
      await screen.findByRole('link', { name: 'Enterprise license active' })
    ).toBeInTheDocument();
    server.use(http.get('/api/v2/license/status', () => new HttpResponse(null, { status: 503 })));
    await queryClient.invalidateQueries({ queryKey: ['license-status'] });
    await waitFor(() =>
      expect(screen.queryByLabelText('Enterprise license active')).not.toBeInTheDocument()
    );
  });

  it('shows the page title and renders footer dialog', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<div>Home Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Home Content')).toBeInTheDocument();

    await user.click(screen.getByText('About'));
    expect(await screen.findByText('About BugPin')).toBeInTheDocument();
  });

  it.each([
    ['/settings/authentication', 'Security & Privacy', 'Authentication'],
    ['/settings/data-privacy', 'Security & Privacy', 'Privacy & Data'],
    ['/settings/account/profile', 'Account', 'Profile'],
    ['/settings/widget-defaults/dialog', 'Widget Defaults', 'Dialog'],
  ])('renders the settings breadcrumb on %s', async (path, group, page) => {
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="*" element={<div>Settings Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: [path] }
    );

    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumb).toHaveTextContent(`Settings${group}${page}`);
    expect(within(breadcrumb).getByRole('heading', { name: page })).toBeInTheDocument();
    expect(screen.getByText('Settings Content')).toBeInTheDocument();
  });
  it('links back to the list from a settings detail page', async () => {
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="*" element={<div>Detail Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: ['/settings/users/user-3'] }
    );

    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumb).toHaveTextContent('SettingsTeamUsersDetails');
    expect(within(breadcrumb).getByRole('link', { name: 'Users' })).toHaveAttribute(
      'href',
      '/settings/users'
    );
  });

  it('names the user on a user detail page from the list the page loads', async () => {
    let userListRequests = 0;
    server.use(
      http.get('/api/v2/users', () => {
        userListRequests += 1;
        return HttpResponse.json({ success: true, users: [mockUsers.viewer] });
      })
    );
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="settings/users/:id" element={<UserDetailStub />} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: ['/settings/users/user-3'] }
    );

    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(
      await within(breadcrumb).findByRole('heading', { name: 'Viewer User' })
    ).toBeInTheDocument();
    expect(userListRequests).toBe(1);
  });

  it('names the open project in the breadcrumb', async () => {
    server.use(
      http.get('/api/v2/projects/summaries', () =>
        HttpResponse.json({ success: true, projects: [{ id: 'p-shop', name: 'Nordvale Shop' }] })
      )
    );
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="*" element={<div>Project Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: ['/projects/p-shop'] }
    );

    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/projects'
    );
    expect(
      await within(breadcrumb).findByRole('heading', { name: 'Nordvale Shop' })
    ).toBeInTheDocument();
  });

  it('names the open report in the breadcrumb', async () => {
    server.use(
      http.get('/api/v2/reports/r-1', () =>
        HttpResponse.json({
          success: true,
          report: { id: 'r-1', title: 'Checkout button does nothing', projectId: 'p-shop' },
        })
      )
    );
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="*" element={<div>Report Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: ['/reports/r-1'] }
    );

    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByRole('link', { name: 'Reports' })).toHaveAttribute(
      'href',
      '/reports'
    );
    expect(
      await within(breadcrumb).findByRole('heading', { name: 'Checkout button does nothing' })
    ).toBeInTheDocument();
  });

  it('shows only the section title on list pages', async () => {
    renderWithProviders(
      <BrandingProvider>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="*" element={<div>List Content</div>} />
          </Route>
        </Routes>
      </BrandingProvider>,
      { initialEntries: ['/reports'] }
    );

    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
  });
});
