import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { App } from '../src/App';
import { AuthProvider, useAuth } from '../src/auth/AuthProvider';
import { takeLoginToken } from '../src/auth/login-token';
import { I18nProvider, useI18n } from '../src/i18n/I18nProvider';
import { BrandingProvider } from '../src/branding/BrandingProvider';
import { ThemeProvider } from '@shared-ui/theme/ThemeProvider';
import { portalFetch } from '../src/api/client';
import { server } from './setup';

const tokenA = 'A'.repeat(43);
const tokenB = 'B'.repeat(43);

const reporter = {
  id: 'reporter',
  email: 'jane@example.com',
  displayName: 'Jane',
  locale: 'en',
  emailUpdates: true,
};
const config = {
  appName: 'BugPin',
  hideFooterBranding: false,
  locales: ['en'],
  branding: {
    buttonColors: {
      lightButtonColor: '#0369a1',
      lightTextColor: '#ffffff',
      lightButtonHoverColor: '#075985',
      lightTextHoverColor: '#ffffff',
      darkButtonColor: '#0369a1',
      darkTextColor: '#ffffff',
      darkButtonHoverColor: '#0284c7',
      darkTextHoverColor: '#ffffff',
    },
    logoLightUrl: null,
    logoDarkUrl: null,
    faviconLightVersion: '1',
    faviconDarkVersion: '1',
  },
};

function mount(path = '/', token = '', controls?: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ThemeProvider storageKey="bugpin-portal-theme">
      <QueryClientProvider client={client}>
        <AuthProvider>
          <I18nProvider>
            {controls}
            <BrandingProvider>
              <MemoryRouter initialEntries={[path]}>
                <App initialToken={token ? { kind: 'reporter', token } : null} />
              </MemoryRouter>
            </BrandingProvider>
          </I18nProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
  return client;
}
beforeEach(() => {
  server.use(
    http.get('/api/v2/portal/me', () =>
      HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 })
    ),
    http.get('/api/v2/portal/reports/:id', ({ params }) =>
      HttpResponse.json({
        success: true,
        report: {
          id: params.id,
          title: `Report ${params.id}`,
          status: 'open',
          statusInfo: {
            id: 'open',
            label: 'Open',
            category: 'open',
            color: 'sky',
            icon: 'circle-dot',
          },
          project: { id: 'project', name: 'Shop' },
          description: '',
          files: [],
          messages: [],
          statusEvents: [],
          environment: null,
          canReply: false,
          canSubmitNewReport: false,
          createdAt: '2026-11-01T10:00:00Z',
          updatedAt: '2026-11-01T10:00:00Z',
          assigneeName: null,
        },
      })
    ),
    http.get('/api/v2/portal/config', () => HttpResponse.json({ success: true, config })),
    http.post('/api/v2/portal/auth/preview', () =>
      HttpResponse.json({ success: true, state: 'valid', maskedEmail: 'j***@example.com' })
    )
  );
});

it('requests a login link with credentials and the portal header and shows the neutral response', async () => {
  let called = false;
  server.use(
    http.post('/api/v2/portal/auth/request', async ({ request }) => {
      expect(request.credentials).toBe('include');
      expect(request.headers.get('X-BugPin-Portal')).toBe('1');
      expect(await request.json()).toEqual({ email: 'jane@example.com', locale: 'en' });
      called = true;
      return HttpResponse.json({ success: true });
    })
  );
  mount();
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email address'), 'jane@example.com');
  await user.click(screen.getByRole('button', { name: 'Send me a sign-in link' }));
  expect(await screen.findByRole('status')).toHaveTextContent('If this address can use the portal');
  expect(called).toBe(true);
});

it('removes the fragment before the first request and exchanges only after Continue', async () => {
  window.history.replaceState(null, '', `/reporter-portal/login#${tokenA}`);
  const token = takeLoginToken();
  expect(window.location.hash).toBe('');
  let exchanges = 0;
  server.use(
    http.post('/api/v2/portal/auth/exchange', async ({ request }) => {
      expect(window.location.hash).toBe('');
      expect(await request.json()).toEqual({ token: tokenA });
      exchanges++;
      return HttpResponse.json({
        success: true,
        reporter,
        attachedReportCount: 1,
        targetReportId: 'owned',
      });
    })
  );
  expect(token?.kind).toBe('reporter');
  mount('/login', token?.token);
  await screen.findByRole('heading', { name: 'Confirm sign-in' });
  expect(screen.getByText('You’re signing in as j***@example.com')).toBeVisible();
  expect(exchanges).toBe(0);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'Report owned' });
  expect(screen.getByText('Jane')).toBeInTheDocument();
  expect(exchanges).toBe(1);
});

