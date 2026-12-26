export function importApiKeyPdf(
  retryUrl?: string
): Promise<typeof import('./generate-api-key-pdf')> {
  return retryUrl ? import(/* @vite-ignore */ retryUrl) : import('./generate-api-key-pdf');
}
