import { expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { defaultCategorySettings, type CategorySettings } from '@shared/categories';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import { server } from '../../mocks/server';
import { PrioritiesChannels } from '../../../src/pages/settings/PrioritiesChannels';
import { CategoriesTab } from '../../../src/components/categories/CategoriesTab';
import { mockSettingsServer } from './settingsServer';
import { mockPrioritiesServer, mockChannelsServer } from './workflowServer';

it('opens Categories directly, duplicates a locked category and saves only categories', async () => {
  const user = userEvent.setup();
  const api = mockSettingsServer();
  mockPrioritiesServer();
  mockChannelsServer();
  let categories = defaultCategorySettings();
  api.onPut((body) => {
    categories = body.categories as CategorySettings;
  });
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories, lockedIds: ['bug-report'] })
    )
  );
  renderWithProviders(<PrioritiesChannels />, {
    initialEntries: ['/settings/priorities-channels?tab=categories'],
  });
  await user.click(await screen.findByRole('button', { name: 'Edit Bug Report' }));
  expect(screen.getByRole('combobox', { name: 'Form preset' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Public' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Duplicate Bug Report' }));
  const modal = within(await screen.findByRole('dialog'));
  expect(modal.getByRole('combobox', { name: 'Form preset' })).toBeEnabled();
  expect(modal.getByRole('combobox', { name: 'title' })).toBeDisabled();
  const input = modal.getByLabelText('Label');
  await user.clear(input);
  await user.type(input, 'Support');
  await user.click(modal.getByRole('switch', { name: 'Public' }));
  await user.click(modal.getByRole('switch', { name: 'Default category' }));
  await user.click(modal.getByRole('button', { name: 'Add' }));
  await user.click(screen.getByRole('button', { name: 'Archive Bug Report' }));
  await user.click(screen.getByRole('button', { name: 'Restore Bug Report' }));
  await user.click(screen.getByRole('tab', { name: 'Channels' }));
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(api.puts).toHaveLength(1));
  expect(Object.keys(api.puts[0]!)).toEqual(['categories']);
  expect(categories.defaultCategoryId).toMatch(/^support-/);
  expect(categories.categories[categories.categories.length - 1]).toMatchObject({
    label: 'Support',
    id: categories.defaultCategoryId,
    public: true,
    preset: 'bug-report',
  });
  expect(categories.categories[0]!.archived).toBeUndefined();
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
  );
});

it('copies inherited categories for editing and confirms reversion', async () => {
  const user = userEvent.setup();
  const categories = defaultCategorySettings();
  const path = '/api/v2/projects/one/categories';
  let isCustom = false;
  const response = () => HttpResponse.json({ categories, isCustom, lockedIds: [] });
  server.use(
    http.get(path, response),
    http.put(path, async ({ request }) => {
      expect(await request.json()).toEqual(categories);
      isCustom = true;
      return response();
    }),
    http.delete(path, () => {
      isCustom = false;
      return response();
    })
  );
  renderWithProviders(<CategoriesTab projectId="one" />);
  const toggle = await screen.findByRole('switch', { name: /custom categories/i });
  expect(screen.queryByRole('button', { name: 'Add Category' })).not.toBeInTheDocument();
  await user.click(toggle);
  await user.click(await screen.findByRole('button', { name: 'Add Category' }));
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(toggle);
  expect(screen.getByRole('alertdialog')).toHaveTextContent('archived');
  await user.click(screen.getByRole('button', { name: 'Use global categories' }));
  await waitFor(() => expect(toggle).not.toBeChecked());
});

it('re-adds a global category with its shared preset and trims translated fields on save', async () => {
  const user = userEvent.setup();
  const globalCategories = defaultCategorySettings();
  const categories = defaultCategorySettings();
  categories.categories.pop();
  const path = '/api/v2/projects/one/categories';
  let saved: CategorySettings | undefined;
  const response = () =>
    HttpResponse.json({
      categories: saved ?? categories,
      globalCategories,
      isCustom: true,
      lockedIds: ['question'],
    });
  server.use(
    http.get(path, response),
    http.put(path, async ({ request }) => {
      saved = (await request.json()) as CategorySettings;
      return response();
    })
  );
  renderWithProviders(<CategoriesTab projectId="one" />);
  await user.click(await screen.findByRole('button', { name: 'Add from global' }));
  await user.click(screen.getByRole('menuitem', { name: 'Question' }));
  expect(screen.queryByRole('button', { name: 'Add from global' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit Question' }));
  const modal = within(await screen.findByRole('dialog'));
  expect(modal.getByRole('combobox', { name: 'Form preset' })).toBeDisabled();
  await user.click(modal.getByRole('combobox', { name: 'Language' }));
  await user.click(screen.getByRole('option', { name: 'Deutsch' }));
  await user.type(modal.getByLabelText('Label'), '  Anfrage  ');
  await user.type(modal.getByLabelText('Short description'), '  ');
  await user.click(modal.getByRole('combobox', { name: 'Language' }));
  await user.click(screen.getByRole('option', { name: 'Français' }));
  await user.type(modal.getByLabelText('Label'), '   ');
  await user.click(modal.getByRole('button', { name: 'Apply' }));
  await user.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(saved).toBeDefined());
  expect(saved?.categories[4]).toEqual({
    ...globalCategories.categories[4],
    translations: { de: { label: 'Anfrage' } },
  });
});

it('offers only compatible missing defaults and preserves their IDs and preset locks', async () => {
  const user = userEvent.setup();
  const api = mockSettingsServer();
  const categories = defaultCategorySettings();
  const question = categories.categories.pop()!;
  categories.categories.pop();
  const builtinCategories = [...categories.categories, question];
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories, builtinCategories, lockedIds: ['question'] })
    )
  );
  renderWithProviders(<CategoriesTab />);
  await user.click(await screen.findByRole('button', { name: 'Add from defaults' }));
  expect(screen.getAllByRole('menuitem')).toHaveLength(1);
  await user.click(screen.getByRole('menuitem', { name: 'Question' }));
  expect(screen.queryByRole('button', { name: 'Add from defaults' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit Question' }));
  expect(screen.getByRole('combobox', { name: 'Form preset' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Public' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() =>
    expect(api.puts).toEqual([
      {
        categories: {
          categories: [...categories.categories, question],
          defaultCategoryId: 'bug-report',
        },
      },
    ])
  );
});
