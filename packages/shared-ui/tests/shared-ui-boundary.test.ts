import { expect, it } from 'bun:test';
import { fileURLToPath } from 'node:url';

it('bundles shared presentation for browsers without staff or drag-and-drop modules', async () => {
  const directory = fileURLToPath(new URL('../src/', import.meta.url));
  const modules = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(directory)].filter(
    (file) => !/(?:^|\/)(?:tests|__tests__|dist|node_modules)\/|\.(?:test|spec)\.tsx?$/.test(file)
  );
  const result = await Bun.build({
    entrypoints: modules.map((file) => `${directory}${file}`),
    tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
    target: 'browser',
    metafile: true,
  });

  expect(result.success).toBe(true);
  expect(result.logs).toEqual([]);
  const graph = (
    typeof result.metafile === 'string' ? JSON.parse(result.metafile) : result.metafile
  ) as { inputs: Record<string, unknown> };
  const forbidden = Object.keys(graph.inputs).filter((file) =>
    /(?:apps\/(?:console|core)\/|@dnd-kit\/)/.test(file)
  );
  expect(forbidden).toEqual([]);
});
