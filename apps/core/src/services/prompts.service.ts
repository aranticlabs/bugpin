import { z } from 'zod';
import {
  DEFAULT_PROMPT_TIMING,
  isPromptCategory,
  mergePreferences,
  resolvePrompts,
  publicPrompts,
  type PromptCategory,
  type PromptSettings,
  type PublicPromptSettings,
  type ProjectPrompts,
  type PromptPreferences,
} from '@shared/prompts';
import { promptPreferencesRepo } from '../database/repositories/prompt-preferences.repo.js';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';

const key = 'widget_prompts';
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
const prompt = z.strictObject({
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
const prompts = z
  .array(prompt)
  .max(50)
  .refine((items) => new Set(items.map((p) => p.id)).size === items.length);
const globalSchema = z.strictObject({ prompts, timing });
const projectSchema = z.strictObject({
  prompts,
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
  promptId?: string;
  promptQuestion?: string;
}

interface PromptBundle {
  global: PromptSettings;
  project?: ProjectPrompts;
}

export const promptsService = {
  async global(): Promise<PromptSettings> {
    return (
      (await settingsRepo.get<PromptSettings>(key)) ?? {
        prompts: [],
        timing: DEFAULT_PROMPT_TIMING,
      }
    );
  },

  async forWidget(
    overrides: ProjectPrompts | undefined,
    categories: readonly PromptCategory[]
  ): Promise<PublicPromptSettings | undefined> {
    if (!categories.some(isPromptCategory)) return undefined;
    return publicPrompts(resolvePrompts(await this.global(), overrides), categories);
  },

  attribution(category: PromptCategory | undefined, input: Attribution): Result<Attribution> {
    if (input.promptId === undefined && input.promptQuestion === undefined) return Result.ok({});
    const question = text.safeParse(input.promptQuestion);
    if (
      !question.success ||
      !category ||
      !isPromptCategory(category) ||
      (input.promptId !== undefined && !id.safeParse(input.promptId).success)
    ) {
      return Result.fail('Invalid invitation details', 'INVALID_PROMPT');
    }
    // A queued response may outlive its invitation or its original translations.
    return Result.ok({ promptId: input.promptId, promptQuestion: question.data });
  },

  async bundle(projectId?: string): Promise<Result<PromptBundle>> {
    const global = await this.global();
    if (projectId === undefined) return Result.ok({ global });
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');
    const layer = project.settings.promptOverrides ?? { prompts: [] };
    const ids = new Set([...global.prompts, ...layer.prompts].map((p) => p.id));
    return Result.ok({
      global,
      project: layer.order ? { ...layer, order: layer.order.filter((id) => ids.has(id)) } : layer,
    });
  },

  save(input: unknown, projectId?: string): Promise<Result<PromptBundle>> {
    return runSettingsWrite(async () => {
      if (projectId === undefined) {
        const parsed = globalSchema.safeParse(input);
        if (!parsed.success) return Result.fail('Invalid prompt settings', 'INVALID_PROMPTS');
        const current = await this.global();
        const additions = new Set(parsed.data.prompts.map((p) => p.id));
        for (const existing of current.prompts) additions.delete(existing.id);
        if (
          additions.size &&
          (await projectsRepo.findAll()).some((project) =>
            project.settings.promptOverrides?.prompts.some((p) => additions.has(p.id))
          )
        ) {
          return Result.fail('A project already uses this prompt ID', 'INVALID_PROMPTS');
        }
        await settingsRepo.set(key, parsed.data);
        return Result.ok({ global: parsed.data });
      }
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;
      const parsed = projectSchema.safeParse(input);
      if (!parsed.success) return Result.fail('Invalid project prompts', 'INVALID_PROMPTS');
      const global = await this.global();
      const resolved = resolvePrompts(global, parsed.data);
      if (parsed.data.order) {
        const ids = new Set(resolved.prompts.map((p) => p.id));
        parsed.data.order = parsed.data.order.filter((id) => ids.has(id));
      }
      const saved = projectsRepo.mutateSettings(projectId, (settings) => ({
        ...settings,
        promptOverrides: parsed.data,
      }));
      if (!saved) return Result.fail('Project not found', 'NOT_FOUND');
      return Result.ok({ global, project: parsed.data });
    });
  },

  sync(projectId: string, input: unknown, now = Date.now()): Result<PromptPreferences> {
    const parsed = syncSchema.safeParse(input);
    if (!parsed.success) return Result.fail('Invalid prompt preferences', 'INVALID_PREFERENCES');
    const { visitorKey, preferences } = parsed.data;
    const updated = promptPreferencesRepo.update(projectId, visitorKey, (current) => {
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
