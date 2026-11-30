import type { ConsoleButtonColors } from '@shared/types';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function declarations(colors: Record<string, string>): string {
  return Object.entries(colors)
    .filter(([, value]) => HEX_COLOR.test(value))
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ');
}

/**
 * Builds light and dark overrides for the primary tokens. Both selectors outrank the default
 * tokens regardless of stylesheet order, and each applies only to its own theme, so a missing
 * dark color falls back to the dark default instead of the light override.
 */
export function buildButtonColorsCss(colors: ConsoleButtonColors): string {
  const light = declarations({
    '--primary': colors.lightButtonColor,
    '--primary-foreground': colors.lightTextColor,
    '--primary-hover': colors.lightButtonHoverColor,
    '--primary-hover-foreground': colors.lightTextHoverColor,
  });
  const dark = declarations({
    '--primary': colors.darkButtonColor,
    '--primary-foreground': colors.darkTextColor,
    '--primary-hover': colors.darkButtonHoverColor,
    '--primary-hover-foreground': colors.darkTextHoverColor,
  });
  return `:root:not(.dark) { ${light} } :root.dark { ${dark} }`;
}

/** Writes the overrides into one style element, so each call replaces the previous colors */
export function applyButtonColors(styleId: string, colors: ConsoleButtonColors): void {
  let style = document.getElementById(styleId);
  if (!style) {
    style = document.createElement('style');
    style.id = styleId;
    document.head.append(style);
  }
  style.textContent = buildButtonColorsCss(colors);
}
