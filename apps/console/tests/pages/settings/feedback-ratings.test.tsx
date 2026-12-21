import { defaultCategorySettings } from '@shared/categories';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_INVITATION_TIMING, type Invitation } from '@shared/widget-invitations';
import { InvitationEditor as Editor } from '../../../src/components/widget/InvitationEditor';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';

function InvitationEditor(props: React.ComponentProps<typeof Editor>) {
  const [value, setValue] = useState(props.value);
  return (
    <Editor
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        props.onChange(next);
      }}
    />
  );
}
const category = {
  ...defaultCategorySettings().categories[3],
  id: 'rating',
  preset: 'rating',
  public: true,
  label: 'Product rating',
  destination: 'feedback',
} as const;
const invitation: Invitation = {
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
  timing: DEFAULT_INVITATION_TIMING,
  invitations: [invitation, { ...invitation, id: 'delivery', name: 'Delivery' }],
};

it('keeps new invitations disabled and supplies a stable ID', async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      value={{ ...global, invitations: [] }}
      categories={[category]}
      onChange={save}
    />
  );
  expect(screen.getByRole('heading', { name: 'Ask visitors directly' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Add invitation' }));
  expect(screen.getByRole('dialog', { name: 'Add invitation' })).toBeVisible();
  await user.click(screen.getByText('Translations and invitation ID'));
  expect(screen.getByLabelText('Invitation ID')).toBeVisible();
  await user.type(screen.getByLabelText('Name'), 'Checkout');
  await user.type(screen.getByLabelText('Question'), 'How was checkout?');
  expect(screen.getByRole('switch', { name: 'Enabled' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      ...global,
      invitations: [{ ...invitation, mode: 'developer', enabled: false }],
    })
  );
});

it('keeps ineligible invitations unavailable and hides invalid choices', () => {
  renderWithProviders(
    <InvitationEditor
      value={global}
      categories={[
        { ...category, archived: true },
        { ...category, public: false },
        { ...category, preset: 'custom' },
      ]}
      onChange={vi.fn()}
    />
  );
  expect(screen.getAllByText('Unavailable')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Add invitation' })).toBeNull();
});

it('separates written invitations from automatic ratings and generates usable site calls', async () => {
  const user = userEvent.setup();
  const feedback = { ...defaultCategorySettings().categories[2], public: true };
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      categories={[feedback]}
      value={{ ...global, invitations: [] }}
      onChange={save}
    />
  );
  expect(screen.queryByRole('switch', { name: 'Ask for a rating automatically' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Add invitation' }));
  expect(screen.queryByLabelText('Activation')).toBeNull();
  await user.type(screen.getByLabelText('Name'), 'Checkout');
  await user.type(screen.getByLabelText('Question'), 'How was checkout?');
  await user.click(screen.getByRole('switch', { name: 'Enabled' }));
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(screen.getByText('Trigger from your site'));
  expect(screen.getByText('BugPin.showFeedbackInvitation({ id: "checkout" })')).toBeVisible();
  expect(screen.getByText('BugPin.open({ category: "feedback" })')).toBeVisible();
  expect(save).toHaveBeenCalledOnce();
});

it('edits the initial delay independently and lets a visitor see a sample before activation', async () => {
  const user = userEvent.setup();
  const preview = vi.fn();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      categories={[category]}
      value={{ ...global, invitations: [] }}
      onChange={save}
      onPreview={preview}
    />
  );
  await user.click(screen.getByRole('button', { name: 'Preview now' }));
  expect(preview).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  const toggle = screen.getByRole('switch', { name: 'Ask for a rating automatically' });
  await user.click(toggle);
  expect(toggle).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  await user.type(screen.getByLabelText('Days after first visit'), '0');
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.getByText(/beside the launcher on the first visit/)).toBeVisible();
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      timing: global.timing,
      invitations: [
        expect.objectContaining({ enabled: true, mode: 'automatic', timing: { initialDays: 0 } }),
      ],
    })
  );
});

it('uses fresh automatic rating IDs across profiles and preserves them on edits', async () => {
  const user = userEvent.setup();
  const ids: string[] = [];
  const previewIds: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { unmount } = renderWithProviders(
      <InvitationEditor
        categories={[category]}
        value={{ ...global, invitations: [] }}
        onPreview={(item) => previewIds.push(item.id)}
        onChange={(next) => ids.push(next.invitations[0].id)}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Preview now' }));
    const toggle = screen.getByRole('switch', { name: 'Ask for a rating automatically' });
    await user.click(toggle);
    await user.click(toggle);
    unmount();
  }
  expect(previewIds).toEqual([ids[0], ids[2]]);
  expect(ids[0]).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  expect(ids[0]).not.toBe(ids[2]);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[3]).toBe(ids[2]);
});
