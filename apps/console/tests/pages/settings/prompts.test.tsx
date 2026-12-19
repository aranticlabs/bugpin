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
};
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
