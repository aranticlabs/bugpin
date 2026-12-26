import { afterEach, expect, it, vi } from 'vitest';
import { retryableImport } from '../../src/lib/retryableImport';

const testUrl: string = import.meta.url;
const chunk = new URL('../../src/lib/Editor-Ab_c-123.js', testUrl).href;
const webkitMessage = 'Importing a module script failed.';

function preload(href: string, attributes: Record<string, string> = { rel: 'modulepreload' }) {
  const link = document.createElement('link');
  for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
  link.href = href;
  document.head.append(link);
}

/** Fails the first import with this error, then reports how the second one was made. */
async function retryAfter(error: Error) {
  const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(error);
  load.mockResolvedValue('loaded again');
  const loadEditor = retryableImport('Editor', load);
  await expect(loadEditor()).rejects.toBe(error);
  // The built chunk does not exist here, so importing it fails with the requested URL.
  return loadEditor().catch((reason: unknown) => String(reason));
}

afterEach(() => {
  document.head.querySelectorAll('link').forEach((link) => link.remove());
});

it('requests the chunk named in the error under a new URL', async () => {
  const message = `Failed to fetch dynamically imported module: ${chunk}`;
  expect(await retryAfter(new TypeError(message))).toMatch(
    /\/src\/lib\/Editor-Ab_c-123\.js\?retry=\d+/
  );
  expect(await retryAfter(new TypeError(`${message}?retry=1`))).toMatch(
    /\/src\/lib\/Editor-Ab_c-123\.js\?retry=\d{2,}/
  );
});

it('requests only a file beside this module when the error names another origin', async () => {
  const result = await retryAfter(
    new TypeError('Failed to fetch: https://other.example/assets/Editor-Ab_c-123.js')
  );
  expect(result).toMatch(/\/src\/lib\/Editor-Ab_c-123\.js\?retry=\d+/);
  expect(result).not.toContain('other.example');
});

it.each<Record<string, string>>([{ rel: 'modulepreload' }, { rel: 'preload', as: 'script' }])(
  'finds the chunk through its $rel link when WebKit omits the URL',
  async (attributes) => {
    preload('https://other.example/assets/Editor-foreign.js', attributes);
    preload(`${chunk}.map`, attributes);
    preload(chunk.replace('Editor-', 'EditorToolbar-'), attributes);
    preload(chunk, attributes);
    expect(await retryAfter(new TypeError(webkitMessage))).toMatch(
      /\/src\/lib\/Editor-Ab_c-123\.js\?retry=\d+/
    );
  }
);

it('repeats the original import when the chunk is unknown or its styles failed', async () => {
  expect(await retryAfter(new TypeError(webkitMessage))).toBe('loaded again');
  preload(chunk);
  expect(await retryAfter(new Error('Unable to preload CSS for /assets/Editor.css'))).toBe(
    'loaded again'
  );
});
