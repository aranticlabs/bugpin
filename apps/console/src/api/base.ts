export const API_BASE = '/api/v2';

/** Builds a URL for requests that cannot go through the `api` client, such as event streams and media sources. */
export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}
