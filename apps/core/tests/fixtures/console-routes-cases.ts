import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from '../../node_modules/hono';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { CONSOLE_BASE_PATH } from '../../../../packages/shared/src/console-base-path';
import type { AppSettings } from '../../../../packages/shared/src/types';

const STAFF = 'https://bugpin.example.test';
const PORTAL = 'https://portal.example.test';

const originalConfig = { ...config };
const originalGetAll = settingsCacheService.getAll;
let settings: Pick<AppSettings, 'appUrl' | 'portalBaseUrl' | 'enforceHttps'>;
let directory: string;
let app: Hono;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'bugpin-console-routes-'));
  mkdirSync(join(directory, 'assets'));
  writeFileSync(
    join(directory, 'index.html'),
    '<!doctype html><title>BugPin Admin Console</title>'
  );
  writeFileSync(join(directory, 'assets', 'main.js'), 'console.log("console");');
  Object.assign(config, {
    consoleDir: directory,
    portalDir: directory,
    isProd: true,
    isDev: false,
    trustProxy: 'never',
    disableHttpsEnforcement: false,
  });
  settings = { appUrl: STAFF, portalBaseUrl: '', enforceHttps: false };
  settingsCacheService.getAll = async () => settings as AppSettings;
  app = createApp();
});

afterEach(() => {
  Object.assign(config, originalConfig);
  settingsCacheService.getAll = originalGetAll;
  rmSync(directory, { recursive: true, force: true });
});

async function location(url: string, init?: RequestInit): Promise<[number, string | null]> {
  const response = await app.request(url, init);
  return [response.status, response.headers.get('Location')];
}

