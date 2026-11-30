import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
import { Hono } from '../../node_modules/hono';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { brandingService } from '../../src/services/branding.service';
import { authService } from '../../src/services/auth.service';
import { Result } from '../../src/utils/result';
import type { AppSettings } from '../../../../packages/shared/src/types';
import type { Session, User } from '../../../../packages/shared/src/types';

// Mock EE module to ensure requireEEFeature returns 402 for admin branding routes
const eeUrl = new URL('../../src/utils/ee.js', import.meta.url).href;
mock.module(eeUrl, () => ({
  isEEAvailable: () => false,
  hasEEFeature: () => false,
  requireEEFeature: () => async (c: { json: (data: unknown, status: number) => Response }) => {
    return c.json(
      {
        error: 'Enterprise Edition required',
        code: 'EE_REQUIRED',
        feature: 'custom-branding',
        upgradeUrl: 'https://bugpin.io/pricing',
      },
      402
    );
  },
}));

// Import routes after mocking
const brandingRoutes = (await import('../../src/routes/api/branding')).default;

const baseUser: User = {
  id: 'usr_1',
  email: 'admin@example.com',
  name: 'Admin',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseSession: Session = {
  id: 'sess_1',
  userId: 'usr_1',
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 1000 * 60 * 60).toISOString(),
  lastActivityAt: new Date().toISOString(),
};

const originalAuthService = { ...authService };
const originalBrandingService = { ...brandingService };

const originalSettingsCacheGetAll = settingsCacheService.getAll;

beforeEach(() => {
  settingsCacheService.getAll = async () => ({ appUrl: 'http://localhost' }) as AppSettings;
  authService.validateSession = async () =>
    Result.ok({
      user: baseUser,
      session: baseSession,
    });

  brandingService.updateWidgetPrimaryColors = async () => Result.ok(undefined);
  brandingService.getBrandingConfig = async () =>
    Result.ok({
      primaryColor: '#000000',
      logoLightUrl: null,
      logoDarkUrl: null,
      iconLightUrl: null,
      iconDarkUrl: null,
      faviconLightVersion: 'v1',
      faviconDarkVersion: 'v1',
      consoleThemeColors: { primary: '#000000', hover: '#111111' } as never,
      widgetPrimaryColors: { primary: '#000000', hover: '#111111' } as never,
    });
});

afterEach(() => {
  settingsCacheService.getAll = originalSettingsCacheGetAll;
  Object.assign(authService, originalAuthService);
  Object.assign(brandingService, originalBrandingService);
});

function createApp() {
  const app = new Hono();
  app.route('/branding', brandingRoutes);
  return app;
}

