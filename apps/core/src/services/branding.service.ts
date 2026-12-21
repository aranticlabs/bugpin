import { withEffectiveBranding } from '../utils/effective-branding.js';
import { getEEHooks } from '../utils/ee-hooks.js';
import type { WhiteLabelConfig } from '../types/ee-plugin.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { Result } from '../utils/result.js';
import { logger } from '../utils/logger.js';
import type { ConsoleButtonColors } from '@shared/types';

export interface BrandingConfig {
  whiteLabel?: WhiteLabelConfig;
  primaryColor: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  iconLightUrl: string | null;
  iconDarkUrl: string | null;
  faviconLightVersion: string;
  faviconDarkVersion: string;
  consoleThemeColors: ConsoleButtonColors;
}

export const brandingService = {
  /**
   * Get current branding configuration
   * This is a public endpoint - no EE license required
   */
  async getBrandingConfig(): Promise<Result<BrandingConfig>> {
    try {
      const settings = withEffectiveBranding(await settingsRepo.getAll());

      const config: BrandingConfig = {
        whiteLabel: await getEEHooks().getWhiteLabelService()?.getConfig(),
        primaryColor: settings.branding.primaryColor,
        logoLightUrl: settings.branding.logoLightUrl,
        logoDarkUrl: settings.branding.logoDarkUrl,
        iconLightUrl: settings.branding.iconLightUrl,
        iconDarkUrl: settings.branding.iconDarkUrl,
        faviconLightVersion: settings.branding.faviconLightVersion,
        faviconDarkVersion: settings.branding.faviconDarkVersion,
        consoleThemeColors: settings.consoleButton,
      };

      return Result.ok(config);
    } catch (error) {
      logger.error('Failed to get branding config', { error });
      return Result.fail('Failed to get branding config', 'GET_FAILED');
    }
  },
};
