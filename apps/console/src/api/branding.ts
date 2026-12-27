import { api } from './client';
import type { ThemeColors } from '@shared/types';

export interface BrandingConfig {
  whiteLabel?: {
    enabled: boolean;
    hideFooterBranding: boolean;
    hideEmailBranding: boolean;
    hidePoweredBy: boolean;
    customCopyright?: string;
  };
  primaryColor: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  iconLightUrl: string | null;
  iconDarkUrl: string | null;
  faviconLightVersion: string;
  faviconDarkVersion: string;
  consoleThemeColors: ThemeColors;
}

export const brandingApi = {
  getConfig: async (): Promise<BrandingConfig> => {
    const response = await api.get('/branding/config');
    return response.data.config;
  },

  uploadLogo: async (mode: 'light' | 'dark', file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await api.post(`/branding/logo/${mode}`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });

    return response.data.url;
  },

  uploadFavicon: async (mode: 'light' | 'dark', file: File): Promise<void> => {
    const formData = new FormData();
    formData.append('file', file);

    await api.post(`/branding/favicon/${mode}`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
  },

  /**
   * Update primary color
   */
  updatePrimaryColor: async (color: string): Promise<void> => {
    await api.put('/branding/primary-color', { color });
  },

  updateConsoleThemeColors: async (colors: Partial<ThemeColors>): Promise<void> => {
    await api.put('/branding/console-theme-colors', colors);
  },

  resetLogo: async (mode: 'light' | 'dark'): Promise<void> => {
    await api.delete(`/branding/logo/${mode}`);
  },

  /**
   * Upload icon (light or dark mode) - 1:1 aspect ratio
   */
  uploadIcon: async (mode: 'light' | 'dark', file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await api.post(`/branding/icon/${mode}`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });

    return response.data.url;
  },

  resetIcon: async (mode: 'light' | 'dark'): Promise<void> => {
    await api.delete(`/branding/icon/${mode}`);
  },

  resetFavicon: async (mode: 'light' | 'dark'): Promise<void> => {
    await api.delete(`/branding/favicon/${mode}`);
  },

  /**
   * Reset all branding to defaults
   */
  resetAll: async (): Promise<void> => {
    await api.post('/branding/reset');
  },
};
