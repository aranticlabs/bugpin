export const RATINGS = [1, 2, 3, 4, 5] as const;
export type Rating = (typeof RATINGS)[number];

export function isRating(value: unknown): value is Rating {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

export function ratingError(
  value: unknown,
  rule: 'hidden' | 'optional' | 'required'
): 'required' | 'hidden' | 'invalid' | undefined {
  if (value === undefined) return rule === 'required' ? 'required' : undefined;
  if (rule === 'hidden') return 'hidden';
  return isRating(value) ? undefined : 'invalid';
}

export interface StarRatingProps {
  value?: Rating;
  onChange: (value: Rating | undefined) => void;
  label: string;
  starLabel: (stars: Rating) => string;
  required?: boolean;
  disabled?: boolean;
  clearLabel?: string;
}
