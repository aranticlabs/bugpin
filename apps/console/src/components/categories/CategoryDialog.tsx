import { useState } from 'react';
import { Bug, Lightbulb, MessageSquare, Star, CircleHelp, Heart, Flag, Tag } from 'lucide-react';
import {
  CATEGORY_ICONS,
  CATEGORY_FIELDS,
  CATEGORY_PRESETS,
  PRESET_DESTINATIONS,
  matchesPresetDestination,
  categoryForm,
  localizeCategory,
  type CatalogCategory,
  type CategoryPreset,
} from '@shared/categories';
import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { LOCALE_LABELS } from '../i18n/LocalizedTextEditor';
import { ColorPicker } from '../settings/ItemEditorControls';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';

const icons = {
  bug: Bug,
  lightbulb: Lightbulb,
  message: MessageSquare,
  star: Star,
  question: CircleHelp,
  heart: Heart,
  flag: Flag,
  tag: Tag,
};
export const presetLabels: Record<CategoryPreset, string> = {
  'bug-report': 'Bug Report',
  'feature-request': 'Feature Request',
  feedback: 'Feedback',
  rating: 'Rating',
  custom: 'Custom',
};

export { icons as categoryIcons };

export function CategoryIcon({ item }: { item: Pick<CatalogCategory, 'color' | 'icon'> }) {
  const Icon = icons[item.icon];
  return <Icon className={`size-5 shrink-0 ${WORKFLOW_COLOR_TEXT[item.color]}`} aria-hidden />;
}

