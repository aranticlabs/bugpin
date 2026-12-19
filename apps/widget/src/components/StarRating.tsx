import { Star } from 'lucide-preact';
import { useId } from 'preact/hooks';
import { RATINGS, type StarRatingProps } from '@shared/ratings';

export function StarRating({
  value,
  onChange,
  label,
  starLabel,
  required,
  disabled,
  clearLabel,
  errorId,
}: StarRatingProps & { errorId?: string }) {
  const name = useId();
  return (
    <fieldset disabled={disabled} class="min-w-0 border-0 p-0 disabled:opacity-50">
      <legend class="text-sm font-medium">{label}</legend>
      <div class="flex flex-wrap items-center">
        <div class="flex">
          {RATINGS.map((stars) => (
            <label
              key={stars}
              class="flex size-10 items-center justify-center cursor-pointer rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary has-[:disabled]:cursor-default"
            >
              <input
                type="radio"
                class="sr-only"
                name={name}
                value={stars}
                aria-label={starLabel(stars)}
                aria-invalid={errorId ? 'true' : undefined}
                aria-describedby={errorId}
                checked={value === stars}
                required={required}
                onChange={() => onChange(stars)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.preventDefault();
                }}
              />
              <Star
                aria-hidden="true"
                size={26}
                fill={stars <= (value ?? 0) ? 'currentColor' : 'none'}
                class={stars <= (value ?? 0) ? 'text-primary' : 'text-muted-foreground'}
              />
            </label>
          ))}
        </div>
        {!required && clearLabel && (
          <button
            type="button"
            class="min-h-10 px-2 text-sm underline disabled:opacity-50"
            disabled={value === undefined}
            onClick={() => onChange(undefined)}
          >
            {clearLabel}
          </button>
        )}
      </div>
    </fieldset>
  );
}
