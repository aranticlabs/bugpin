import { expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';
import { ApiKeyDialog } from '../../../src/components/project/ProjectDialogs';
import { importApiKeyPdf } from '../../../src/lib/import-api-key-pdf';

vi.mock('../../../src/lib/import-api-key-pdf', () => ({ importApiKeyPdf: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

it('keeps the key after failed PDF imports and retries only the local chunk on user request', async () => {
  const user = userEvent.setup();
  const generateApiKeyPdf = vi.fn().mockResolvedValue(undefined);
  const filename = 'generate-api-key-pdf-Ab_c-123.js';
  const load = vi
    .mocked(importApiKeyPdf)
    .mockRejectedValueOnce(new TypeError('Importing a module script failed.'))
    .mockRejectedValueOnce(
      new TypeError(
        `Failed to fetch dynamically imported module: https://other.example/assets/${filename}?old=1`
      )
    )
    .mockResolvedValue({ generateApiKeyPdf });

  renderWithProviders(
    <ApiKeyDialog open onOpenChange={vi.fn()} projectName="Beta" apiKey="proj_beta_key" />
  );
  const download = screen.getByRole('button', { name: 'Download PDF' });
  for (const attempt of [1, 2]) {
    await user.click(download);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(attempt));
    expect(download).toBeEnabled();
    expect(screen.getByText('proj_beta_key')).toBeVisible();
    expect(screen.getByText(/data-api-key="proj_beta_key"/)).toBeVisible();
    expect(load).toHaveBeenCalledTimes(attempt);
    expect(load).toHaveBeenLastCalledWith(undefined);
    expect(generateApiKeyPdf).not.toHaveBeenCalled();
  }

  await user.click(download);
  await waitFor(() => expect(generateApiKeyPdf).toHaveBeenCalledOnce());
  expect(load).toHaveBeenCalledTimes(3);
  const retry = new URL(load.mock.calls[2][0]!);
  expect(retry.origin).toBe(window.location.origin);
  expect(retry.pathname).toBe(`/${filename}`);
  expect(retry.search).toMatch(/^\?retry=\d+$/);
  expect(generateApiKeyPdf).toHaveBeenCalledWith(
    expect.objectContaining({ projectName: 'Beta', apiKey: 'proj_beta_key' })
  );
});
