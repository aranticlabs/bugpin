import type { Context } from 'hono';
import { getPath } from 'hono/utils/url';

/** Base path of the documented API. Core serves it with the routes of the unversioned `/api`. */
export const API_V2_BASE_PATH = '/api/v2';

const VERSIONED_API_PREFIX = /^\/api\/v2(?=\/|$)/;

/**
 * The path the application routes a request by. `/api/v2/<path>` becomes `/api/<path>`, so
 * routing, middleware and every rule that reads `c.req.path` treat both forms the same.
 * Hono's own `getPath` decodes the path first, so an encoded prefix is matched as routed.
 */
export function routingPath(request: Request): string {
  return getPath(request).replace(VERSIONED_API_PREFIX, '/api');
}

/**
 * Whether the request was sent to `/api/v2`. `c.req.path` already holds the translated path,
 * so the form is read from the requested URL, decoded the same way as for routing.
 */
export function isVersionedApiRequest(c: Context): boolean {
  return VERSIONED_API_PREFIX.test(getPath(c.req.raw));
}

/**
 * The `/api/v2` form of an unversioned API request path, without the query. It reuses the
 * requested, still-encoded path and replaces only its first segment: decoding never turns
 * `%2F` into a separator, so that segment is the `api` the request was routed by, even when
 * it was sent encoded.
 */
export function versionedApiPath(c: Context): string {
  const { pathname } = new URL(c.req.url);
  const separator = pathname.indexOf('/', 1);
  return `${API_V2_BASE_PATH}${separator === -1 ? '' : pathname.slice(separator)}`;
}
