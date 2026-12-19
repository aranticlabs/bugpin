import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { TestWidgetPage } from '../../src/pages/TestWidgetPage';
import { server } from '../mocks/server';

const endpoint = '/api/v2/widget/config/:key';

describe('TestWidgetPage', () => {
  beforeEach(() => {
    localStorage.clear();
    server.use(http.get(endpoint, () => HttpResponse.json({ success: true, config: {} })));
    window.history.replaceState(null, '', '/console/test-widget');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it.each([
    {
      mode: 'an editable reporter',
      loggedOut: false,
      expectedName: 'Custom Test User',
      expectedEmail: 'custom-test@example.com',
    },
    {
      mode: 'no reporter while logged out',
      loggedOut: true,
      expectedName: null,
      expectedEmail: null,
    },
  ])('loads the widget with $mode', async ({ loggedOut, expectedName, expectedEmail }) => {
    localStorage.setItem('bugpin_test_api_key', 'proj_test');
    localStorage.setItem('bugpin_test_reporter_name', 'Custom Test User');
    localStorage.setItem('bugpin_test_reporter_email', 'custom-test@example.com');
    if (loggedOut) {
      localStorage.setItem('bugpin_test_reporter_logged_out', 'true');
    }

    render(
      <ThemeProvider>
        <TestWidgetPage />
      </ThemeProvider>
    );

    await waitFor(() => {
      const script = document.querySelector('script[data-api-key="proj_test"]');
      expect(script).toBeInTheDocument();
      expect(script?.getAttribute('data-reporter-name')).toBe(expectedName);
      expect(script?.getAttribute('data-reporter-email')).toBe(expectedEmail);
    });
  });

  it.each(['stored', 'url'])(
    'rejects a stale %s key without loading the widget',
    async (source) => {
      const saved = source === 'stored' ? 'proj_stale' : 'proj_working';
      localStorage.setItem('bugpin_test_api_key', saved);
      if (source === 'url') {
        window.history.replaceState(null, '', '/console/test-widget?apiKey=proj_stale');
      }
      server.use(
        http.get('/api/v2/widget/config/proj_stale', () =>
          HttpResponse.json({ error: 'INVALID_API_KEY' }, { status: 404 })
        )
      );

      render(
        <ThemeProvider>
          <TestWidgetPage />
        </ThemeProvider>
      );

      expect(await screen.findByRole('alert')).toHaveTextContent('This API key is invalid');
      expect(screen.getByRole('textbox', { name: 'Project API key' })).toHaveValue('proj_stale');
      expect(localStorage.getItem('bugpin_test_api_key')).toBe(saved);
      expect(document.querySelector('script[data-api-key]')).toBeNull();
    }
  );

  it.each([
    { status: 403, error: 'PROJECT_INACTIVE', message: 'This project is paused' },
    { status: 403, error: 'PROJECT_LIMIT', message: 'Access to this project was denied' },
    { status: 500, error: 'SETTINGS_ERROR', message: 'Could not load the widget settings' },
  ])('keeps the key editable on a $status response', async ({ status, error, message }) => {
    localStorage.setItem('bugpin_test_api_key', 'proj_test');
    server.use(http.get(endpoint, () => HttpResponse.json({ error }, { status })));

    render(
      <ThemeProvider>
        <TestWidgetPage />
      </ThemeProvider>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(
      screen.getByRole('button', { name: status === 500 ? 'Retry' : 'Continue' })
    ).toBeEnabled();
    expect(document.querySelector('script[data-api-key]')).toBeNull();
  });

  it('keeps the active widget and stored key when a replacement is invalid', async () => {
    localStorage.setItem('bugpin_test_api_key', 'proj_working');
    server.use(
      http.get('/api/v2/widget/config/proj_bad', () =>
        HttpResponse.json({ error: 'INVALID_API_KEY' }, { status: 404 })
      )
    );
    render(
      <ThemeProvider>
        <TestWidgetPage />
      </ThemeProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const input = screen.getByRole('textbox', { name: 'Project API key' });
    fireEvent.change(input, { target: { value: 'proj_bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This API key is invalid');
    expect(localStorage.getItem('bugpin_test_api_key')).toBe('proj_working');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.querySelector('script[data-api-key="proj_working"]')).toBeInTheDocument();
  });

  it('aborts a pending replacement when the dialog is canceled', async () => {
    localStorage.setItem('bugpin_test_api_key', 'proj_working');
    const onAbort = vi.fn();
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ success: true, config: {} }))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              onAbort();
              reject(new DOMException('Canceled', 'AbortError'));
            });
          })
      );
    vi.stubGlobal('fetch', request);
    render(
      <ThemeProvider>
        <TestWidgetPage />
      </ThemeProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'proj_new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onAbort).toHaveBeenCalledOnce();
    expect(localStorage.getItem('bugpin_test_api_key')).toBe('proj_working');
    expect(document.querySelector('script[data-api-key="proj_working"]')).toBeInTheDocument();
  });

  it.each(['none', 'stored', 'url', 'offline', 'invalid'])(
    'reloads with the saved token when the previous token source is %s',
    async (source) => {
      const location = window.location;
      const reload = vi.fn();
      window.history.replaceState(
        null,
        '',
        `/console/test-widget?keep=1${source === 'url' ? '&apiKey=proj_old' : ''}#demo`
      );
      if (source === 'offline') {
        localStorage.setItem('bugpin_test_api_key', 'proj_new');
        server.use(http.get(endpoint, () => HttpResponse.error(), { once: true }));
      }
      if (source === 'invalid') {
        localStorage.setItem('bugpin_test_api_key', 'proj_stale');
        server.use(
          http.get('/api/v2/widget/config/proj_stale', () =>
            HttpResponse.json({ error: 'INVALID_API_KEY' }, { status: 404 })
          )
        );
      }
      if (source === 'stored') {
        localStorage.setItem('bugpin_test_api_key', 'proj_old');
      }
      const mockLocation = { ...location, reload };
      vi.stubGlobal(
        'window',
        new Proxy(window, {
          get: (target, property) =>
            property === 'location' ? mockLocation : Reflect.get(target, property),
        })
      );

      render(
        <ThemeProvider>
          <TestWidgetPage />
        </ThemeProvider>
      );

      if (source === 'stored' || source === 'url') {
        fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
      }
      if (source === 'offline') {
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      } else {
        fireEvent.change(await screen.findByRole('textbox', { name: 'Project API key' }), {
          target: { value: '  proj_new  ' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      }

      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(localStorage.getItem('bugpin_test_api_key')).toBe('proj_new');
      expect(location.search).toBe('?keep=1');
      expect(location.hash).toBe('#demo');
    }
  );
});
