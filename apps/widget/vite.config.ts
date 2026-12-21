import { defineConfig, normalizePath, runnerImport, type Plugin } from 'vite';
import type catalogs from './src/i18n/catalogs.ts';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

const alias = { '@shared': path.resolve(import.meta.dirname, '../../packages/shared/src') };

// Ship the translation keys once. Read the typed catalogs on each rebuild so watch
// mode picks up edits, even when a translator reorders entries in one language.
function compactCatalogs(): Plugin {
  const entry = normalizePath(path.resolve(import.meta.dirname, 'src/i18n/catalogs.ts'));
  return {
    name: 'bugpin-compact-catalogs',
    apply: 'build',
    async load(id) {
      if (id !== entry) return;
      const { module, dependencies } = await runnerImport<{ default: typeof catalogs }>(id, {
        resolve: { alias },
      });
      for (const file of dependencies) this.addWatchFile(file);
      const keys = Object.keys(module.default.en) as (keyof typeof catalogs.en)[];
      const rows = Object.entries(module.default).map(([locale, catalog]) => [
        locale,
        keys.map((key) => catalog[key]),
      ]);
      return `
        const keys = ${JSON.stringify(keys)};
        export default Object.fromEntries(${JSON.stringify(rows)}.map(([locale, values]) => [
          locale, Object.fromEntries(keys.map((key, index) => [key, values[index]]))
        ]));
      `;
    },
  };
}

// Each icon has a fixed list of SVG children. Their keys only need to be unique
// among siblings, so use stable indices in place of the generated hashes.
function compactIconKeys(): Plugin {
  return {
    name: 'bugpin-compact-icon-keys',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/lucide-preact/dist/esm/icons/')) return;
      let index = 0;
      return code.replace(/key: "[a-z0-9]+"/g, () => 'key: ' + index++);
    },
  };
}

export default defineConfig({
  plugins: [preact(), tailwindcss(), compactCatalogs(), compactIconKeys()],
  root: '.',
  resolve: { alias },
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'BugPin',
      fileName: (format) => {
        if (format === 'iife') return 'widget.js';
        if (format === 'es') return 'widget.esm.js';
        return 'widget.cjs.js';
      },
      formats: ['iife', 'es', 'cjs'],
    },
    outDir: 'dist',
    emptyOutDir: true,
    minify: 'oxc',
    cssCodeSplit: false,
    sourcemap: false,
  },
});
