import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server';
import { Prompts } from '../../../src/pages/widget/Prompts';
import { expect, it, vi } from 'vitest';
import { DEFAULT_PROMPT_TIMING, type Prompt } from '@shared/prompts';
import { PromptEditor } from '../../../src/components/widget/PromptEditor';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';

const category = {
  id: 'rating',
  preset: 'rating',
  public: true,
  label: 'Product rating',
  destination: 'reports',
} as const;
const prompt: Prompt = {
  id: 'checkout',
  categoryId: 'rating',
  name: 'Checkout',
  mode: 'automatic',
  enabled: true,
  maybeLater: true,
  neverAsk: true,
  question: { en: 'How was checkout?' },
};
const global = {
  timing: DEFAULT_PROMPT_TIMING,
  prompts: [prompt, { ...prompt, id: 'delivery', name: 'Delivery' }],
};

it('warns about Reports, keeps new prompts disabled and supplies a stable ID', async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <PromptEditor global={{ ...global, prompts: [] }} categories={[category]} onSave={save} />
  );
  await user.click(screen.getByRole('button', { name: 'Add prompt' }));
  await user.type(screen.getByLabelText('Name'), 'Checkout');
  await user.type(screen.getByLabelText('Question'), 'How was checkout?');
  expect(screen.getByText(/will enter Reports/)).toBeVisible();
  expect(screen.getByRole('switch', { name: 'Enabled' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(await screen.findByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      ...global,
      prompts: [{ ...prompt, mode: 'developer', enabled: false }],
    })
  );
});

it('disables one inherited prompt without losing activation mode or copying its siblings', async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <PromptEditor global={global} project={{ prompts: [] }} categories={[category]} onSave={save} />
  );
  expect(screen.getByRole('button', { name: 'Reorder Checkout' })).toBeEnabled();
  await user.click(screen.getByRole('switch', { name: 'Enable Checkout' }));
  expect(screen.getByText('Overridden')).toBeVisible();
  expect(screen.getByText('Inherited')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Revert' }));
  expect(screen.getAllByText('Inherited')).toHaveLength(2);
  await user.click(screen.getByRole('switch', { name: 'Enable Checkout' }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ prompts: [{ ...prompt, enabled: false }] })
  );
});

it('keeps ineligible prompts unavailable and hides invalid choices', () => {
  renderWithProviders(
    <PromptEditor
      global={global}
      categories={[
        { ...category, archived: true },
        { ...category, public: false },
        { ...category, preset: 'custom' },
      ]}
      onSave={vi.fn()}
    />
  );
  expect(screen.getAllByText('Unavailable')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Add prompt' })).toBeDisabled();
});

it.each([undefined, 'project-1'])(
  'loads eligible categories and saves the correct scope for %s',
  async (projectId) => {
    const path = projectId ? '/api/v2/prompts/project-1' : '/api/v2/prompts';
    const catPath = projectId
      ? '/api/v2/projects/project-1/categories'
      : '/api/v2/settings/categories';
    const bundle = { global, project: projectId ? { prompts: [] } : undefined };
    const writes: unknown[] = [];
    server.use(
      http.get(path, () => HttpResponse.json(bundle)),
      http.get(catPath, () => HttpResponse.json({ categories: { categories: [category] } })),
      http.put(path, async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(bundle);
      })
    );
    const user = userEvent.setup();
    renderWithProviders(<Prompts projectId={projectId} />);
    await user.click(await screen.findByRole('switch', { name: 'Enable Checkout' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const disabled = { ...prompt, enabled: false };
    await waitFor(() =>
      expect(writes).toEqual([
        projectId ? { prompts: [disabled] } : { ...global, prompts: [disabled, global.prompts[1]] },
      ])
    );
  }
);

it.each([false, true])(
  'removes only prompts owned by the active scope (project = %s)',
  async (isProject) => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    const local = { ...prompt, id: 'local', name: 'Local' };
    const project = isProject
      ? { prompts: [local], order: ['local', 'delivery', 'checkout'] }
      : undefined;
    renderWithProviders(
      <PromptEditor global={global} project={project} categories={[category]} onSave={save} />
    );
    if (isProject) expect(screen.queryByRole('button', { name: 'Remove Checkout' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: isProject ? 'Remove Local' : 'Remove Checkout' })
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        isProject
          ? { prompts: [], order: ['delivery', 'checkout'] }
          : { ...global, prompts: [global.prompts[1]] }
      )
    );
  }
);
