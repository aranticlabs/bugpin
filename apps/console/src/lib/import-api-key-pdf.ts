export function importApiKeyPdf(
  retryUrl?: string
): Promise<typeof import('./generate-api-key-pdf')> {
  return retryUrl ? import(/* @vite-ignore */ retryUrl) : import('./generate-api-key-pdf');
}

export function getPdfRetryUrl(message: string, importer: string): string | undefined {
  const chunk = /\/(generate-api-key-pdf-[\w-]+\.js)(?=[?#]|$)/;
  let file = message.match(chunk)?.[1];

  // WebKit can cache a failed import without naming the module in its error.
  // Only accept Vite's preload if it exactly matches a sibling PDF chunk.
  if (!file) {
    for (const link of document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="modulepreload"]'
    )) {
      const name = link.href.match(chunk)?.[1];
      if (name && new URL(name, importer).href === link.href) {
        file = name;
        break;
      }
    }
  }

  return file ? new URL(`${file}?retry=${Date.now()}`, importer).href : undefined;
}