it.each(['main-content', 'section', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}=`])(
  'leaves non-token fragment %s unchanged',
  (fragment) => {
    window.history.replaceState(null, '', `/reporter-portal/login#${fragment}`);
    expect(takeLoginToken()).toBeNull();
    expect(window.location.hash).toBe(`#${fragment}`);
  }
);

it('preserves the active login token when the skip link changes the fragment', async () => {
  let previews = 0;
  server.use(
    http.post('/api/v2/portal/auth/preview', () => {
      previews++;
      return HttpResponse.json({ success: true, state: 'valid', maskedEmail: 'j***@example.com' });
    }),
    http.post('/api/v2/portal/auth/exchange', async ({ request }) => {
      expect(await request.json()).toEqual({ token: tokenA });
      return HttpResponse.json({ success: true, reporter, attachedReportCount: 0 });
    })
  );
  window.history.replaceState(null, '', '/reporter-portal/login');
  mount('/login', tokenA);
  await screen.findByRole('button', { name: 'Continue' });
  await userEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
  await waitFor(() => expect(window.location.hash).toBe('#main-content'));
  expect(previews).toBe(1);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'My reports' });
});

it('warns before switching accounts and clears the previous account cache after exchange', async () => {
  server.use(
    http.get('/api/v2/portal/me', () =>
      HttpResponse.json({
        success: true,
        reporter: { ...reporter, id: 'alice', displayName: 'Alice', email: 'alice@example.com' },
      })
    ),
    http.post('/api/v2/portal/auth/exchange', () =>
      HttpResponse.json({ success: true, reporter, attachedReportCount: 0 })
    )
  );
  const client = mount('/login', tokenA);
  client.setQueryData(['portal', 'private-old-report'], { title: 'Old private title' });
  await screen.findByText('You are signed in as a***@example.com. Continue to switch accounts.');
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('Jane');
  expect(client.getQueryData(['portal', 'private-old-report'])).toBeUndefined();
});

it('resends an expired token to the stored address without accepting another email', async () => {
  let resends = 0;
  server.use(
    http.post('/api/v2/portal/auth/preview', () =>
      HttpResponse.json({
        success: true,
        state: 'expired',
        maskedEmail: 'j***@example.com',
      })
    ),
    http.post('/api/v2/portal/auth/resend', async ({ request }) => {
      expect(await request.json()).toEqual({ token: tokenA, locale: 'en' });
      resends++;
      return HttpResponse.json({ success: true });
    })
  );
  mount('/login', tokenA);
  await userEvent.click(await screen.findByRole('button', { name: 'Send a new link' }));
  expect(await screen.findByRole('status')).toHaveTextContent('It expires in 15 minutes');
  expect(resends).toBe(1);
});

it('shows an invalid preview without an exchange button', async () => {
  server.use(
    http.post('/api/v2/portal/auth/preview', () =>
      HttpResponse.json({ success: true, state: 'invalid' })
    )
  );
  mount('/login', tokenA);
  expect(await screen.findByRole('alert')).toHaveTextContent('This link is not valid');
  expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
});

it('handles a token becoming invalid between preview and exchange', async () => {
  server.use(
    http.post('/api/v2/portal/auth/exchange', () =>
      HttpResponse.json({ success: false, error: 'INVALID_TOKEN' }, { status: 400 })
    )
  );
  mount('/login', tokenA);
  await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This link is not valid');
});

