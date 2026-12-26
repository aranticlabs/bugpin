const BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '');

/** Prefixes an in-app path such as `/reports/1` with the base path the Admin Console is served under. */
export function consolePath(path: string): string {
  return `${BASE_PATH}${path.startsWith('/') ? path : `/${path}`}`;
}

export function buildPermalink(reportId: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}${consolePath(`/reports/${reportId}`)}`;
}
