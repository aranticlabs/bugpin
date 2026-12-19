import { z } from 'zod';
import { isRating } from '@shared/ratings';

export const submissionFields = {
  rating: z.number().refine(isRating).optional(),
  categoryId: z.string().min(1).max(200).optional(),
  submissionId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/)
    .optional(),
};

export function formRating(value: unknown): unknown {
  return typeof value === 'string' && /^[1-5]$/.test(value) ? Number(value) : value;
}
