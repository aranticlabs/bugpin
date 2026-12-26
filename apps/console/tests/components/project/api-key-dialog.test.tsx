import { expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';
import { ApiKeyDialog } from '../../../src/components/project/ProjectDialogs';

const { loadPdf, generateApiKeyPdf } = vi.hoisted(() => ({
  loadPdf: vi.fn(),
  generateApiKeyPdf: vi.fn<() => Promise<void>>(),
}));

vi.mock('../../../src/lib/generate-api-key-pdf', () => {
  loadPdf();
  return { generateApiKeyPdf };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

it('loads PDF export on demand and allows a failed download to be retried with the same key', async () => {
  const user = userEvent.setup();
  let fail!: () => void;
  generateApiKeyPdf
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error('PDF generation failed'));
        })
    )
    .mockResolvedValue(undefined);

  renderWithProviders(
    <ApiKeyDialog open onOpenChange={vi.fn()} projectName="Beta" apiKey="proj_beta_key" />
  );
  const download = screen.getByRole('button', { name: 'Download PDF' });
  expect(loadPdf).not.toHaveBeenCalled();

  await user.click(download);
  await waitFor(() => expect(generateApiKeyPdf).toHaveBeenCalledTimes(1));
  expect(download).toBeDisabled();
  await user.click(download);
  expect(generateApiKeyPdf).toHaveBeenCalledTimes(1);

  fail();
  await waitFor(() => expect(download).toBeEnabled());
  expect(toast.error).toHaveBeenCalledOnce();
  expect(screen.getByText('proj_beta_key')).toBeVisible();

  await user.click(download);
  await waitFor(() => expect(generateApiKeyPdf).toHaveBeenCalledTimes(2));
  expect(generateApiKeyPdf).toHaveBeenLastCalledWith(
    expect.objectContaining({
      apiKey: 'proj_beta_key',
      projectName: 'Beta',
      serverUrl: window.location.origin,
    })
  );
  expect(download).toBeEnabled();
  expect(loadPdf).toHaveBeenCalledOnce();
});

it('keeps the key after a failed PDF import and downloads on the next click', async () => {
  const user = userEvent.setup();
  vi.mocked(toast.error).mockClear();
  generateApiKeyPdf.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
  vi.doMock('../../../src/lib/generate-api-key-pdf', () => {
    throw new TypeError('Importing a module script failed.');
  });

  renderWithProviders(
    <ApiKeyDialog open onOpenChange={vi.fn()} projectName="Beta" apiKey="proj_beta_key" />
  );
  const download = screen.getByRole('button', { name: 'Download PDF' });
  await user.click(download);
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(download).toBeEnabled();
  expect(screen.getByText('proj_beta_key')).toBeVisible();
  expect(generateApiKeyPdf).not.toHaveBeenCalled();

  vi.doMock('../../../src/lib/generate-api-key-pdf', () => ({ generateApiKeyPdf }));
  await user.click(download);
  await waitFor(() => expect(generateApiKeyPdf).toHaveBeenCalledOnce());
  expect(toast.error).toHaveBeenCalledOnce();
});