function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
  disabled,
  names,
}: {
  label: string;
  value: T;
  choices: readonly T[];
  onChange: (value: T) => void;
  disabled?: boolean;
  names?: Record<T, string>;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        const selected = choices.find((choice) => choice === v);
        if (selected) onChange(selected);
      }}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((option) => (
          <SelectItem key={option} value={option}>
            {names?.[option] ?? option.charAt(0).toUpperCase() + option.slice(1)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function cleanTranslations(translations: CatalogCategory['translations']) {
  if (!translations) return undefined;
  const cleaned: CatalogCategory['translations'] = {};
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    const label = translations[locale]?.label?.trim();
    const description = translations[locale]?.description?.trim();
    if (label || description) {
      cleaned[locale] = { ...(label && { label }), ...(description && { description }) };
    }
  }
  return Object.keys(cleaned).length ? cleaned : undefined;
}

export function CategoryDialog({
  initial,
  creating,
  locked,
  isDefault,
  onClose,
  onApply,
}: {
  initial: CatalogCategory;
  creating: boolean;
  locked: boolean;
  isDefault: boolean;
  onClose: () => void;
  onApply: (item: CatalogCategory, makeDefault: boolean) => void;
}) {
  const [item, setItem] = useState(() =>
    initial.preset === 'rating'
      ? { ...initial, fields: { ...initial.fields, media: 'hidden' as const } }
      : initial
  );
  const [makeDefault, setDefault] = useState(isDefault);
  const [locale, setLocale] = useState<LocaleCode>('en');
  const update = (patch: Partial<CatalogCategory>) =>
    setItem((current) => ({ ...current, ...patch }));
  const minimum = categoryForm(item.preset).fields;
  const fallback = localizeCategory({ ...item, translations: undefined }, locale);
  const text = locale === 'en' ? item : item.translations?.[locale];
  const setText = (key: 'label' | 'description', value: string) => {
    if (locale === 'en') update({ [key]: value });
    else
      update({
        translations: { ...item.translations, [locale]: { ...text, [key]: value || undefined } },
      });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{creating ? 'Add' : 'Edit'} Category</DialogTitle>
          <DialogDescription>
            Only new custom categories can choose a destination. To change it later, duplicate the
            category and choose a compatible preset.
          </DialogDescription>
        </DialogHeader>
        <DialogBody contentClassName="space-y-5 py-1">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label>Language</Label>
              <div className="w-44">
                <Choice
                  label="Language"
                  choices={SUPPORTED_LOCALES}
                  names={LOCALE_LABELS}
                  value={locale}
                  onChange={setLocale}
                />
              </div>
            </div>
            {(['label', 'description'] as const).map((key) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`category-${key}`}>
                  {key === 'label' ? 'Label' : 'Short description'}
                </Label>
                <Input
                  id={`category-${key}`}
                  maxLength={key === 'label' ? 60 : 200}
                  value={text?.[key] ?? ''}
                  placeholder={locale === 'en' ? undefined : fallback[key]}
                  onChange={(e) => setText(key, e.target.value)}
                />
              </div>
            ))}
            {locale !== 'en' && (
              <p className="text-xs text-muted-foreground">
                Leave a field blank to use its built-in translation or English text.
              </p>
            )}
            {!creating && (
              <p className="break-all text-xs text-muted-foreground">
                Category ID <code className="font-mono">{item.id}</code>
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Icon</Label>
            <div className="flex flex-wrap gap-1">
              {CATEGORY_ICONS.map((icon) => (
                <Button
                  key={icon}
                  type="button"
                  aria-label={icon}
                  aria-pressed={icon === item.icon}
                  size="icon"
                  variant={icon === item.icon ? 'secondary' : 'ghost'}
                  onClick={() => update({ icon })}
                >
                  <CategoryIcon item={{ ...item, icon }} />
                </Button>
              ))}
            </div>
            <Label>Color</Label>
            <ColorPicker value={item.color} onChange={(color) => update({ color })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Form preset</Label>
              <Choice
                label="Form preset"
                choices={
                  creating
                    ? CATEGORY_PRESETS
                    : CATEGORY_PRESETS.filter((preset) =>
                        matchesPresetDestination({ preset, destination: initial.destination })
                      )
                }
                names={presetLabels}
                disabled={locked}
                value={item.preset}
                onChange={(preset) =>
                  update({
                    preset,
                    destination:
                      preset === 'custom' ? item.destination : PRESET_DESTINATIONS[preset],
                    ...categoryForm(preset),
                  })
                }
              />
            </div>
            <div className="space-y-2">
              <Label>Destination</Label>
              <Choice
                label="Destination"
                choices={['reports', 'feedback'] as const}
                value={item.destination}
                disabled={!creating || item.preset !== 'custom'}
                onChange={(destination) => update({ destination })}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {locked
              ? 'Shared categories and categories with submissions keep their preset. Duplicate the category to change it.'
              : 'Changing the preset resets the field and diagnostics settings.'}
          </p>
          <div className="space-y-3">
            <Label className="flex items-center justify-between">
              Show in Reporter Portal
              <Switch
                aria-label="Show in Reporter Portal"
                disabled={makeDefault}
                checked={item.portalVisible}
                onCheckedChange={(value) => update({ portalVisible: value })}
              />
            </Label>
            <Label className="flex items-center justify-between">
              Default portal category
              <Switch
                aria-label="Default portal category"
                disabled={isDefault || item.archived || !item.portalVisible}
                checked={makeDefault}
                onCheckedChange={setDefault}
              />
            </Label>
            {item.destination === 'reports' && (
              <Label className="flex items-center justify-between">
                Collect diagnostics
                <Switch
                  aria-label="Collect diagnostics"
                  checked={item.diagnostics}
                  onCheckedChange={(diagnostics) => update({ diagnostics })}
                />
              </Label>
            )}
          </div>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Form fields</h3>
            {CATEGORY_FIELDS.map((field) => (
              <div key={field} className="flex items-center justify-between gap-3">
                <span className="text-sm capitalize">{field}</span>
                <div className="w-36">
                  <Choice
                    label={field}
                    choices={['hidden', 'optional', 'required'] as const}
                    value={item.fields[field]}
                    disabled={
                      minimum[field] === 'required' ||
                      (item.preset === 'rating' && field === 'media')
                    }
                    onChange={(value) => update({ fields: { ...item.fields, [field]: value } })}
                  />
                </div>
              </div>
            ))}
          </section>
        </DialogBody>
        <DialogFooter>
          {!item.label.trim() && (
            <span className="mr-auto self-center text-xs text-muted-foreground">
              An English label is required.
            </span>
          )}
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!item.label.trim()}
            onClick={() =>
              onApply(
                {
                  ...item,
                  diagnostics: item.destination === 'reports' && item.diagnostics,
                  label: item.label.trim(),
                  description: item.description.trim(),
                  translations: cleanTranslations(item.translations),
                },
                makeDefault
              )
            }
          >
            {creating ? 'Add' : 'Apply'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
