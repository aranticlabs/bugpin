import { z } from 'zod';
import {
  DATA_ATTRIBUTE_NAME_PATTERN,
  PAGE_MARK_LIMITS,
  type GlobalScreenshotSettings,
  type ScreenshotSettings,
} from '@shared/types';

export const dataAttributeNameSchema = z
  .string()
  .max(PAGE_MARK_LIMITS.maxAttributeNameLength)
  .regex(DATA_ATTRIBUTE_NAME_PATTERN);

export const liveAnnotationSelectorAttributesSchema = z
  .array(dataAttributeNameSchema)
  .max(PAGE_MARK_LIMITS.maxSelectorAttributes);

export function resolveLiveAnnotationSettings(
  global: GlobalScreenshotSettings,
  project?: ScreenshotSettings
): Pick<GlobalScreenshotSettings, 'enableLiveAnnotation' | 'liveAnnotationSelectorAttributes'> {
  const attributes = project?.liveAnnotationSelectorAttributes;
  return {
    enableLiveAnnotation: project?.enableLiveAnnotation ?? global.enableLiveAnnotation,
    liveAnnotationSelectorAttributes: attributes?.length
      ? attributes
      : global.liveAnnotationSelectorAttributes,
  };
}
