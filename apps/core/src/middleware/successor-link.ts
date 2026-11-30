import type { MiddlewareHandler } from 'hono';
import { API_V2_BASE_PATH, isVersionedApiRequest, versionedApiPath } from '../utils/api-version.js';
import { LEGACY_CONSOLE_THEME_COLORS_PATH } from '../utils/legacy-api-names.js';

// Addresses held outside BugPin stay unversioned without an end date, so they get no successor.
const PERMANENT_UNVERSIONED_PATHS = [
  /^\/api\/webhooks\/github(?:\/|$)/,
  /^\/api\/public\/files(?:\/|$)/,
  /^\/api\/portal\/unsubscribe(?:\/|$)/,
];

// A version prefix such as /api/v1 is not an unversioned path; it has no /api/v2 counterpart.
const OTHER_VERSION_PREFIX = /^\/api\/v\d+(?:\/|$)/i;

// The legacy route alias does not exist on /api/v2, so its successor is the current route.
const LEGACY_ROUTE_SUCCESSORS: Record<string, string> = {
  [`/api/branding${LEGACY_CONSOLE_THEME_COLORS_PATH}`]: `${API_V2_BASE_PATH}/branding/console-theme-colors`,
};

/**
 * Points every response on an unversioned `/api` path at the same path under `/api/v2` with
 * `Link: </api/v2/<path>>; rel="successor-version"`.
 *
 * The link is built from the requested, still-encoded path, so decoded characters never reach
 * the header. The query is left out: the link names the resource, and query values such as
 * sign-in tokens are not repeated in a response header.
 *
 * The header is set after the handler, so it also reaches error, not-found and streamed
 * responses, which replace the response object.
 */
export const successorVersionLink: MiddlewareHandler = async (c, next) => {
  await next();
  if (isVersionedApiRequest(c)) return;
  if (OTHER_VERSION_PREFIX.test(c.req.path)) return;
  if (PERMANENT_UNVERSIONED_PATHS.some((pattern) => pattern.test(c.req.path))) return;
  const successor = LEGACY_ROUTE_SUCCESSORS[c.req.path] ?? versionedApiPath(c);
  c.header('Link', `<${successor}>; rel="successor-version"`, { append: true });
};
