import { expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import {
  categoryForm,
  toCategoryCatalog,
  type CatalogCategory,
  type CategoryCatalog,
} from '@shared/categories';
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
  let categories = toCategoryCatalog();
  api.onPut((body) => {
    categories = body.categories as CategoryCatalog;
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
  expect(screen.getByRole('switch', { name: 'Show in Reporter Portal' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Duplicate Bug Report' }));
  const modal = within(await screen.findByRole('dialog'));
  expect(modal.getByRole('combobox', { name: 'Form preset' })).toBeEnabled();
  expect(modal.getByRole('combobox', { name: 'Destination' })).toBeDisabled();
  expect(modal.getByRole('combobox', { name: 'title' })).toBeDisabled();
  const input = modal.getByLabelText('Label');
  await user.clear(input);
  await user.type(input, 'Support');
  await user.click(modal.getByRole('switch', { name: 'Show in Reporter Portal' }));
  await user.click(modal.getByRole('switch', { name: 'Default portal category' }));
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
    portalVisible: true,
    preset: 'bug-report',
  });
  for (const category of categories.categories) expect(category).not.toHaveProperty('public');
  expect(categories.categories[0]!.archived).toBeUndefined();
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
  );
});

it('copies inherited categories for editing and confirms reversion', async () => {
  const user = userEvent.setup();
  const categories = toCategoryCatalog();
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
  const { queryClient } = renderWithProviders(<CategoriesTab projectId="one" />);
  queryClient.setQueryDefaults(['widget-profiles'], { gcTime: Infinity });
  queryClient.setQueryData(['widget-profiles'], []);
  const toggle = await screen.findByRole('switch', { name: /custom categories/i });
  expect(screen.queryByRole('button', { name: 'Add Category' })).not.toBeInTheDocument();
  await user.click(toggle);
  await user.click(await screen.findByRole('button', { name: 'Add Category' }));
  expect(queryClient.getQueryState(['widget-profiles'])?.isInvalidated).toBe(true);
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(toggle);
  expect(screen.getByRole('alertdialog')).toHaveTextContent('archived');
  await user.click(screen.getByRole('button', { name: 'Use global categories' }));
  await waitFor(() => expect(toggle).not.toBeChecked());
});

it('re-adds a global category with its shared preset and trims translated fields on save', async () => {
  const user = userEvent.setup();
  const globalCategories = toCategoryCatalog();
  const support: CatalogCategory = {
    id: 'support',
    label: 'Support',
    description: 'Ask for help.',
    icon: 'message',
    color: 'sky',
    portalVisible: false,
    preset: 'custom',
    destination: 'reports',
    ...categoryForm('custom'),
  };
  globalCategories.categories.push(support);
  const categories = toCategoryCatalog();
  const path = '/api/v2/projects/one/categories';
  let saved: CategoryCatalog | undefined;
  const response = () =>
    HttpResponse.json({
      categories: saved ?? categories,
      globalCategories,
      isCustom: true,
      lockedIds: [support.id],
    });
  server.use(
    http.get(path, response),
    http.put(path, async ({ request }) => {
      saved = (await request.json()) as CategoryCatalog;
      return response();
    })
  );
  renderWithProviders(<CategoriesTab projectId="one" />);
  await user.click(await screen.findByRole('button', { name: 'Add from global' }));
  await user.click(screen.getByRole('menuitem', { name: support.label }));
  expect(screen.queryByRole('button', { name: 'Add from global' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit Support' }));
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
  expect(saved?.categories.slice(-1)[0]).toEqual({
    ...support,
    translations: { de: { label: 'Anfrage' } },
  });
});

it('offers only compatible missing defaults and preserves their IDs and preset locks', async () => {
  const user = userEvent.setup();
  const api = mockSettingsServer();
  const categories = toCategoryCatalog();
  const rating = categories.categories.find((item) => item.id === 'rating')!;
  const builtinCategories = categories.categories.filter((item) => item.id !== 'feedback');
  categories.categories = builtinCategories.filter((item) => item.id !== rating.id);
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories, builtinCategories, lockedIds: [rating.id] })
    )
  );
  renderWithProviders(<CategoriesTab />);
  await user.click(await screen.findByRole('button', { name: 'Add from defaults' }));
  expect(screen.getAllByRole('menuitem')).toHaveLength(1);
  await user.click(screen.getByRole('menuitem', { name: rating.label }));
  expect(screen.queryByRole('button', { name: 'Add from defaults' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit Product Rating' }));
  expect(screen.getByRole('combobox', { name: 'Form preset' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Show in Reporter Portal' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() =>
    expect(api.puts).toEqual([
      {
        categories: {
          categories: [...categories.categories, rating],
          defaultCategoryId: 'bug-report',
        },
      },
    ])
  );
});

it('binds destinations to built-in presets and locks an unused custom category after creation', async () => {
  const user = userEvent.setup();
  const api = mockSettingsServer();
  const categories = toCategoryCatalog();
  server.use(
    http.get('/api/v2/settings/categories', () => HttpResponse.json({ categories, lockedIds: [] }))
  );
  renderWithProviders(<CategoriesTab />);
  await user.click(await screen.findByRole('button', { name: 'Add Category' }));
  const destination = screen.getByRole('combobox', { name: 'Destination' });
  const preset = screen.getByRole('combobox', { name: 'Form preset' });
  expect(destination).toBeEnabled();
  await user.click(preset);
  expect(screen.queryByRole('option', { name: 'Question' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: 'Rating' }));
  expect(destination).toBeDisabled();
  expect(destination).toHaveTextContent('Feedback');
  const media = screen.getByRole('combobox', { name: 'media' });
  expect(media).toHaveTextContent('Hidden');
  expect(media).toBeDisabled();
  await user.click(preset);
  await user.click(screen.getByRole('option', { name: 'Feature Request' }));
  expect(destination).toBeDisabled();
  expect(destination).toHaveTextContent('Reports');
  await user.click(preset);
  await user.click(screen.getByRole('option', { name: 'Custom' }));
  await user.click(destination);
  await user.click(screen.getByRole('option', { name: 'Feedback' }));
  expect(screen.queryByRole('switch', { name: 'Collect diagnostics' })).not.toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Default portal category' })).toBeDisabled();
  await user.type(screen.getByLabelText('Label'), 'Survey');
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await user.click(screen.getByRole('button', { name: 'Edit Survey' }));
  expect(screen.getByRole('combobox', { name: 'Destination' })).toBeDisabled();
  await user.click(screen.getByRole('combobox', { name: 'Form preset' }));
  expect(screen.queryByRole('option', { name: 'Bug Report' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Feature Request' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: 'Custom' }));
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() =>
    expect(api.puts[0]).toMatchObject({
      categories: {
        defaultCategoryId: 'bug-report',
        categories: expect.arrayContaining([
          expect.objectContaining({
            label: 'Survey',
            preset: 'custom',
            destination: 'feedback',
            portalVisible: false,
            diagnostics: false,
          }),
        ]),
      },
    })
  );
});

it('keeps the draft and identifies affected projects and forms on a profile conflict', async () => {
  const user = userEvent.setup();
  const categories = toCategoryCatalog();
  server.use(
    http.get('/api/v2/settings/categories', () => HttpResponse.json({ categories, lockedIds: [] })),
    http.put('/api/v2/settings', () =>
      HttpResponse.json(
        {
          success: false,
          message: 'Incompatible widget forms',
          issues: [
            {
              kind: 'unavailable',
              projectName: 'Shop',
              projectId: 'shop',
              purpose: 'feedback',
              unavailableCategoryIds: ['feedback'],
            },
          ],
        },
        { status: 409 }
      )
    )
  );
  renderWithProviders(<CategoriesTab />);
  await user.click(await screen.findByRole('button', { name: 'Archive General Feedback' }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/Shop.*Feedback & Ratings.*General Feedback/);
  expect(alert).toHaveTextContent('assign a different profile');
  expect(screen.getByRole('button', { name: 'Restore General Feedback' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Archive General Feedback' })).toBeInTheDocument();
});