describe('branding routes - CE features (should work)', () => {
  describe('GET /branding/config', () => {
    it('returns branding config without auth', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/config');
      expect(res.status).toBe(200);
    });

    it('returns the console theme colors under both the current and the legacy field', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/config');
      const body = (await res.json()) as {
        config: { consoleThemeColors: unknown; adminThemeColors: unknown };
      };
      expect(body.config.consoleThemeColors).toEqual({ primary: '#000000', hover: '#111111' });
      expect(body.config.adminThemeColors).toEqual(body.config.consoleThemeColors);
    });

    it('returns only the current field on /api/v2', async () => {
      const app = new Hono();
      app.route('/api/v2/branding', brandingRoutes);
      const res = await app.request('http://localhost/api/v2/branding/config');
      const body = (await res.json()) as { config: Record<string, unknown> };
      expect(res.status).toBe(200);
      expect(body.config.consoleThemeColors).toEqual({ primary: '#000000', hover: '#111111' });
      expect(body.config).not.toHaveProperty('adminThemeColors');
    });

    it('returns 500 when branding config fetch fails', async () => {
      brandingService.getBrandingConfig = async () => Result.fail('GET_FAILED', 'GET_FAILED');
      const app = createApp();
      const res = await app.request('http://localhost/branding/config');
      expect(res.status).toBe(500);
    });

    it('returns 500 when branding config throws', async () => {
      brandingService.getBrandingConfig = async () => {
        throw new Error('Boom');
      };
      const app = createApp();
      const res = await app.request('http://localhost/branding/config');
      expect(res.status).toBe(500);
    });
  });

  describe('PUT /branding/widget-primary-colors', () => {
    it('updates widget primary colors', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/widget-primary-colors', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lightButtonColor: '#123456', darkButtonColor: '#654321' }),
      });
      expect(res.status).toBe(200);
    });

    it('rejects unknown keys, null and empty or malformed colors', async () => {
      let calls = 0;
      brandingService.updateWidgetPrimaryColors = async () => {
        calls++;
        return Result.ok(undefined);
      };
      const app = createApp();
      for (const body of [
        { primary: '#123456' },
        { lightButtonColor: null },
        { lightButtonColor: '' },
        { lightButtonColor: '#12345' },
        { lightButtonColor: 'transparent' },
      ]) {
        const res = await app.request('http://localhost/branding/widget-primary-colors', {
          method: 'PUT',
          headers: {
            cookie: 'session=sess_1',
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(400);
      }
      expect(calls).toBe(0);
    });

    it('rejects viewers', async () => {
      authService.validateSession = async () =>
        Result.ok({ user: { ...baseUser, role: 'viewer' }, session: baseSession });
      const app = createApp();
      const res = await app.request('http://localhost/branding/widget-primary-colors', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lightButtonColor: '#123456' }),
      });
      expect(res.status).toBe(403);
    });

    it('returns 500 when the widget primary colors write fails', async () => {
      brandingService.updateWidgetPrimaryColors = async () =>
        Result.fail('Failed to update widget dialog colors', 'UPDATE_FAILED');
      const app = createApp();
      const res = await app.request('http://localhost/branding/widget-primary-colors', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lightButtonColor: '#123456' }),
      });
      expect(res.status).toBe(500);
    });

    it('returns 400 when the service rejects the colors', async () => {
      brandingService.updateWidgetPrimaryColors = async () =>
        Result.fail('Invalid hex color format', 'INVALID_COLOR');
      const app = createApp();
      const res = await app.request('http://localhost/branding/widget-primary-colors', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lightButtonColor: '#123456', darkButtonColor: '#654321' }),
      });
      expect(res.status).toBe(400);
    });

    it('returns 500 when widget primary colors update throws', async () => {
      brandingService.updateWidgetPrimaryColors = async () => {
        throw new Error('Boom');
      };
      const app = createApp();
      const res = await app.request('http://localhost/branding/widget-primary-colors', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lightButtonColor: '#123456', darkButtonColor: '#654321' }),
      });
      expect(res.status).toBe(500);
    });
  });
});

describe('branding routes - EE features (returns 402)', () => {
  describe('POST /branding/logo/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const formData = new FormData();
      formData.append('file', new File(['logo'], 'logo.png', { type: 'image/png' }));
      const res = await app.request('http://localhost/branding/logo/light', {
        method: 'POST',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
        body: formData,
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('POST /branding/favicon/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const formData = new FormData();
      formData.append('file', new File(['favicon'], 'favicon.png', { type: 'image/png' }));
      const res = await app.request('http://localhost/branding/favicon/light', {
        method: 'POST',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
        body: formData,
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('POST /branding/icon/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const formData = new FormData();
      formData.append('file', new File(['icon'], 'icon.png', { type: 'image/png' }));
      const res = await app.request('http://localhost/branding/icon/light', {
        method: 'POST',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
        body: formData,
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('PUT /branding/primary-color', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/primary-color', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ color: '#123456' }),
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('PUT /branding/console-theme-colors', () => {
    for (const path of ['console-theme-colors', 'admin-theme-colors']) {
      it(`returns 402 on /branding/${path} when EE not available`, async () => {
        const app = createApp();
        const res = await app.request(`http://localhost/branding/${path}`, {
          method: 'PUT',
          headers: {
            cookie: 'session=sess_1',
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ lightButtonColor: '#123456', darkButtonColor: '#654321' }),
        });
        expect(res.status).toBe(402);
        const body = (await res.json()) as { code: string };
        expect(body.code).toBe('EE_REQUIRED');
      });
    }

    it('serves only the current path on /api/v2', async () => {
      const app = new Hono();
      app.route('/api/v2/branding', brandingRoutes);
      const request = (path: string) =>
        app.request(`http://localhost/api/v2/branding/${path}`, {
          method: 'PUT',
          headers: {
            cookie: 'session=sess_1',
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ lightButtonColor: '#123456' }),
        });
      expect((await request('console-theme-colors')).status).toBe(402);
      expect((await request('admin-theme-colors')).status).toBe(404);
    });
  });

  describe('DELETE /branding/logo/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/logo/light', {
        method: 'DELETE',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('DELETE /branding/icon/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/icon/light', {
        method: 'DELETE',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('DELETE /branding/favicon/:mode', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/favicon/light', {
        method: 'DELETE',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });

  describe('POST /branding/reset', () => {
    it('returns 402 when EE not available', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/branding/reset', {
        method: 'POST',
        headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
      });
      expect(res.status).toBe(402);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('EE_REQUIRED');
    });
  });
});
