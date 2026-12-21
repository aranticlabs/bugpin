import type { UploadLimits } from '@shared/widget-profiles';

export const UPLOAD_LIMIT_FIELDS = [
  { key: 'maxImageUploadSizeMb', label: 'Maximum image size', min: 1, max: 50 },
  { key: 'maxVideoUploadSizeMb', label: 'Maximum video size', min: 1, max: 100 },
  { key: 'maxVideoUploadMbPerDay', label: 'Daily video upload quota', min: 0, max: 1048576 },
] as const;

export function validUploadLimit(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function validUploadLimits(limits: Partial<UploadLimits>) {
  return UPLOAD_LIMIT_FIELDS.every(({ key, min, max }) => {
    const value = limits[key];
    return value === undefined || validUploadLimit(value, min, max);
  });
}
