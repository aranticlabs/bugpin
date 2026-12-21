import { z } from 'zod';
import {
  invitationIdSchema as id,
  invitationQuestionSchema as text,
} from '../utils/widget-invitation-schema.js';
import {
  isInvitationCategory,
  mergePreferences,
  type InvitationCategory,
  type InvitationPreferences,
} from '@shared/widget-invitations';
import { invitationPreferencesRepo } from '../database/repositories/invitation-preferences.repo.js';
import { Result } from '../utils/result.js';

const time = z.number().int().nonnegative();
const syncSchema = z.strictObject({
  visitorKey: z.string().regex(/^[a-f0-9]{64}$/),
  preferences: z.strictObject({
    firstVisit: time,
    never: z.boolean().optional(),
    ratingUntil: time.optional(),
    feedbackUntil: time.optional(),
    pauses: z.array(z.strictObject({ id, until: time, othersUntil: time })).max(200),
  }),
});

interface Attribution {
  invitationId?: string;
  invitationQuestion?: string;
}

export const widgetInvitationsService = {
  attribution(category: InvitationCategory | undefined, input: Attribution): Result<Attribution> {
    if (input.invitationId === undefined && input.invitationQuestion === undefined)
      return Result.ok({});
    const question = text.safeParse(input.invitationQuestion);
    if (
      !question.success ||
      !category ||
      !isInvitationCategory(category) ||
      (input.invitationId !== undefined && !id.safeParse(input.invitationId).success)
    ) {
      return Result.fail('Invalid invitation details', 'INVALID_INVITATION');
    }
    // A queued response may outlive its invitation or its original translations.
    return Result.ok({ invitationId: input.invitationId, invitationQuestion: question.data });
  },

  sync(projectId: string, input: unknown, now = Date.now()): Result<InvitationPreferences> {
    const parsed = syncSchema.safeParse(input);
    if (!parsed.success)
      return Result.fail('Invalid invitation preferences', 'INVALID_PREFERENCES');
    const { visitorKey, preferences } = parsed.data;
    const updated = invitationPreferencesRepo.update(projectId, visitorKey, (current) => {
      const next = mergePreferences(current ?? { firstVisit: now, pauses: [] }, preferences, now);
      // A full history must still honor permanent dismissal and the longest pending deadline.
      if (next.pauses.length > 200) {
        const latest = Math.max(...next.pauses.map((p) => Math.max(p.until, p.othersUntil)));
        next.ratingUntil = Math.max(next.ratingUntil ?? 0, latest);
        next.feedbackUntil = Math.max(next.feedbackUntil ?? 0, latest);
        next.pauses = [];
      }
      return next;
    });
    return Result.ok(updated);
  },
};
