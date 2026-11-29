import type { ConsoleButtonColors } from '@shared/types';

// The unversioned API also accepts and returns these legacy field and route names.
// Each concern lives in one helper so a versioned API can leave it out.

/** Legacy alias path of `PUT /api/branding/console-theme-colors`, served by the same handler */
export const LEGACY_CONSOLE_THEME_COLORS_PATH = '/admin-theme-colors';

/**
 * Reads `adminButton` in a settings update as `consoleButton`. When both are sent,
 * `consoleButton` wins and `adminButton` is dropped, so it is never validated or stored.
 */
export function acceptLegacySettingsNames(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || !('adminButton' in body))
    return body;
  const { adminButton, ...rest } = body as Record<string, unknown>;
  return 'consoleButton' in rest ? rest : { ...rest, consoleButton: adminButton };
}

/** Adds `adminButton` to a settings response, with the same value as `consoleButton` */
export function withLegacySettingsNames<T extends { consoleButton: ConsoleButtonColors }>(
  settings: T
): T & { adminButton: ConsoleButtonColors } {
  return { ...settings, adminButton: settings.consoleButton };
}

/** Adds `adminThemeColors` to a branding config response, with the same value as `consoleThemeColors` */
export function withLegacyBrandingConfigFields<
  T extends { consoleThemeColors: ConsoleButtonColors },
>(config: T): T & { adminThemeColors: ConsoleButtonColors } {
  return { ...config, adminThemeColors: config.consoleThemeColors };
}
