import { Star } from 'lucide-react';
import { useId } from 'react';
import { RATINGS, type StarRatingProps } from '@shared/ratings';

export function StarRating({
  value,
  onChange,
  label,
  starLabel,
  required,
  disabled,
  clearLabel,
}: StarRatingProps) {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 border-0 p-0 disabled:opacity-50">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center">
        <div className="flex">
          {RATINGS.map((stars) => (
            <label
              key={stars}
              className="flex size-10 items-center justify-center cursor-pointer rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary has-[:disabled]:cursor-default"
            >
              <input
                type="radio"
                className="sr-only"
                name={name}
                value={stars}
                aria-label={starLabel(stars)}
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
                className={stars <= (value ?? 0) ? 'text-primary' : 'text-muted-foreground'}
              />
            </label>
          ))}
        </div>
        {!required && clearLabel && (
          <button
            type="button"
            className="min-h-10 px-2 text-sm underline disabled:opacity-50"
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
