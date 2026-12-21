import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const days = z.number().int().min(1).max(3650);
const timing = z.strictObject({
  initialDays: z.number().int().min(0).max(3650),
  repeatDays: days,
  snoozeDays: days,
  submittedDays: days,
  betweenDays: days,
});
const text = z.string().trim().min(1).max(300);
const invitation = z.strictObject({
  id,
  name: z.string().trim().min(1).max(100),
  categoryId: z.string().trim().min(1).max(128),
  question: z.strictObject({
    en: text,
    de: text.optional(),
    fr: text.optional(),
    nl: text.optional(),
    es: text.optional(),
    it: text.optional(),
    ja: text.optional(),
    'pt-BR': text.optional(),
    zh: text.optional(),
  }),
  enabled: z.boolean(),
  mode: z.enum(['developer', 'automatic']),
  maybeLater: z.boolean(),
  neverAsk: z.boolean(),
  timing: timing.partial().optional(),
});
export {
  id as invitationIdSchema,
  text as invitationQuestionSchema,
  invitation as invitationSchema,
  timing as invitationTimingSchema,
};
