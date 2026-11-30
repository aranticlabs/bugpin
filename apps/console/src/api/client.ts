import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { consolePath } from '../lib/consolePath';
import { API_BASE } from './base';

const RETRY_COUNT = 3;
const RETRY_DELAY_MS = 1000;
const MAX_RETRY_AFTER_MS = 30000;
const RETRYABLE_STATUS_CODES = [408, 429, 500, 502, 503, 504];
// Repeating a write can apply it twice or count against a lockout, so only reads retry
const RETRYABLE_METHODS = new Set(['get', 'head', 'options']);

// The server answers 403 with one of these codes once the signed-in user must finish a
// setup step, which can start mid-session when an admin changes a policy.
const SETUP_REQUIRED_ERRORS = new Set(['PASSWORD_CHANGE_REQUIRED', 'TWO_FACTOR_SETUP_REQUIRED']);

const setupRequiredListeners = new Set<() => void>();

export function onSetupRequired(listener: () => void): () => void {
  setupRequiredListeners.add(listener);
  return () => {
    setupRequiredListeners.delete(listener);
  };
}

function isSetupRequired(error: AxiosError): boolean {
  if (error.response?.status !== 403) return false;
  const data: unknown = error.response.data;
  if (typeof data !== 'object' || data === null || !('error' in data)) return false;
  return typeof data.error === 'string' && SETUP_REQUIRED_ERRORS.has(data.error);
}

interface ExtendedAxiosRequestConfig extends InternalAxiosRequestConfig {
  _retryCount?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableMethod(config: ExtendedAxiosRequestConfig): boolean {
  // Axios defaults a missing method to GET before dispatching.
  return RETRYABLE_METHODS.has((config.method ?? 'get').toLowerCase());
}

function isRetryable(error: AxiosError): boolean {
  if (!error.response) {
    return error.code === 'ECONNRESET' || error.code === 'ECONNABORTED';
  }

  return RETRYABLE_STATUS_CODES.includes(error.response.status);
}

// Parses a Retry-After header given either as delta-seconds or as an HTTP date.
function parseRetryAfter(error: AxiosError): number | null {
  const header: unknown = error.response?.headers?.['retry-after'];
  if (typeof header !== 'string' && typeof header !== 'number') {
    return null;
  }

  const value = String(header).trim();
  if (/^\d+$/.test(value)) {
    return Number(value) * 1000;
  }

  const date = Date.parse(value);
  if (Number.isNaN(date)) {
    return null;
  }
  return Math.max(0, date - Date.now());
}

// Returns the delay before the next attempt, or null when the request should not be retried.
function getRetryDelay(error: AxiosError, retryCount: number): number | null {
  if (error.response?.status === 429) {
    const retryAfter = parseRetryAfter(error);
    if (retryAfter !== null) {
      return retryAfter <= MAX_RETRY_AFTER_MS ? retryAfter : null;
    }
  }

  return RETRY_DELAY_MS * Math.pow(2, retryCount);
}

// Create axios instance
export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000, // 30 second timeout
});

const isTestEnv = import.meta.env.MODE === 'test';

// Request interceptor - initialize retry count
api.interceptors.request.use((config: ExtendedAxiosRequestConfig) => {
  config._retryCount = config._retryCount ?? 0;
  return config;
});

// Response interceptor for error handling and retries
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as ExtendedAxiosRequestConfig | undefined;

    // Handle 401 - redirect to login (don't retry)
    if (error.response?.status === 401) {
      // Only redirect if not already on login page
      if (
        !isTestEnv &&
        typeof window !== 'undefined' &&
        !window.location.pathname.includes('/login')
      ) {
        window.location.href = consolePath('/login');
      }
      return Promise.reject(error);
    }

    if (isSetupRequired(error)) {
      setupRequiredListeners.forEach((listener) => listener());
      return Promise.reject(error);
    }

    if (
      config &&
      isRetryableMethod(config) &&
      isRetryable(error) &&
      (config._retryCount ?? 0) < RETRY_COUNT
    ) {
      const delay = getRetryDelay(error, (config._retryCount ?? 0) + 1);
      if (delay === null) {
        return Promise.reject(error);
      }
      config._retryCount = (config._retryCount ?? 0) + 1;

      console.warn(
        `[API] Request failed with ${error.response?.status ?? 'network error'}, ` +
          `retrying (${config._retryCount}/${RETRY_COUNT}) in ${delay}ms...`
      );

      await sleep(delay);
      return api.request(config);
    }

    return Promise.reject(error);
  }
);

// Helper to check if an error is an Axios error
export function isApiError(
  error: unknown
): error is AxiosError<{ message?: string; error?: string }> {
  return axios.isAxiosError(error);
}

// Helper to extract error message from API response
export function getApiErrorMessage(
  error: unknown,
  fallback = 'An unexpected error occurred'
): string {
  if (isApiError(error)) {
    return (
      error.response?.data?.message ?? error.response?.data?.error ?? error.message ?? fallback
    );
  }
  if (error instanceof Error) {
    return error.message;
  }
  return fallback;
}