describe('Admin Console routes', () => {
  it('uses /console as the console base path', () => {
    expect(CONSOLE_BASE_PATH).toBe('/console');
  });

  it.each([
    ['/', '/console/'],
    ['/console', '/console/'],
    ['/console?next=reports', '/console/?next=reports'],
  ])('redirects %s to %s', async (path, target) => {
    expect(await location(`${STAFF}${path}`)).toEqual([302, target]);
  });

  it.each(['/console/', '/console/reports/123', '/console/settings/account/notifications'])(
    'serves the console page for %s',
    async (path) => {
      const response = await app.request(`${STAFF}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('text/html');
      expect(await response.text()).toContain('BugPin Admin Console');
    }
  );

  it('serves console assets and branding files below the base path', async () => {
    const asset = await app.request(`${STAFF}/console/assets/main.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('Content-Type')).toBe('application/javascript');
    expect((await app.request(`${STAFF}/console/assets/missing.js`)).status).toBe(404);
    const branding = await app.request(`${STAFF}/console/branding/light/icon-light.svg`);
    expect(branding.status).toBe(200);
    expect(branding.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(branding.headers.get('Cache-Control')).toBe('no-cache');
  });

  it('keeps the developer root response outside production', async () => {
    Object.assign(config, { isProd: false });
    const response = await app.request(`${STAFF}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Location')).toBeNull();
  });
});

describe('Vite asset caching', () => {
  it('reserves the assets directories for generated bundles', () => {
    for (const frontend of ['console', 'portal']) {
      expect(existsSync(join(import.meta.dir, '../../../', frontend, 'public/assets'))).toBe(false);
    }
  });

  it.each(['/console', '/reporter-portal'])(
    'caches only deployed hashed files under %s/assets',
    async (base) => {
      settings.portalBaseUrl = PORTAL;
      const [host, otherHost] = base === '/console' ? [STAFF, PORTAL] : [PORTAL, STAFF];
      const root = host + base;
      for (const [name, type] of [
        [
          'index.es-BIIU5CL_.js',
          base === '/console' ? 'application/javascript' : 'text/javascript',
        ],
        ['index-2bfs2sAp.css', 'text/css'],
        [
          'geist-latin-ext-DC-KSUi6.woff2',
          base === '/console' ? 'application/octet-stream' : 'font/woff2',
        ],
      ]) {
        writeFileSync(join(directory, 'assets', name), name);
        const url = root + '/assets/' + name;
        const response = await app.request(url);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(name);
        expect(response.headers.get('Content-Type')?.split(';')[0]).toBe(type);
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        const head = await app.request(url, { method: 'HEAD' });
        expect(head.headers.get('Cache-Control')).toBe(response.headers.get('Cache-Control'));
        expect(await head.text()).toBe('');
      }

      const post = await app.request(root + '/assets/index-2bfs2sAp.css', { method: 'POST' });
      expect(post.headers.get('Cache-Control')).toBeNull();
      for (const path of [
        'assets/main.js',
        'assets/main-short.js',
        'assets/main-123456789.js',
        'assets/config-ABcd1234.json',
        'index-ABcd1234.js',
      ]) {
        writeFileSync(join(directory, path), path);
        const response = await app.request(root + '/' + path);
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBeNull();
      }
      for (const path of ['/', '/index.html', '/reports/123']) {
        const response = await app.request(root + path);
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe(base === '/console' ? null : 'no-store');
      }
      for (const url of [
        root + '/assets/missing-ABcd1234.js',
        otherHost + base + '/assets/index.es-BIIU5CL_.js',
      ]) {
        const response = await app.request(url);
        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBeNull();
      }
    }
  );
});

describe('legacy console path', () => {
  it.each([
    ['/admin', '/console/'],
    ['/admin/', '/console/'],
    ['/admin?x=1', '/console/?x=1'],
    ['/admin/?x=1', '/console/?x=1'],
    ['/admin/reports/123', '/console/reports/123'],
    ['/admin/reports?sort=new&page=2', '/console/reports?sort=new&page=2'],
    ['/admin/accept-invitation?token=x', '/console/accept-invitation?token=x'],
    ['/admin/reset-password?token=x', '/console/reset-password?token=x'],
    ['/admin/branding/light/icon-light.svg', '/console/branding/light/icon-light.svg'],
    ['/admin/a%20b%0D%0Ac', '/console/a%20b%0D%0Ac'],
    ['/admin//evil.example/x', '/console//evil.example/x'],
    ['/%61dmin/x', '/console/'],
    ['/%61dmin/x?y=1', '/console/?y=1'],
  ])('redirects %s to %s with 302', async (path, target) => {
    expect(await location(`${STAFF}${path}`)).toEqual([302, target]);
  });

  it('redirects HEAD requests the same way', async () => {
    expect(await location(`${STAFF}/admin/reports/1`, { method: 'HEAD' })).toEqual([
      302,
      '/console/reports/1',
    ]);
  });

  it('serves the branding file the redirect points to', async () => {
    const [, target] = await location(`${STAFF}/admin/branding/light/icon-light.svg`);
    const response = await app.request(new URL(target ?? '', STAFF).href);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/svg+xml');
  });

  it.each(['/adminfoo', '/adminfoo/reports', '/admin-health', '/consolefoo'])(
    'returns 404 without a redirect for %s',
    async (path) => {
      expect(await location(`${STAFF}${path}`)).toEqual([404, null]);
    }
  );
});

describe('console paths on a separate portal origin', () => {
  beforeEach(() => {
    settings = { appUrl: STAFF, portalBaseUrl: PORTAL, enforceHttps: false };
  });

  it.each([
    '/admin',
    '/admin/',
    '/admin/reports/1?x=1',
    '/console',
    '/console/',
    '/console/reports',
  ])('returns 404 for %s on the portal origin', async (path) => {
    expect(await location(`${PORTAL}${path}`)).toEqual([404, null]);
  });

  it('still redirects and serves them on the staff origin', async () => {
    expect(await location(`${STAFF}/admin/reports/1`)).toEqual([302, '/console/reports/1']);
    expect((await app.request(`${STAFF}/console/reports/1`)).status).toBe(200);
    expect(await location(`${PORTAL}/`)).toEqual([302, '/reporter-portal/']);
  });
});

describe('legacy console path with Enforce HTTPS', () => {
  beforeEach(() => {
    settings = { appUrl: STAFF, portalBaseUrl: '', enforceHttps: true };
  });

  it('ends an HTTP link on the HTTPS console page', async () => {
    const start = 'http://bugpin.example.test/admin/reports/1?tab=activity';
    const [httpsStatus, httpsTarget] = await location(start);
    expect(httpsStatus).toBe(301);
    expect(httpsTarget).toBe('https://bugpin.example.test/admin/reports/1?tab=activity');

    const [consoleStatus, consoleTarget] = await location(httpsTarget ?? '');
    expect(consoleStatus).toBe(302);
    const page = new URL(consoleTarget ?? '', httpsTarget ?? '').href;
    expect(page).toBe('https://bugpin.example.test/console/reports/1?tab=activity');

    const response = await app.request(page);
    expect(response.status).toBe(200);
    expect(response.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(await response.text()).toContain('BugPin Admin Console');
  });
});
