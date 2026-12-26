import { expect, it, vi } from 'vitest';
import { loadEmailTemplates } from '../../../src/pages/settings/loadEmailTemplates';

vi.mock('../../../src/pages/settings/EmailTemplates', () => {
  throw new TypeError('Importing a module script failed.');
});

it('retries the local preloaded chunk when the import error omits its URL', async () => {
  const chunk = new URL(
    '../../../src/pages/settings/EmailTemplates-build.js',
    String(import.meta.url)
  );
  const links = ['https://example.org/EmailTemplates-other.js', chunk.href].map((href) => {
    const link = document.createElement('link');
    link.setAttribute('as', 'script');
    link.rel = 'modulepreload';
    link.href = href;
    document.head.appendChild(link);
    return link;
  });
  try {
    await expect(loadEmailTemplates()).rejects.toThrow();
    // The production chunk doesn't exist in Vitest. Its missing-module error identifies the URL requested.
    await expect(loadEmailTemplates()).rejects.toThrow('EmailTemplates-build.js?retry=');
  } finally {
    links.forEach((link) => link.remove());
  }
});
