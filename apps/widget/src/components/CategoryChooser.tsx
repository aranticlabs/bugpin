import type { ComponentChildren } from 'preact';
import { X } from 'lucide-preact';
import { localizeCategory, type CategoryItem } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { useDialogFocus } from '../hooks/use-dialog-focus';
import { useLocale } from '../hooks/use-locale';
import { t } from '../i18n';
import { Icon } from './Icon';
import { Button } from './ui';
import { WidgetSurface, type SurfaceDisplay } from './WidgetSurface';

const colors: Record<CategoryItem['color'], string> = {
  slate: '#64748b',
  sky: '#0284c7',
  blue: '#2563eb',
  indigo: '#4f46e5',
  violet: '#7c3aed',
  emerald: '#059669',
  green: '#16a34a',
  amber: '#d97706',
  orange: '#ea580c',
  red: '#dc2626',
  rose: '#e11d48',
  pink: '#db2777',
};

interface Props {
  display?: SurfaceDisplay;
  children?: ComponentChildren;
  defaultId?: string;
  categories: CategoryItem[];
  onSelect: (category: CategoryItem) => void;
  onClose: () => void;
  onDiscard?: () => void;
  previous?: string;
  changed?: boolean;
}

export function CategoryChooser({
  display,
  children,
  defaultId,
  categories,
  onSelect,
  onClose,
  onDiscard,
  previous,
  changed,
}: Props) {
  const locale = useLocale();
  const text = categoryFormText[locale];
  const focus = useDialogFocus(true, onClose);
  return (
    <WidgetSurface
      {...display}
      size="sm"
      panel={{
        ...focus,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'category-title',
        class: 'block p-5',
      }}
    >
      <h1 id="category-title" class="pr-10">
        {children ? t('launcher.choose') : onDiscard ? text.review : text.choose}
      </h1>
      {(changed || onDiscard) && (
        <p role="status" class="mt-2 text-sm text-muted-foreground">
          {changed ? text.changed : text.recover}
        </p>
      )}
      <div class="mt-4 flex flex-col gap-2">
        {children}
        {categories.map((category) => {
          const item = localizeCategory(category, locale);
          return (
            <button
              key={category.id}
              data-default={defaultId === category.id || undefined}
              aria-current={previous === category.id ? 'true' : undefined}
              type="button"
              onClick={() => onSelect(category)}
              class="flex items-start gap-3 p-3 rounded border border-solid border-border text-left cursor-pointer hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" style={{ color: colors[item.color] }}>
                <Icon name={item.icon} size={22} />
              </span>
              <span class="min-w-0 break-words">
                <span class="block text-sm font-medium">{item.label}</span>
                {item.description && (
                  <span class="block text-sm text-muted-foreground">{item.description}</span>
                )}
                {(onDiscard || changed) && (
                  <span class="block text-xs">
                    {item.destination === 'feedback'
                      ? text.destinationFeedback
                      : text.destinationReports}
                  </span>
                )}
                {previous === category.id && <span class="block text-xs">{text.current}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {onDiscard && (
        <Button class="mt-4" variant="outline" onClick={onDiscard}>
          {t('closeConfirm.discardButton')}
        </Button>
      )}
      <Button
        class="absolute top-4 right-4"
        variant="ghost"
        size="icon"
        aria-label={t('aria.close')}
        onClick={onClose}
      >
        <X />
      </Button>
    </WidgetSurface>
  );
}
