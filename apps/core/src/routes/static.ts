import type { Context } from 'hono';
import { config } from '../config.js';
import { emailIconService } from '../services/email-icon.service.js';
import { hasEEFeature } from '../utils/ee.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { resolvePathInside, resolveStaticPath } from '../utils/safe-path.js';
import { CONSOLE_BASE_PATH } from '@shared/console-base-path';

const CONSOLE_BRANDING_PATH = `${CONSOLE_BASE_PATH}/branding/`;

// Both Vite builds reserve /assets/ for generated files with eight-character URL-safe hashes.
const VITE_ASSET = /^\/assets\/\w[\w.-]*-[\w-]{8}\.(?:js|css|woff2)$/;

function staticFileResponse(c: Context, path: string, file: Bun.BunFile, contentType?: string) {
  const response = new Response(file);
  if (contentType) response.headers.set('Content-Type', contentType);
  if ((c.req.method === 'GET' || c.req.method === 'HEAD') && VITE_ASSET.test(path)) {
    response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
  return response;
}

export const servePortal = async (c: Context) => {
  const path = c.req.path.substring('/reporter-portal'.length) || '/';
  const filePath = resolveStaticPath(config.portalDir, path === '/' ? '/index.html' : path);
  if (filePath) {
    const file = Bun.file(filePath);
    if (await file.exists()) return staticFileResponse(c, path, file);
    if (!path.includes('.')) {
      const index = Bun.file(`${config.portalDir}/index.html`);
      if (await index.exists()) return new Response(index);
    }
  }
  return c.json({ success: false, error: 'NOT_FOUND', message: 'File not found' }, 404);
};

// Serve Admin Console static files below the console base path.
export const serveConsole = async (c: Context) => {
  let path = c.req.path.substring(CONSOLE_BASE_PATH.length);
  if (path === '' || path === '/') {
    path = '/index.html';
  }

  const filePath = resolveStaticPath(config.consoleDir, path);
  if (!filePath) {
    return c.json({ success: false, error: 'NOT_FOUND', message: 'File not found' }, 404);
  }

  try {
    const file = Bun.file(filePath);
    if (await file.exists()) {
      // Set content type based on extension
      const ext = path.split('.').pop()?.toLowerCase();
      const contentTypes: Record<string, string> = {
        html: 'text/html',
        js: 'application/javascript',
        css: 'text/css',
        json: 'application/json',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        svg: 'image/svg+xml',
        ico: 'image/x-icon',
      };
      const contentType = contentTypes[ext || ''] || 'application/octet-stream';

      return staticFileResponse(c, path, file, contentType);
    }

    // For non-asset paths, fallback to index.html for SPA routing
    if (!path.includes('.')) {
      const indexFile = Bun.file(`${config.consoleDir}/index.html`);
      if (await indexFile.exists()) {
        return new Response(indexFile, {
          headers: { 'Content-Type': 'text/html' },
        });
      }
    }
  } catch {
    // File not found
  }

  // In development, suggest running the Admin Console dev server
  if (config.isDev) {
    return c.json(
      {
        success: false,
        error: 'NOT_FOUND',
        message:
          'Admin Console not built. Run "bun run build:console" or "bun run dev:console" for development.',
      },
      404
    );
  }

  return c.json({ success: false, error: 'NOT_FOUND', message: 'File not found' }, 404);
};

// Serve the status, priority and file icons that emails link to
export const serveEmailIcon = async (c: Context) => {
  const png = await emailIconService.render(c.req.param('file') ?? '');
  if (!png) {
    return c.json({ success: false, error: 'NOT_FOUND', message: 'Icon not found' }, 404);
  }
  return new Response(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=2592000' },
  });
};

// Serve branding files (favicons, manifest, etc.)
// Checks custom uploads first, then falls back to default branding assets
export const serveBranding = async (c: Context) => {
  // Handle both /branding/* and the same files below the console base path
  let filePath = c.req.path;
  if (filePath.startsWith(CONSOLE_BRANDING_PATH)) {
    filePath = filePath.substring(CONSOLE_BRANDING_PATH.length);
  } else {
    filePath = filePath.substring('/branding/'.length);
  }

  // Handle dynamic site.webmanifest generation
  if (filePath.endsWith('site.webmanifest')) {
    const mode = filePath.includes('light/') ? 'light' : 'dark';
    const manifest = {
      name: 'BugPin',
      short_name: 'BugPin',
      icons: [
        {
          src: `/branding/${mode}/android-chrome-192x192-${mode}.png`,
          sizes: '192x192',
          type: 'image/png',
        },
        {
          src: `/branding/${mode}/android-chrome-512x512-${mode}.png`,
          sizes: '512x512',
          type: 'image/png',
        },
      ],
      theme_color: mode === 'dark' ? '#18181b' : '#ffffff',
      background_color: mode === 'dark' ? '#18181b' : '#ffffff',
      display: 'standalone',
    };
    return c.json(manifest);
  }

  const ext = filePath.split('.').pop()?.toLowerCase();
  const contentTypes: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
    webmanifest: 'application/manifest+json',
    json: 'application/json',
  };
  const contentType = contentTypes[ext || ''] || 'application/octet-stream';

  if (hasEEFeature('custom-branding')) {
    let customPath = resolveStaticPath(config.brandingDir, filePath);
    const [mode, asset, extra] = filePath.split('/');
    if (
      !extra &&
      (mode === 'light' || mode === 'dark') &&
      /^(favicon-|apple-touch-icon-|android-chrome-)/.test(asset ?? '')
    ) {
      const settings = await settingsRepo.getAll();
      const version =
        mode === 'light'
          ? settings.branding.faviconLightVersion
          : settings.branding.faviconDarkVersion;
      if (/^[0-9a-f-]{36}$/.test(version))
        customPath = resolvePathInside(
          config.brandingDir,
          mode,
          `favicons-${version}`,
          asset ?? ''
        );
    }
    try {
      const customFile = customPath ? Bun.file(customPath) : null;
      if (customFile && (await customFile.exists())) {
        return new Response(customFile, {
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
          },
        });
      }
    } catch {
      // Custom file not found, try default
    }
  }

  // Fallback to default branding assets
  const defaultPath = resolveStaticPath(config.defaultBrandingDir, filePath);
  try {
    const defaultFile = defaultPath ? Bun.file(defaultPath) : null;
    if (defaultFile && (await defaultFile.exists())) {
      return new Response(defaultFile, {
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
        },
      });
    }
  } catch {
    // Default file not found
  }

  return c.json({ success: false, error: 'NOT_FOUND', message: 'Branding file not found' }, 404);
};
