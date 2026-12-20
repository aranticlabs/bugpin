import { z } from 'zod';
import {
  DEFAULT_INVITATION_TIMING,
  isInvitationCategory,
  mergePreferences,
  resolveInvitations,
  publicInvitations,
  type InvitationCategory,
  type InvitationSettings,
  type PublicInvitationSettings,
  type ProjectInvitations,
  type InvitationPreferences,
} from '@shared/widget-invitations';
import { invitationPreferencesRepo } from '../database/repositories/invitation-preferences.repo.js';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';

const key = 'widget_invitations';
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
const invitations = z
  .array(invitation)
  .max(50)
  .refine((items) => new Set(items.map((p) => p.id)).size === items.length);
const globalSchema = z.strictObject({ invitations, timing });
const projectSchema = z.strictObject({
  invitations,
  timing: timing.partial().optional(),
  order: z
    .array(id)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
});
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

interface InvitationBundle {
  global: InvitationSettings;
  project?: ProjectInvitations;
}

export const widgetInvitationsService = {
  async global(): Promise<InvitationSettings> {
    return (
      (await settingsRepo.get<InvitationSettings>(key)) ?? {
        invitations: [],
        timing: DEFAULT_INVITATION_TIMING,
      }
    );
  },

  async forWidget(
    overrides: ProjectInvitations | undefined,
    categories: readonly InvitationCategory[]
  ): Promise<PublicInvitationSettings | undefined> {
    if (!categories.some(isInvitationCategory)) return undefined;
    return publicInvitations(resolveInvitations(await this.global(), overrides), categories);
  },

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

  async bundle(projectId?: string): Promise<Result<InvitationBundle>> {
    const global = await this.global();
    if (projectId === undefined) return Result.ok({ global });
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');
    const layer = project.settings.invitationOverrides ?? { invitations: [] };
    const ids = new Set([...global.invitations, ...layer.invitations].map((p) => p.id));
    return Result.ok({
      global,
      project: layer.order ? { ...layer, order: layer.order.filter((id) => ids.has(id)) } : layer,
    });
  },

  save(input: unknown, projectId?: string): Promise<Result<InvitationBundle>> {
    return runSettingsWrite(async () => {
      if (projectId === undefined) {
        const parsed = globalSchema.safeParse(input);
        if (!parsed.success)
          return Result.fail('Invalid invitation settings', 'INVALID_INVITATIONS');
        const current = await this.global();
        const additions = new Set(parsed.data.invitations.map((p) => p.id));
        for (const existing of current.invitations) additions.delete(existing.id);
        if (
          additions.size &&
          (await projectsRepo.findAll()).some((project) =>
            project.settings.invitationOverrides?.invitations.some((p) => additions.has(p.id))
          )
        ) {
          return Result.fail('A project already uses this invitation ID', 'INVALID_INVITATIONS');
        }
        await settingsRepo.set(key, parsed.data);
        return Result.ok({ global: parsed.data });
      }
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;
      const parsed = projectSchema.safeParse(input);
      if (!parsed.success) return Result.fail('Invalid project invitations', 'INVALID_INVITATIONS');
      const global = await this.global();
      const resolved = resolveInvitations(global, parsed.data);
      if (parsed.data.order) {
        const ids = new Set(resolved.invitations.map((p) => p.id));
        parsed.data.order = parsed.data.order.filter((id) => ids.has(id));
      }
      const saved = projectsRepo.mutateSettings(projectId, (settings) => ({
        ...settings,
        invitationOverrides: parsed.data,
      }));
      if (!saved) return Result.fail('Project not found', 'NOT_FOUND');
      return Result.ok({ global, project: parsed.data });
    });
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
