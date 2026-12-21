import type { ConfigResponse } from '../config';
import widgetPackage from '../../package.json';

export const WIDGET_PACKAGE_VERSION = widgetPackage.version;

export const WIDGET_API_PATH = '/api/v2/widget';

export function buildWidgetConfigUrl(
  apiKey: string,
  serverUrl: string,
  integration?: 'npm'
): string {
  const url = new URL(`${WIDGET_API_PATH}/config/${apiKey}`, serverUrl);
  if (integration === 'npm') {
    url.searchParams.set('widgetVersion', WIDGET_PACKAGE_VERSION);
    url.searchParams.set('integration', integration);
  }
  return url.toString();
}

/**
 * Fetch widget configuration from the server
 */
export async function fetchWidgetConfig(
  apiKey: string,
  serverUrl: string,
  signal?: AbortSignal
): Promise<ConfigResponse> {
  const response = await fetch(buildWidgetConfigUrl(apiKey, serverUrl), {
    cache: 'no-store',
    signal,
  });
  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.success) {
    throw new Error(result.message || 'Failed to fetch widget configuration');
  }

  return result.config;
}
