import { useEffect, useState } from 'react';
import { apiUrl } from '../api/base';

const STORAGE_KEY = 'bugpin_test_api_key';
const unavailable = 'Could not load the widget settings. Check your connection and try again.';

// The embedded widget can fall back to defaults. The test page needs the actual project settings.
async function checkKey(
  request: typeof fetch,
  key: string,
  signal: AbortSignal
): Promise<string | null> {
  if (!/^proj_[a-zA-Z0-9_-]+$/.test(key)) {
    return 'Enter a project API key starting with "proj_".';
  }
  try {
    const response = await request(apiUrl(`/widget/config/${key}`), {
      signal,
      cache: 'no-store',
    });
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') return unavailable;
    const code = 'error' in data ? data.error : null;
    if (response.status === 404 && code === 'INVALID_API_KEY') {
      return 'This API key is invalid. Copy the current key from your project details.';
    }
    if (response.status === 403 && code === 'PROJECT_INACTIVE') {
      return 'This project is paused. Resume it or enter a key for an active project.';
    }
    if (response.status === 403) {
      return 'Access to this project was denied. Check the project or use another API key.';
    }
    if (
      response.ok &&
      'success' in data &&
      data.success === true &&
      'config' in data &&
      data.config &&
      typeof data.config === 'object' &&
      !Array.isArray(data.config)
    ) {
      return null;
    }
  } catch {
    // Network errors and non-JSON responses do not invalidate a saved key.
  }
  return unavailable;
}

export function useTestWidgetKey() {
  // Keep failed replacement checks out of the running widget's network diagnostics.
  const [request] = useState(() => window.fetch.bind(window));
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(() => {
    const key =
      new URLSearchParams(window.location.search).get('apiKey') ||
      localStorage.getItem(STORAGE_KEY);
    return key ? { key, submitted: false } : null;
  });

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    let canceled = false;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    const { key, submitted } = pending;
    void checkKey(request, key, controller.signal).then((message) => {
      if (canceled) return;
      setPending(null);
      if (message) {
        setInput(key);
        setError(message);
        return;
      }

      localStorage.setItem(STORAGE_KEY, key);
      if (!submitted) {
        setApiKey(key);
        return;
      }
      // A replacement must take precedence over a stale link and an already mounted widget.
      const url = new URL(window.location.href);
      url.searchParams.delete('apiKey');
      window.history.replaceState(window.history.state, '', url);
      window.location.reload();
    });
    return () => {
      canceled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [pending, request]);

  return {
    apiKey,
    input,
    error,
    retry: error === unavailable,
    initializing: pending?.submitted === false,
    checking: !!pending,
    open: !apiKey || editing,
    change: () => {
      setInput(apiKey ?? '');
      setError(null);
      setEditing(true);
    },
    cancel: () => {
      if (!apiKey) return;
      setPending(null);
      setEditing(false);
    },
    edit: (value: string) => {
      setInput(value);
      setError(null);
    },
    submit: () => {
      if (pending) return;
      setError(null);
      setPending({ key: input.trim(), submitted: true });
    },
  };
}
