import { expect, it } from 'vitest';
import { defaultCategorySettings, localizeCategory } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { renderWithQueryAndRouter, screen, userEvent } from '../utils';
import { WidgetDialogPreview } from '../../src/components/WidgetDialogSettingsForm';

import { resolveDialogContentPreview } from '../../src/components/WidgetDialogContentForm';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
it('previews the localized widget choices and the selected rating fields', async () => {
  const user = userEvent.setup();
  const settings = defaultCategorySettings();
  const rating = settings.categories.find((c) => c.preset === 'rating')!;

  renderWithQueryAndRouter(
    <WidgetDialogPreview
      colors={defaultWidgetProfileConfig().reports.dialogColors}
      mode="dark"
      content={resolveDialogContentPreview(
        defaultWidgetProfileConfig().reports.dialogContent,
        'de'
      )}
      forms={[rating, settings.categories[0]]}
      locale="de"
    />
  );
  expect(screen.getAllByRole('button')).toHaveLength(2);
  const first = screen.getAllByRole('button')[0];
  expect(first).toHaveTextContent(localizeCategory(rating, 'de').label);
  expect(first.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  await user.click(first);
  expect(screen.getAllByRole('radio')).toHaveLength(5);
  expect(screen.getByText(categoryFormText.de.sendRating)).toBeInTheDocument();
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByText('Titel')).toBeNull();
  expect(screen.getByText('Abbrechen')).toBeInTheDocument();
  await user.click(screen.getByText(categoryFormText.de.change));
  await user.click(screen.getAllByRole('button')[1]);
  expect(screen.getByText('Titel')).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Aufnahmen' })).toBeInTheDocument();
});