it('captures a fresh fragment link opened in the same tab after an expired link', async () => {
  const seen: string[] = [];
  server.use(
    http.post('/api/v2/portal/auth/preview', async ({ request }) => {
      const { token } = (await request.json()) as { token: string };
      seen.push(token);
      return HttpResponse.json(
        token === tokenB
          ? { success: true, state: 'valid', maskedEmail: 'j***@example.com' }
          : { success: true, state: 'expired', maskedEmail: 'j***@example.com' }
      );
    })
  );
  mount('/login', tokenA);
  await screen.findByRole('button', { name: 'Send a new link' });
  act(() => {
    window.history.replaceState(null, '', `/reporter-portal/login#${tokenB}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await screen.findByRole('button', { name: 'Continue' });
  expect(seen).toEqual([tokenA, tokenB]);
  expect(window.location.hash).toBe('');
});

it('does not let a late resend response replace the fresh link Continue screen', async () => {
  let finishResend!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishResend = resolve;
  });
  server.use(
    http.post('/api/v2/portal/auth/resend', async () => {
      await pending;
      return HttpResponse.json({ success: true });
    }),
    http.post('/api/v2/portal/auth/preview', async ({ request }) => {
      const { token } = (await request.json()) as { token: string };
      return HttpResponse.json(
        token === tokenB
          ? { success: true, state: 'valid', maskedEmail: 'j***@example.com' }
          : { success: true, state: 'expired', maskedEmail: 'j***@example.com' }
      );
    })
  );
  mount('/login', tokenA);
  await userEvent.click(await screen.findByRole('button', { name: 'Send a new link' }));
  act(() => {
    window.history.replaceState(null, '', `/reporter-portal/login#${tokenB}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  try {
    await screen.findByRole('button', { name: 'Continue' });
    await act(async () => {
      finishResend();
      await pending;
    });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  } finally {
    finishResend();
  }
});

it('reconciles a superseded exchange without navigating away from or consuming the fresh link', async () => {
  let finishExchange!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishExchange = resolve;
  });
  const bob = { ...reporter, id: 'bob', email: 'bob@example.com', displayName: 'Bob' };
  let current: typeof reporter | null = null;
  let meRequests = 0;
  const exchanged: string[] = [];
  const previewed: string[] = [];
  server.use(
    http.get('/api/v2/portal/me', () => {
      meRequests++;
      return current
        ? HttpResponse.json({ success: true, reporter: current })
        : HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
    }),
    http.post('/api/v2/portal/auth/preview', async ({ request }) => {
      const { token } = (await request.json()) as { token: string };
      previewed.push(token);
      return HttpResponse.json({
        success: true,
        state: 'valid',
        maskedEmail: token === tokenB ? 'b***@example.com' : 'j***@example.com',
      });
    }),
    http.post('/api/v2/portal/auth/exchange', async ({ request }) => {
      const { token } = (await request.json()) as { token: string };
      exchanged.push(token);
      current = token === tokenA ? reporter : bob;
      if (token === tokenA) await pending;
      return HttpResponse.json({
        success: true,
        reporter: token === tokenA ? reporter : bob,
        attachedReportCount: 0,
        targetReportId: token === tokenA ? 'old-report' : 'new-report',
      });
    })
  );
  const client = mount('/login', tokenA);
  await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(exchanged).toEqual([tokenA]));
  act(() => {
    window.history.replaceState(null, '', `/reporter-portal/login#${tokenB}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  try {
    await screen.findByText('You’re signing in as b***@example.com');
    client.setQueryData(['portal', 'private-old-account'], { title: 'Private old report' });
    await act(async () => {
      finishExchange();
      await pending;
    });
    await screen.findByText('Jane');
    expect(meRequests).toBe(2);
    expect(client.getQueryData(['portal', 'private-old-account'])).toBeUndefined();
    expect(previewed).toEqual([tokenA, tokenB]);
    expect(exchanged).toEqual([tokenA]);
    expect(screen.getByText('You’re signing in as b***@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'My reports' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Report new-report' });
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(exchanged).toEqual([tokenA, tokenB]);
  } finally {
    finishExchange();
  }
});

it('clears private queries and presents the expired-session state on a protected 401', async () => {
  server.use(
    http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })),
    http.get('/api/v2/portal/reports', () =>
      HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 })
    )
  );
  const client = mount('/reports');
  await screen.findByText('Jane');
  client.setQueryData(['portal', 'reports'], { private: true });
  await act(async () => {
    await portalFetch('/reports').catch(() => undefined);
  });
  expect(
    await screen.findByText('Your session expired. Request a new sign-in link.')
  ).toBeInTheDocument();
  expect(client.getQueryData(['portal', 'reports'])).toBeUndefined();
  expect(screen.queryByText('Jane')).not.toBeInTheDocument();
});

it('signs out on the server before removing the local account and cached data', async () => {
  let loggedOut = false;
  server.use(
    http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })),
    http.post('/api/v2/portal/auth/logout', () => {
      loggedOut = true;
      return HttpResponse.json({ success: true });
    })
  );
  const client = mount('/reports');
  await screen.findByText('Jane');
  client.setQueryData(['portal', 'private'], 'secret');
  await userEvent.click(screen.getByRole('button', { name: 'Jane' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  await screen.findByLabelText('Email address');
  expect(loggedOut).toBe(true);
  expect(client.getQueryData(['portal', 'private'])).toBeUndefined();
  expect(screen.getByRole('main')).toHaveFocus();
});

it('keeps a failed logout retryable instead of pretending the session ended', async () => {
  server.use(
    http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })),
    http.post('/api/v2/portal/auth/logout', () =>
      HttpResponse.json({ success: false, error: 'FAILED' }, { status: 500 })
    )
  );
  mount('/reports');
  await userEvent.click(await screen.findByRole('button', { name: 'Jane' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Please try again');
  expect(screen.getByText('Jane')).toBeInTheDocument();
});

it('treats logout from an expired session as successful and clears private data without an error alert', async () => {
  server.use(
    http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })),
    http.post('/api/v2/portal/auth/logout', () =>
      HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 })
    )
  );
  const client = mount('/reports');
  await screen.findByText('Jane');
  client.setQueryData(['portal', 'private'], 'Old account data');
  await userEvent.click(screen.getByRole('button', { name: 'Jane' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  await screen.findByLabelText('Email address');
  expect(client.getQueryData(['portal', 'private'])).toBeUndefined();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByText('Jane')).not.toBeInTheDocument();
});

it('uses the account locale and respects white-label footer suppression', async () => {
  server.use(
    http.get('/api/v2/portal/me', () =>
      HttpResponse.json({ success: true, reporter: { ...reporter, locale: 'de' } })
    ),
    http.get('/api/v2/portal/reports/:id', ({ params }) =>
      HttpResponse.json({
        success: true,
        report: {
          id: params.id,
          title: `Report ${params.id}`,
          status: 'open',
          statusInfo: {
            id: 'open',
            label: 'Open',
            category: 'open',
            color: 'sky',
            icon: 'circle-dot',
          },
          project: { id: 'project', name: 'Shop' },
          description: '',
          files: [],
          messages: [],
          statusEvents: [],
          environment: null,
          canReply: false,
          canSubmitNewReport: false,
          createdAt: '2026-11-01T10:00:00Z',
          updatedAt: '2026-11-01T10:00:00Z',
          assigneeName: null,
        },
      })
    ),
    http.get('/api/v2/portal/config', () =>
      HttpResponse.json({ success: true, config: { ...config, hideFooterBranding: true } })
    )
  );
  mount('/reports');
  await screen.findByRole('heading', { name: 'Meine Meldungen' });
  await waitFor(() => expect(document.documentElement.lang).toBe('de'));
  expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
});

it('applies the Admin Console button colors in light and dark themes', async () => {
  server.use(
    http.get('/api/v2/portal/reports/:id', ({ params }) =>
      HttpResponse.json({
        success: true,
        report: {
          id: params.id,
          title: `Report ${params.id}`,
          status: 'open',
          statusInfo: {
            id: 'open',
            label: 'Open',
            category: 'open',
            color: 'sky',
            icon: 'circle-dot',
          },
          project: { id: 'project', name: 'Shop' },
          description: '',
          files: [],
          messages: [],
          statusEvents: [],
          environment: null,
          canReply: false,
          canSubmitNewReport: false,
          createdAt: '2026-11-01T10:00:00Z',
          updatedAt: '2026-11-01T10:00:00Z',
          assigneeName: null,
        },
      })
    ),
    http.get('/api/v2/portal/config', () =>
      HttpResponse.json({
        success: true,
        config: {
          ...config,
          branding: {
            ...config.branding,
            buttonColors: {
              ...config.branding.buttonColors,
              lightButtonColor: '#ffff00',
              lightTextColor: '#000000',
              darkButtonColor: '#7c3aed',
              darkTextHoverColor: '#fef08a',
            },
          },
        },
      })
    )
  );
  mount();
  const colors = () => document.getElementById('bugpin-portal-colors')?.textContent ?? '';
  await waitFor(() =>
    expect(colors()).toContain(
      ':root:not(.dark) { --primary: #ffff00; --primary-foreground: #000000;'
    )
  );
  expect(colors()).toContain(':root.dark { --primary: #7c3aed;');
  expect(colors()).toContain('--primary-hover-foreground: #fef08a;');
});

it('keeps the email field focused when public branding arrives late', async () => {
  let finishConfig!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishConfig = resolve;
  });
  server.use(
    http.get('/api/v2/portal/config', async () => {
      await pending;
      return HttpResponse.json({ success: true, config: { ...config, appName: 'Late brand' } });
    })
  );
  mount();
  const email = await screen.findByLabelText('Email address');
  await userEvent.click(email);
  try {
    await act(async () => {
      finishConfig();
      await pending;
    });
    await screen.findByRole('link', { name: 'Late brand' });
    expect(email).toHaveFocus();
  } finally {
    finishConfig();
  }
});

it('keeps field focus when the page language changes without navigation', async () => {
  let changeLanguage!: () => void;
  function Controls() {
    const { setLocale } = useI18n();
    changeLanguage = () => setLocale('de');
    return null;
  }
  mount('/', '', <Controls />);
  const email = await screen.findByLabelText('Email address');
  await userEvent.click(email);
  act(() => changeLanguage());
  expect(document.documentElement.lang).toBe('de');
  expect(email).toHaveFocus();
});

it('expires a rejected profile write, clears private data, and refocuses the same-path sign-in screen', async () => {
  let auth!: ReturnType<typeof useAuth>;
  function Controls() {
    auth = useAuth();
    return null;
  }
  server.use(
    http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })),
    http.patch('/api/v2/portal/me', () =>
      HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 })
    )
  );
  const client = mount('/reports/report', '', <Controls />);
  await screen.findByRole('heading', { name: 'Report report' });
  client.setQueryData(['portal', 'private'], 'Old account data');
  const publicConfig = client.getQueryData(['portal', 'config']);
  await userEvent.click(screen.getByRole('button', { name: 'Jane' }));
  await act(async () => {
    await auth.updateProfile({ displayName: 'New name' }).catch(() => undefined);
  });
  await screen.findByLabelText('Email address');
  expect(screen.getByText('Your session expired. Request a new sign-in link.')).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveFocus();
  expect(client.getQueryData(['portal', 'private'])).toBeUndefined();
  expect(client.getQueryData(['portal', 'config'])).toBe(publicConfig);
  expect(screen.queryByText('Jane')).not.toBeInTheDocument();
});

it.each([undefined, 'get', 'GET'] as const)(
  'does not expire an anonymous GET /me (%s)',
  async (method) => {
    mount('/reports');
    const email = await screen.findByLabelText('Email address');
    await userEvent.click(email);
    await act(async () => {
      await portalFetch('/me', { method }).catch(() => undefined);
    });
    expect(
      screen.queryByText('Your session expired. Request a new sign-in link.')
    ).not.toBeInTheDocument();
    expect(email).toHaveFocus();
  }
);

it('focuses main when navigating to another report screen', async () => {
  server.use(http.get('/api/v2/portal/me', () => HttpResponse.json({ success: true, reporter })));
  mount('/reports/report');
  await screen.findByRole('heading', { name: 'Report report' });
  await userEvent.click(screen.getAllByRole('link', { name: 'My reports' })[0]);
  await screen.findByRole('heading', { name: 'My reports' });
  expect(screen.getByRole('main')).toHaveFocus();
});

it.each(['signIn', 'signOut', 'expire', 'reconcile'] as const)(
  'retains public branding while removing private data during %s',
  async (transition) => {
    let auth!: ReturnType<typeof useAuth>;
    function Controls() {
      auth = useAuth();
      return null;
    }
    let configRequests = 0;
    server.use(
      http.get('/api/v2/portal/config', () => {
        configRequests++;
        return HttpResponse.json({
          success: true,
          config: { ...config, appName: 'Private brand', hideFooterBranding: true },
        });
      }),
      http.get('/api/v2/portal/me', () =>
        transition === 'signIn'
          ? HttpResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 })
          : HttpResponse.json({ success: true, reporter })
      ),
      http.post('/api/v2/portal/auth/logout', () => HttpResponse.json({ success: true }))
    );
    const client = mount('/', '', <Controls />);
    await screen.findByRole('link', { name: 'Private brand' });
    await waitFor(() => expect(auth.loading).toBe(false));
    const publicConfig = client.getQueryData(['portal', 'config']);
    client.setQueryData(['portal', 'private-old'], 'Old private data');
    client.setQueryData(['unrelated'], 'Keep');
    const flashes: boolean[] = [];
    const observer = new MutationObserver(() => {
      if (document.querySelector('footer')) flashes.push(true);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      await act(async () => {
        if (transition === 'signIn') await auth.signIn(reporter);
        else if (transition === 'signOut') await auth.signOut();
        else if (transition === 'reconcile') await auth.reconcileSession();
        else window.dispatchEvent(new Event('bugpin:portal-session-expired'));
      });
      expect(client.getQueryData(['portal', 'private-old'])).toBeUndefined();
      expect(client.getQueryData(['portal', 'config'])).toBe(publicConfig);
      expect(client.getQueryData(['unrelated'])).toBe('Keep');
      expect(configRequests).toBe(1);
      expect(document.querySelector('footer')).toBeNull();
      expect(flashes).toEqual([]);
    } finally {
      observer.disconnect();
    }
  }
);
