import { expect, it } from 'bun:test';
import { build } from 'vite';
import catalogs from '../../src/i18n/catalogs';

it('preserves every translation in the hosted and npm bundles', async () => {
  const builds = await build({
    configFile: `${import.meta.dir}/../../vite.config.ts`,
    logLevel: 'error',
    build: {
      lib: { entry: 'src/i18n/catalogs.ts', name: 'Catalogs' },
      write: false,
    },
  });
  const formats = [];
  for (const result of Array.isArray(builds) ? builds : [builds]) {
    if (!('output' in result)) throw new Error('Missing catalog bundle');
    const { code, fileName } = result.output[0];
    formats.push(fileName);
    // Expose each library format's default export without writing to dist.
    const source =
      fileName === 'widget.js'
        ? `${code}\nexport default Catalogs;`
        : fileName === 'widget.cjs.js'
          ? `const module = {};\n${code}\nexport default module.exports;`
          : code;
    const bundled = await import(
      `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
    );
    expect(bundled.default).toEqual(catalogs);
  }
  expect(formats.sort()).toEqual(['widget.cjs.js', 'widget.esm.js', 'widget.js']);
}, 15000);
