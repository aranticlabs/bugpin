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
