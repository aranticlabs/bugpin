import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, userEvent } from '../utils';
import { AuthProvider, useAuth } from '../../src/contexts/AuthContext';
import { api } from '../../src/api/client';
import type { User } from '@shared/types';

const setupRequiredListeners = vi.hoisted(() => new Set<() => void>());

vi.mock('../../src/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
  onSetupRequired: (listener: () => void) => {
    setupRequiredListeners.add(listener);
    return () => {
      setupRequiredListeners.delete(listener);
    };
  },
}));

const apiMock = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

const baseUser: User = {
  id: 'usr_1',
  email: 'user@example.com',
  name: 'User',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function AuthConsumer() {
  const { user, isLoading, canLoadData, login, logout, refreshUser } = useAuth();
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <div data-testid="status">{isLoading ? 'loading' : (user?.email ?? 'guest')}</div>
      <div data-testid="can-load-data">{String(canLoadData)}</div>
      {error && <div data-testid="error">{error}</div>}
      <button
        type="button"
        onClick={async () => {
          try {
            await login('user@example.com', 'password');
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Login failed');
          }
        }}
      >
        Login
      </button>
      <button
        type="button"
        onClick={async () => {
          await logout();
        }}
      >
        Logout
      </button>
      <button
        type="button"
        onClick={async () => {
          await refreshUser();
        }}
      >
        Refresh
      </button>
    </div>
  );
}

function renderAuth(queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.post.mockReset();
});

describe('AuthProvider', () => {
  it('loads the current user on mount when authenticated', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { success: true, authenticated: true, user: baseUser },
    });

    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe(baseUser.email);
    });
  });

  it('sets guest when unauthenticated', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { success: true, authenticated: false },
    });

    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });
  });

  it('shows an error when login fails', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { success: true, authenticated: false },
    });
    apiMock.post.mockResolvedValueOnce({
      data: { success: false, message: 'Bad credentials' },
    });

    const user = userEvent.setup();
    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });

    await user.click(screen.getByRole('button', { name: 'Login' }));

    expect(await screen.findByTestId('error')).toHaveTextContent('Bad credentials');
  });

  it('clears the user on logout even when the API fails', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { success: true, authenticated: true, user: baseUser },
    });
    apiMock.post.mockRejectedValueOnce(new Error('Network error'));

    const user = userEvent.setup();
    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe(baseUser.email);
    });

    await user.click(screen.getByRole('button', { name: 'Logout' }));

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });
  });

  it('refreshes the user and handles API errors', async () => {
    apiMock.get
      .mockResolvedValueOnce({
        data: { success: true, authenticated: false },
      })
      .mockResolvedValueOnce({
        data: { success: true, authenticated: true, user: baseUser },
      })
      .mockRejectedValueOnce(new Error('Network error'));

    const user = userEvent.setup();
    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe(baseUser.email);
    });

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('guest');
    });
  });

  it('pauses data queries until a required password change is done', async () => {
    const queryClient = new QueryClient();
    apiMock.get
      .mockResolvedValueOnce({
        data: {
          success: true,
          authenticated: true,
          user: { ...baseUser, mustChangePassword: true },
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          authenticated: true,
          user: { ...baseUser, mustChangePassword: false },
        },
      });

    const user = userEvent.setup();
    renderAuth(queryClient);

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe(baseUser.email);
    });
    expect(screen.getByTestId('can-load-data').textContent).toBe('false');
    expect(queryClient.getDefaultOptions().queries?.enabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(screen.getByTestId('can-load-data').textContent).toBe('true');
    });
    expect(queryClient.getDefaultOptions().queries?.enabled).toBe(true);
  });

  it('reloads the user once when the server starts requiring a setup step mid-session', async () => {
    let resolveRefresh: (value: unknown) => void = () => undefined;
    apiMock.get
      .mockResolvedValueOnce({
        data: { success: true, authenticated: true, user: baseUser },
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        })
      );

    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId('can-load-data').textContent).toBe('true');
    });

    setupRequiredListeners.forEach((listener) => listener());
    setupRequiredListeners.forEach((listener) => listener());
    resolveRefresh({
      data: {
        success: true,
        authenticated: true,
        user: { ...baseUser, twoFactorSetupRequired: true },
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('can-load-data').textContent).toBe('false');
    });
    setupRequiredListeners.forEach((listener) => listener());
    expect(apiMock.get).toHaveBeenCalledTimes(2);
  });
});
