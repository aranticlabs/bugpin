import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import { localizeCategory, type CategoryItem } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { fieldRule } from '@shared/category-submission';
import { dialogControls } from '@shared/dialog-controls';
import type { Rating } from '@shared/ratings';
import type { LocaleCode, ThemeColors } from '@shared/types';
import { StarRating } from '@shared-ui/components/StarRating';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { Textarea } from '../../ui/textarea';

export function RatingPreview({
  item,
  colors,
  mode,
  locale,
  onClose,
}: {
  item: CategoryItem;
  colors: ThemeColors;
  mode: 'light' | 'dark';
  locale: LocaleCode;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [rating, setRating] = useState<Rating>();
  const [sent, setSent] = useState(false);
  const text = categoryFormText[locale];
  const title = localizeCategory(item, locale).label;
  useLayoutEffect(() => {
    panel.current
      ?.querySelector<HTMLInputElement>('input[type=radio]')
      ?.focus({ preventScroll: true });
  }, []);
  const style = widgetSurfaceStyle(colors, mode);
  return (
    <section
      ref={panel}
      aria-label={title}
      style={style}
      className="pointer-events-auto grid w-80 max-w-full gap-3 overflow-y-auto rounded-lg border bg-background p-4 text-sm text-foreground shadow-lg [&_fieldset>div>div]:max-w-full [&_fieldset_label]:min-w-0"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-base font-medium wrap-anywhere">{title}</p>
        <Button
          type="button"
          className="-mt-1 -mr-1"
          variant="ghost"
          size="icon"
          aria-label={dialogControls[locale]['dialog.buttons.cancel']}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      {sent ? (
        <p role="status">{text.rated}</p>
      ) : (
        <form
          autoComplete="off"
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setSent(true);
            panel.current?.querySelector('button')?.focus({ preventScroll: true });
          }}
        >
          <StarRating
            value={rating}
            onChange={setRating}
            label={text.rating}
            starLabel={(value) => text.stars.replace('{count}', String(value))}
            required
          />
          {rating && (
            <>
              {(['description', 'name', 'email'] as const).map((field) => {
                const rule = fieldRule(item, field);
                if (rule === 'hidden') return null;
                const props = {
                  required: rule === 'required',
                  style: { backgroundColor: colors[`${mode}InputColor`] },
                };
                return (
                  <label key={field} className="grid gap-1">
                    <span>
                      {field === 'description' ? text.comment : text[field]}
                      {props.required && ' *'}
                    </span>
                    {field === 'description' ? (
                      <Textarea {...props} placeholder={text.rate} />
                    ) : (
                      <Input {...props} type={field === 'email' ? 'email' : 'text'} />
                    )}
                  </label>
                );
              })}
              <Button type="submit">{text.sendRating}</Button>
            </>
          )}
        </form>
      )}
    </section>
  );
}

// Maps the widget's dialog colors onto the Admin Console tokens so previews match the widget surface.
export function widgetSurfaceStyle(colors: ThemeColors, mode: 'light' | 'dark') {
  return {
    colorScheme: mode,
    '--primary': colors[`${mode}ButtonColor`],
    '--primary-foreground': colors[`${mode}TextColor`],
    '--primary-hover': colors[`${mode}ButtonHoverColor`],
    '--primary-hover-foreground': colors[`${mode}TextHoverColor`],
    '--background': colors[`${mode}BackgroundColor`],
    '--foreground': colors[`${mode}ForegroundColor`],
    '--muted-foreground': mode === 'dark' ? '#a3a3a3' : '#737373',
    '--border': mode === 'dark' ? '#262626' : '#e5e5e5',
    '--input': 'var(--border)',
  } as CSSProperties;
}
