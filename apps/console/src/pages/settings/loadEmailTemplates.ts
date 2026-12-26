let retryUrl: string | undefined;

export async function loadEmailTemplates(): Promise<typeof import('./EmailTemplates')> {
  try {
    return retryUrl ? await import(/* @vite-ignore */ retryUrl) : await import('./EmailTemplates');
  } catch (error) {
    // Browsers cache failed module fetches. Vite preloads the chunk by its hashed name,
    // even in browsers that omit the URL from the import error. Retry only our sibling file.
    const directory = import.meta.url.slice(0, import.meta.url.lastIndexOf('/') + 1);
    for (const link of document.head.querySelectorAll<HTMLLinkElement>('link[as="script"]')) {
      if (!link.href.startsWith(directory)) continue;
      const file = link.href.slice(directory.length);
      if (/^EmailTemplates-[\w-]+\.js$/.test(file)) {
        retryUrl = `${directory}${file}?retry=${Date.now()}`;
        break;
      }
    }
    throw error;
  }
}
