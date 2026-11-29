import { describe, it, expect, vi } from 'vitest';
import { brandingApi } from '../../src/api/branding';
import { renderWithQuery, screen, userEvent, waitFor } from '../utils';
import { buildButtonColorsCss } from '@shared-ui/theme/button-colors';
import {
  CONSOLE_THEME_STYLE_ID,
  BrandingProvider,
  useBranding,
} from '../../src/contexts/BrandingContext';
import { mockBrandingConfig } from '../mocks/handlers';

function themeCss(): string {
  return document.getElementById(CONSOLE_THEME_STYLE_ID)?.textContent ?? '';
}

function BrandingConsumer() {
  const { config, isLoading, refetch } = useBranding();

  if (isLoading) {
    return <div>Loading</div>;
  }

  return (
    <div>
      <span>{config?.primaryColor}</span>
      <button type="button" onClick={refetch}>
        Refetch
      </button>
    </div>
  );
}

describe('buildButtonColorsCss', () => {
  it('writes light and dark primary tokens as hex', () => {
    const css = buildButtonColorsCss(mockBrandingConfig.consoleThemeColors);
    expect(css).toContain(
      `:root:not(.dark) { --primary: ${mockBrandingConfig.consoleThemeColors.lightButtonColor};`
    );
    expect(css).toContain(
      `:root.dark { --primary: ${mockBrandingConfig.consoleThemeColors.darkButtonColor};`
    );
    expect(css).toContain(
      `--primary-hover: ${mockBrandingConfig.consoleThemeColors.lightButtonHoverColor};`
    );
  });

  it('drops values that are not six-digit hex colors', () => {
    const css = buildButtonColorsCss({
      ...mockBrandingConfig.consoleThemeColors,
      lightButtonColor: 'red; } body { display: none',
    });
    expect(css).not.toContain('display: none');
    expect(css).not.toMatch(/:root:not\(\.dark\) \{ --primary:/);
  });
});

describe('BrandingProvider', () => {
  it('applies admin theme colors through one stylesheet', async () => {
    const user = userEvent.setup();
    renderWithQuery(
      <BrandingProvider>
        <BrandingConsumer />
      </BrandingProvider>
    );

    expect(await screen.findByText(mockBrandingConfig.primaryColor)).toBeInTheDocument();
    expect(themeCss()).toBe(buildButtonColorsCss(mockBrandingConfig.consoleThemeColors));

    await user.click(screen.getByRole('button', { name: 'Refetch' }));
  });
});

it('updates colors and favicon links when customization is suspended and restored', async () => {
  const link = document.createElement('link');
  link.rel = 'icon';
  link.href = '/branding/light/favicon-light.ico';
  const builtLink = document.createElement('link');
  builtLink.rel = 'apple-touch-icon';
  builtLink.href = '/console/branding/light/apple-touch-icon.png';
  document.head.append(link, builtLink);
  let active = true;
  const defaults = {
    ...mockBrandingConfig,
    primaryColor: '#02658D',
    faviconLightVersion: 'default',
    consoleThemeColors: { ...mockBrandingConfig.consoleThemeColors, lightButtonColor: '#02658D' },
  };
  const getter = vi
    .spyOn(brandingApi, 'getConfig')
    .mockImplementation(async () => (active ? mockBrandingConfig : defaults));
  try {
    const user = userEvent.setup();
    renderWithQuery(
      <BrandingProvider>
        <BrandingConsumer />
      </BrandingProvider>
    );
    await screen.findByText(mockBrandingConfig.primaryColor);
    for (const enabled of [false, true]) {
      active = enabled;
      await user.click(screen.getByRole('button', { name: 'Refetch' }));
      await waitFor(() => {
        expect(themeCss()).toContain(
          `--primary: ${enabled ? mockBrandingConfig.consoleThemeColors.lightButtonColor : '#02658D'};`
        );
        for (const favicon of [link, builtLink]) {
          expect(new URL(favicon.href).searchParams.get('v')).toBe(
            enabled ? mockBrandingConfig.faviconLightVersion : 'default'
          );
        }
      });
    }
  } finally {
    getter.mockRestore();
    link.remove();
    builtLink.remove();
  }
});
