/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { readFileSync } from 'fs';
import { defineConfig } from 'vitest/config';
import { CONSOLE_BASE_PATH } from '../../packages/shared/src/console-base-path.ts';

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf-8')
);

const apiProxyTarget = process.env.BUGPIN_API_PROXY_TARGET ?? 'http://localhost:4300';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      // Production redirects these paths, while the Vite dev server would answer them with 404.
      name: 'console-base-redirect',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const [pathname, query] = (request.url ?? '').split(/\?(.*)/s);
          const target =
            pathname === '/' || pathname === CONSOLE_BASE_PATH
              ? `${CONSOLE_BASE_PATH}/`
              : pathname === '/admin' || pathname.startsWith('/admin/')
                ? `${CONSOLE_BASE_PATH}${pathname.slice('/admin'.length) || '/'}`
                : null;
          if (!target) return next();
          response.statusCode = 302;
          response.setHeader('Location', `${target}${query ? `?${query}` : ''}`);
          response.end();
        });
      },
    },
    {
      name: 'bugpin-notice',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'NOTICE.txt',
          source: readFileSync(path.resolve(import.meta.dirname, '../../NOTICE'), 'utf-8'),
        });
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  root: '.',
  base: CONSOLE_BASE_PATH,
  publicDir: 'public',
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../../packages/shared/src'),
      '@shared-ui': path.resolve(import.meta.dirname, '../../packages/shared-ui/src'),
    },
  },
  build: {
    outDir: '../../dist/console',
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](?:react|react-dom|react-router|react-router-dom)(?:[\\/]|$)/,
              priority: 40,
            },
            {
              name: 'vendor-ui',
              test: /node_modules[\\/]@radix-ui[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-query',
              test: /node_modules[\\/](?:@tanstack[\\/]react-query|axios)(?:[\\/]|$)/,
              priority: 20,
            },
            {
              name: 'vendor-utils',
              test: /node_modules[\\/](?:clsx|tailwind-merge|class-variance-authority|lucide-react|sonner)(?:[\\/]|$)/,
              priority: 10,
            },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
  server: {
    host: process.env.BUGPIN_DEV_HOST ?? 'localhost',
    port: 7300,
    strictPort: true,
    proxy: {
      '/reporter-portal': {
        target: process.env.BUGPIN_PORTAL_DEV_TARGET ?? 'http://127.0.0.1:7310',
        changeOrigin: false,
        xfwd: false,
        ws: true,
      },
      '/api': {
        target: apiProxyTarget,
        changeOrigin: false,
        xfwd: false,
      },
      '/branding': {
        target: apiProxyTarget,
        changeOrigin: false,
        xfwd: false,
      },
      [`${CONSOLE_BASE_PATH}/branding`]: {
        target: apiProxyTarget,
        changeOrigin: false,
        xfwd: false,
        rewrite: (path) => path.slice(CONSOLE_BASE_PATH.length),
      },
      '/widget.js': {
        target: apiProxyTarget,
        changeOrigin: false,
        xfwd: false,
      },
    },
  },
  preview: {
    port: 7300,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    // Vitest serves from `/`, so tests see the same `import.meta.env.BASE_URL` as the built app.
    env: { BASE_URL: CONSOLE_BASE_PATH },
    // Keep Node's process-wide Web Storage from shadowing jsdom's browser-scoped storage.
    execArgv:
      Number.parseInt(process.versions.node, 10) >= 25 ? ['--no-experimental-webstorage'] : [],
    setupFiles: ['./tests/setup.ts'],
    include: ['./tests/**/*.test.{ts,tsx}'],
    css: true,
    // Use threads pool instead of forks to avoid stack overflow issues with coverage
    pool: 'threads',
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
