import {
  EMAIL_ICON_COLORS,
  FILE_ICON_SHAPE,
  PRIORITY_ICON_SHAPES,
  STATUS_ICON_SHAPES,
} from '../constants/email-icons.js';

/* Twice the 16px display size, for sharp rendering on high density screens */
const RENDER_SIZE = 32;

/* The file names are a closed set, so the cache cannot grow past the number of icons */
const cache = new Map<string, Buffer>();

function lookup<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function iconSvg(name: string): string | null {
  let shape: string | undefined;
  let color: string | undefined;
  if (name === 'file.png') {
    shape = FILE_ICON_SHAPE;
    color = EMAIL_ICON_COLORS.slate;
  } else {
    const match = /^(status|priority)-([a-z-]+)-([a-z]+)\.png$/.exec(name);
    if (!match) return null;
    const [, kind, icon, colorName] = match;
    shape = lookup<string>(kind === 'status' ? STATUS_ICON_SHAPES : PRIORITY_ICON_SHAPES, icon);
    color = lookup<string>(EMAIL_ICON_COLORS, colorName);
  }
  if (!shape || !color) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RENDER_SIZE}" height="${RENDER_SIZE}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shape}</svg>`;
}

export const emailIconService = {
  /** PNG for a known icon and color, or null for any other file name */
  async render(name: string): Promise<Buffer | null> {
    const cached = cache.get(name);
    if (cached) return cached;
    const svg = iconSvg(name);
    if (!svg) return null;
    const sharp = (await import('sharp')).default;
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    cache.set(name, png);
    return png;
  },
};
