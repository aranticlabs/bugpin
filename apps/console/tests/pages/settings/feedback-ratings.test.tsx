import { mockSettingsServer } from './settingsServer';
import { defaultCategorySettings } from '@shared/categories';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server';
import { FeedbackRatings } from '../../../src/pages/widget/FeedbackRatings';
import { expect, it, vi } from 'vitest';
import { DEFAULT_INVITATION_TIMING, type Invitation } from '@shared/widget-invitations';
import { InvitationEditor } from '../../../src/components/widget/InvitationEditor';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';

const category = {
  ...defaultCategorySettings().categories[3],
  id: 'rating',
  preset: 'rating',
  public: true,
  label: 'Product rating',
  destination: 'reports',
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

it('warns about Reports, keeps new invitations disabled and supplies a stable ID', async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      global={{ ...global, invitations: [] }}
      categories={[category]}
      onSave={save}
    />
  );
  expect(screen.getByRole('heading', { name: 'Ask visitors directly' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Add invitation' }));
  expect(screen.getByRole('dialog', { name: 'Add invitation' })).toBeVisible();
  await user.click(screen.getByText('Translations and invitation ID'));
  expect(screen.getByLabelText('Invitation ID')).toBeVisible();
  await user.type(screen.getByLabelText('Name'), 'Checkout');
  await user.type(screen.getByLabelText('Question'), 'How was checkout?');
  expect(screen.getByText(/will enter Reports/)).toBeVisible();
  expect(screen.getByRole('switch', { name: 'Enabled' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(await screen.findByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      ...global,
      invitations: [{ ...invitation, mode: 'developer', enabled: false }],
    })
  );
});

it('disables one inherited invitation without losing activation mode or copying its siblings', async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      global={global}
      project={{ invitations: [] }}
      categories={[category]}
      onSave={save}
    />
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
    expect(save).toHaveBeenCalledWith({ invitations: [{ ...invitation, enabled: false }] })
  );
});

it('keeps ineligible invitations unavailable and hides invalid choices', () => {
  renderWithProviders(
    <InvitationEditor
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
  expect(screen.queryByRole('button', { name: 'Add invitation' })).toBeNull();
});

it.each([undefined, 'project-1'])(
  'loads eligible categories and saves the correct scope for %s',
  async (projectId) => {
    const path = projectId ? '/api/v2/widget-invitations/project-1' : '/api/v2/widget-invitations';
    const catPath = projectId
      ? '/api/v2/projects/project-1/categories'
      : '/api/v2/settings/categories';
    const bundle = { global, project: projectId ? { invitations: [] } : undefined };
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
    renderWithProviders(<FeedbackRatings projectId={projectId} />);
    await user.click(await screen.findByRole('switch', { name: 'Enable Checkout' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const disabled = { ...invitation, enabled: false };
    await waitFor(() =>
      expect(writes).toEqual([
        projectId
          ? { invitations: [disabled] }
          : { ...global, invitations: [disabled, global.invitations[1]] },
      ])
    );
  }
);

it.each([false, true])(
  'removes only invitations owned by the active scope (project = %s)',
  async (isProject) => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    const local = { ...invitation, id: 'local', name: 'Local' };
    const project = isProject
      ? { invitations: [local], order: ['local', 'delivery', 'checkout'] }
      : undefined;
    renderWithProviders(
      <InvitationEditor global={global} project={project} categories={[category]} onSave={save} />
    );
    if (isProject) expect(screen.queryByRole('button', { name: 'Remove Checkout' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: isProject ? 'Remove Local' : 'Remove Checkout' })
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        isProject
          ? { invitations: [], order: ['delivery', 'checkout'] }
          : { ...global, invitations: [global.invitations[1]] }
      )
    );
  }
);

it('turns on both forms, tests them without submitting, then saves only category visibility', async () => {
  const user = userEvent.setup();
  const saved = defaultCategorySettings();
  const api = mockSettingsServer({ categories: saved });
  let current = saved;
  api.onPut((body) => {
    current = body.categories as typeof saved;
  });
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories: current, lockedIds: [] })
    ),
    http.get('/api/v2/widget-invitations', () =>
      HttpResponse.json({ global: { ...global, invitations: [] } })
    )
  );
  renderWithProviders(<FeedbackRatings />);
  const toggle = await screen.findByRole('switch', { name: 'General Feedback' });
  expect(toggle).not.toBeChecked();
  expect(screen.queryByRole('button', { name: 'Add invitation' })).toBeNull();
  expect(screen.queryByLabelText('First invitation')).toBeNull();
  await user.click(toggle);
  await user.click(await screen.findByRole('button', { name: 'General Feedback' }));
  expect(screen.getByRole('button', { name: 'Test submission' })).toBeDisabled();
  await user.type(screen.getByLabelText(/Message/), 'Easy to use');
  await user.click(screen.getByRole('button', { name: 'Test submission' }));
  expect(screen.getByRole('status')).toHaveTextContent('would go to Feedback');
  await user.click(screen.getByRole('switch', { name: 'Product Rating' }));
  await user.click(screen.getByRole('button', { name: 'Preview now' }));
  expect(screen.getByText('How would you rate your experience?')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Test submission' })).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: '4 stars' }));
  await user.click(screen.getByRole('button', { name: 'Test submission' }));
  expect(screen.getByRole('status')).toHaveTextContent('Feedback → Ratings');
  expect(api.puts).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Start over' }));
  await user.click(screen.getByRole('button', { name: 'Product Rating' }));
  expect(screen.getByRole('radio', { name: '4 stars' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(api.puts).toEqual([
      {
        categories: {
          ...saved,
          categories: saved.categories.map((item) =>
            item.preset === 'rating' || item.preset === 'feedback'
              ? { ...item, public: true }
              : item
          ),
        },
      },
    ])
  );
});

it('keeps global categories intact when enabling forms and automatic ratings for one project', async () => {
  const user = userEvent.setup();
  const categories = defaultCategorySettings();
  const writes: string[] = [];
  const path = '/api/v2/projects/one/categories';
  const invites = '/api/v2/widget-invitations/one';
  const bundle = { global: { ...global, invitations: [] }, project: { invitations: [] } };
  server.use(
    http.get(path, () => HttpResponse.json({ categories, isCustom: false })),
    http.get(invites, () => HttpResponse.json(bundle)),
    http.put(path, async ({ request }) => {
      const next = (await request.json()) as typeof categories;
      writes.push('categories');
      expect(next.categories[3].public).toBe(true);
      return HttpResponse.json({ categories: next, isCustom: true });
    }),
    http.put(invites, async ({ request }) => {
      const project = await request.json();
      writes.push('invitations');
      expect(project).toMatchObject({
        invitations: [{ enabled: true, mode: 'automatic', categoryId: 'rating' }],
      });
      return HttpResponse.json({ ...bundle, project });
    })
  );
  renderWithProviders(<FeedbackRatings projectId="one" />);
  await user.click(await screen.findByRole('button', { name: 'Customize for this project' }));
  expect(screen.getByRole('link', { name: 'Manage fields and destinations' })).toHaveAttribute(
    'href',
    '/projects/one?tab=priorities-channels&section=categories'
  );
  await user.click(screen.getByRole('switch', { name: 'Product Rating' }));
  await user.click(await screen.findByRole('switch', { name: 'Ask for a rating automatically' }));
  expect(writes).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(writes).toEqual(['categories', 'invitations']));
});

it('keeps the default public and explains a custom destination', async () => {
  const settings = defaultCategorySettings();
  settings.categories[3] = { ...category };
  settings.defaultCategoryId = 'rating';
  server.use(
    http.get('/api/v2/settings/categories', () => HttpResponse.json({ categories: settings })),
    http.get('/api/v2/widget-invitations', () => HttpResponse.json({ global }))
  );
  renderWithProviders(<FeedbackRatings />);
  expect(await screen.findByRole('link', { name: 'Change default to turn off' })).toHaveAttribute(
    'href',
    '/settings/priorities-channels?tab=categories'
  );
  expect(screen.getByText(/Goes to Reports/)).toBeVisible();
  expect(screen.queryByRole('switch', { name: category.label })).toBeNull();
});

it('separates written invitations from automatic ratings and generates usable site calls', async () => {
  const user = userEvent.setup();
  const feedback = { ...defaultCategorySettings().categories[2], public: true };
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      categories={[feedback]}
      global={{ ...global, invitations: [] }}
      onSave={save}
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
  expect(save).not.toHaveBeenCalled();
});

it('edits the initial delay independently and lets a visitor see a sample before activation', async () => {
  const user = userEvent.setup();
  const preview = vi.fn();
  const save = vi.fn(async () => {});
  renderWithProviders(
    <InvitationEditor
      categories={[category]}
      global={{ ...global, invitations: [] }}
      onSave={save}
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
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      timing: global.timing,
      invitations: [
        expect.objectContaining({ enabled: true, mode: 'automatic', timing: { initialDays: 0 } }),
      ],
    })
  );
});
