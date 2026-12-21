import { getEELicenseService } from '../src/utils/ee';
const licenseService = getEELicenseService()!;
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'bun:test';
import {
  settingsRepo,
  DEFAULT_BRANDING,
  DEFAULT_CONSOLE_BUTTON,
} from '../src/database/repositories/settings.repo';
import { logger } from '../src/utils/logger';

let brandingService: typeof import('../src/services/branding.service').brandingService;

const originalSettingsRepo = { ...settingsRepo };
const originalLogger = { ...logger };
const originalHasFeature = licenseService.hasFeature;

beforeAll(async () => {
  const mod = await import('../src/services/branding.service');
  brandingService = mod.brandingService;
});

beforeEach(() => {
  licenseService.hasFeature = () => true;

  settingsRepo.getAll = async () =>
    ({
      branding: {
        primaryColor: '#123456',
        logoLightUrl: '/branding/light/logo.png',
        logoDarkUrl: '/branding/dark/logo.png',
        iconLightUrl: '/branding/light/icon.png',
        iconDarkUrl: '/branding/dark/icon.png',
        faviconLightVersion: 'v1',
        faviconDarkVersion: 'v2',
      },
      consoleButton: {
        lightButtonColor: '#111111',
        lightTextColor: '#ffffff',
        lightButtonHoverColor: '#222222',
        lightTextHoverColor: '#ffffff',
        darkButtonColor: '#eeeeee',
        darkTextColor: '#000000',
        darkButtonHoverColor: '#dddddd',
        darkTextHoverColor: '#000000',
      },
    }) as never;

  logger.error = () => undefined;
});

afterEach(() => {
  Object.assign(settingsRepo, originalSettingsRepo);
  Object.assign(logger, originalLogger);
  licenseService.hasFeature = originalHasFeature;
});

describe('brandingService.getBrandingConfig', () => {
  it('returns config from settings', async () => {
    const result = await brandingService.getBrandingConfig();
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value.primaryColor).toBe('#123456');
    }
  });

  it('uses default branding without a license and preserves saved customization', async () => {
    licenseService.hasFeature = () => false;
    const settings = await settingsRepo.getAll();
    const snapshot = structuredClone(settings);
    settingsRepo.getAll = async () => settings;
    const result = await brandingService.getBrandingConfig();
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value.primaryColor).toBe(DEFAULT_BRANDING.primaryColor);
      expect(result.value.logoLightUrl).toBeNull();
      expect(result.value.consoleThemeColors).toEqual(DEFAULT_CONSOLE_BUTTON);
    }
    expect(settings).toEqual(snapshot);
  });

  it('returns GET_FAILED when settings fetch throws', async () => {
    settingsRepo.getAll = async () => {
      throw new Error('boom');
    };
    const result = await brandingService.getBrandingConfig();
    expect(result).toMatchObject({ success: false, code: 'GET_FAILED' });
  });
});
