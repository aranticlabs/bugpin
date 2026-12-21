import { z } from 'zod';
import { resolveUploadLimits, type UploadLimits } from '@shared/widget-profiles';
import { MAX_IMAGE_UPLOAD_LIMIT_MB, MAX_VIDEO_UPLOAD_LIMIT_MB } from './request-limits.js';

export const uploadLimitsSchema = z.strictObject({
  maxImageUploadSizeMb: z.number().int().min(1).max(MAX_IMAGE_UPLOAD_LIMIT_MB).optional(),
  maxVideoUploadSizeMb: z.number().int().min(1).max(MAX_VIDEO_UPLOAD_LIMIT_MB).optional(),
  maxVideoUploadMbPerDay: z.number().int().min(0).max(1048576).optional(),
});

export function effectiveUploadLimits(
  global?: UploadLimits,
  project?: Partial<UploadLimits> | null
): UploadLimits {
  const limits = resolveUploadLimits(global, project);
  limits.maxVideoUploadSizeMb = Math.min(limits.maxVideoUploadSizeMb, MAX_VIDEO_UPLOAD_LIMIT_MB);
  return limits;
}

export function portalUploadLimits(global?: UploadLimits, project?: Partial<UploadLimits> | null) {
  const limits = effectiveUploadLimits(global, project);
  return { maxImageMb: limits.maxImageUploadSizeMb, maxVideoMb: limits.maxVideoUploadSizeMb };
}
