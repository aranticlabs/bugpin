import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, userEvent } from '../../utils';
import {
  deferredProjectTab,
  projectTabRetryUrl,
} from '../../../src/pages/workspace/deferredProjectTab';

afterEach(() => {
  vi.restoreAllMocks();
});

it('retries a rejected import without resetting a sibling draft and reuses the recovered panel', async () => {
  const user = userEvent.setup();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const load = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Importing a module script failed.'))
    .mockResolvedValue({
      ProjectWorkflow: ({ projectId }: { projectId: string }) => <p>Workflow for {projectId}</p>,
    });
  const Workflow = deferredProjectTab('ProjectWorkflow', load);
  const { rerender } = render(
    <>
      <input aria-label="Draft" />
      <Workflow projectId="one" />
    </>
  );

  await user.type(screen.getByLabelText('Draft'), 'Edit');
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Workflow for one')).toBeVisible();
  expect(screen.getByLabelText('Draft')).toHaveValue('Edit');

  rerender(null);
  rerender(<Workflow projectId="two" />);
  expect(screen.getByText('Workflow for two')).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});

it('uses only the matching local preload and changes the URL on each retry', () => {
  const path = '../../../src/pages/workspace/ProjectWorkflow-A_bc123.js';
  const asset = new URL(path, import.meta.url).href;
  const links = [
    'https://example.org/ProjectWorkflow-A_bc123.js',
    asset + '?other',
    asset.replace('ProjectWorkflow', 'ProjectWidgetTab'),
    asset,
  ].map((href) => {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = href;
    return link;
  });
  document.head.append(...links);
  try {
    expect(projectTabRetryUrl('ProjectWorkflow', 1)).toBe(asset + '?retry=1');
    expect(projectTabRetryUrl('ProjectWorkflow', 2)).toBe(asset + '?retry=2');
    expect(projectTabRetryUrl('ProjectIntegrationsTab', 1)).toBeUndefined();
  } finally {
    links.forEach((link) => link.remove());
  }
});

it('waits for retry before fetching a cold tab when the browser is offline', async () => {
  const user = userEvent.setup();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const load = vi.fn().mockResolvedValue({ ProjectWorkflow: () => <p>Workflow ready</p> });
  const Workflow = deferredProjectTab('ProjectWorkflow', load);
  render(<Workflow projectId="one" />);

  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(load).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await user.click(retry);
  expect(await screen.findByText('Workflow ready')).toBeVisible();
  expect(load).toHaveBeenCalledTimes(1);
});

it('keeps the reload fallback when a stylesheet fails to preload', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const load = vi.fn().mockRejectedValue(new Error('Unable to preload CSS for WorkflowEditor.css'));
  const Workflow = deferredProjectTab('ProjectWorkflow', load);
  render(<Workflow projectId="one" />);

  expect(await screen.findByRole('button', { name: 'Reload page' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(1);
});
