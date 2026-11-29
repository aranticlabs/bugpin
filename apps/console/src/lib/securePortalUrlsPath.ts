/** HTTPS, or plain HTTP to the same machine, which the server also accepts as secure */
function isSecure(value: string | undefined): boolean {
  try {
    const { protocol, hostname } = new URL(value ?? '');
    if (protocol === 'https:') return true;
    return protocol === 'http:' && /^(localhost|\[::1\]|127(\.\d{1,3}){3})$/.test(hostname);
  } catch {
    return false;
  }
}

/**
 * The page that fixes the "secure portal URLs" requirement: the Reporter Portal page when a
 * separate Portal Base URL is the insecure address, otherwise General.
 */
export function securePortalUrlsPath(
  settings: { appUrl?: string; portalBaseUrl?: string } | undefined
): string {
  return settings?.portalBaseUrl && !isSecure(settings.portalBaseUrl) && isSecure(settings.appUrl)
    ? '/settings/reporter-portal'
    : '/settings/general';
}
