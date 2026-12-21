import { z } from 'zod';
import { DATA_ATTRIBUTE_NAME_PATTERN, PAGE_MARK_LIMITS } from '@shared/types';

export const dataAttributeNameSchema = z
  .string()
  .max(PAGE_MARK_LIMITS.maxAttributeNameLength)
  .regex(DATA_ATTRIBUTE_NAME_PATTERN);

export const liveAnnotationSelectorAttributesSchema = z
  .array(dataAttributeNameSchema)
  .max(PAGE_MARK_LIMITS.maxSelectorAttributes);
