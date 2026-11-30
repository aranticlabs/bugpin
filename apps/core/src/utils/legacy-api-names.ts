import type { Context, MiddlewareHandler } from 'hono';
import type { ConsoleButtonColors } from '@shared/types';
import { isVersionedApiRequest } from './api-version.js';

// The unversioned API also accepts and returns these legacy field and route names; `/api/v2`
// has the new names only. Each concern lives in one helper.

/** Legacy alias path of `PUT /api/branding/console-theme-colors`, served by the same handler */
export const LEGACY_CONSOLE_THEME_COLORS_PATH = '/admin-theme-colors';

/** Registered on a legacy route alias: it exists on the unversioned API only. */
export const legacyRouteAlias: MiddlewareHandler = async (c, next) =>
  isVersionedApiRequest(c) ? c.notFound() : next();

/**
 * On the unversioned API, reads `adminButton` in a settings update as `consoleButton`. When
 * both are sent, `consoleButton` wins and `adminButton` is dropped, so it is never validated or
 * stored. On `/api/v2` the body is left as sent, so the strict schema rejects `adminButton`.
 */
export function acceptLegacySettingsNames(body: unknown, c: Context): unknown {
  if (
    isVersionedApiRequest(c) ||
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    !('adminButton' in body)
  )
    return body;
  const { adminButton, ...rest } = body as Record<string, unknown>;
  return 'consoleButton' in rest ? rest : { ...rest, consoleButton: adminButton };
}

/** On the unversioned API, adds `adminButton` to a settings response, with the value of `consoleButton` */
export function withLegacySettingsNames<T extends { consoleButton: ConsoleButtonColors }>(
  c: Context,
  settings: T
): T & { adminButton?: ConsoleButtonColors } {
  if (isVersionedApiRequest(c)) return settings;
  return { ...settings, adminButton: settings.consoleButton };
}

/** On the unversioned API, adds `adminThemeColors` to a branding config response, with the value of `consoleThemeColors` */
export function withLegacyBrandingConfigFields<
  T extends { consoleThemeColors: ConsoleButtonColors },
>(c: Context, config: T): T & { adminThemeColors?: ConsoleButtonColors } {
  if (isVersionedApiRequest(c)) return config;
  return { ...config, adminThemeColors: config.consoleThemeColors };
}
