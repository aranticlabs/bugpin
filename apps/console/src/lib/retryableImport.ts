// Vite rewrites `new URL(…, import.meta.url)` as an asset reference, so keep the two apart.
const moduleUrl: string = import.meta.url;

/**
 * Finds the built file for a chunk beside this module and gives it a new URL. Vite writes every
 * chunk to the same directory, so a URL that points anywhere else is ignored.
 */
function findRetryUrl(name: string, message: string): string | undefined {
  const chunk = new RegExp(`/(${name}-[\\w-]+\\.js)(?=[?#]|$)`);
  // Chromium and Firefox name the file in the error. WebKit does not, so fall back to the
  // preload that Vite adds before it imports a chunk with dependencies.
  let file = message.match(chunk)?.[1];
  if (!file) {
    const preloads = document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="modulepreload"], link[rel="preload"][as="script"]'
    );
    for (const { href } of preloads) {
      const candidate = href.match(chunk)?.[1];
      if (candidate && new URL(candidate, moduleUrl).href === href) {
        file = candidate;
        break;
      }
    }
  }
  return file && new URL(`${file}?retry=${Date.now()}`, moduleUrl).href;
}

/**
 * Wraps a dynamic import so that calling it again after a failed download can succeed.
 * Browsers can cache a failed module fetch until the page reloads, so repeating the same import
 * fails without a request. After a failure, the next call requests the file under a new URL.
 * `name` is the imported file's name without its extension.
 */
export function retryableImport<T>(name: string, load: () => Promise<T>): () => Promise<T> {
  let retryUrl: string | undefined;
  return async () => {
    try {
      if (!retryUrl) return await load();
      const loaded: T = await import(/* @vite-ignore */ retryUrl);
      return loaded;
    } catch (error) {
      // A failed module fetch is a TypeError. A stylesheet that fails to preload is not, and
      // importing the file directly would then skip its styles.
      retryUrl = error instanceof TypeError ? findRetryUrl(name, error.message) : undefined;
      throw error;
    }
  };
}
