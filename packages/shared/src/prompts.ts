import type { CategoryItem } from './categories';
import type { LocaleCode, LocalizedString } from './types';

export type PromptKind = 'rating' | 'feedback';

export interface PromptTiming {
  initialDays: number;
  repeatDays: number;
  snoozeDays: number;
  submittedDays: number;
  betweenDays: number;
}

export const DEFAULT_PROMPT_TIMING: PromptTiming = {
  initialDays: 14,
  repeatDays: 90,
  snoozeDays: 14,
  submittedDays: 180,
  betweenDays: 30,
};

export interface Prompt extends PublicPrompt {
  name: string;
}

export interface PublicPrompt {
  id: string;
  categoryId: string;
  question: LocalizedString;
  enabled: boolean;
  mode: 'automatic' | 'developer';
  maybeLater: boolean;
  neverAsk: boolean;
  timing?: Partial<PromptTiming>;
}

export interface PublicPromptSettings {
  prompts: PublicPrompt[];
  timing: PromptTiming;
}

export interface PromptSettings {
  prompts: Prompt[];
  timing: PromptTiming;
}

export interface ProjectPrompts {
  prompts: Prompt[];
  timing?: Partial<PromptTiming>;
  order?: string[];
}

export function resolvePrompts(global: PromptSettings, project?: ProjectPrompts): PromptSettings {
  const prompts = new Map(global.prompts.map((p) => [p.id, p]));
  for (const prompt of project?.prompts ?? []) prompts.set(prompt.id, prompt);
  const order = new Set([...(project?.order ?? []), ...prompts.keys()]);
  return {
    timing: { ...global.timing, ...project?.timing },
    prompts: Array.from(order, (id) => prompts.get(id)).filter((p): p is Prompt => !!p),
  };
}

export type PromptCategory = Pick<CategoryItem, 'id' | 'preset' | 'public' | 'archived'>;

export function isPromptCategory(category: PromptCategory): boolean {
  return (
    category.public &&
    !category.archived &&
    (category.preset === 'rating' || category.preset === 'feedback')
  );
}

export function promptKind(
  prompt: PublicPrompt,
  categories: readonly PromptCategory[]
): PromptKind | undefined {
  const category = categories.find((c) => c.id === prompt.categoryId && isPromptCategory(c));
  if (!category || !prompt.enabled) return;
  if (category.preset === 'rating') return 'rating';
  if (category.preset === 'feedback' && prompt.mode === 'developer') return 'feedback';
  return undefined;
}

export function publicPrompts(
  settings: PublicPromptSettings,
  categories: readonly PromptCategory[]
): PublicPromptSettings | undefined {
  const prompts = settings.prompts
    .filter((p) => promptKind(p, categories))
    .map((p) => ({
      id: p.id,
      categoryId: p.categoryId,
      question: p.question,
      enabled: p.enabled,
      mode: p.mode,
      maybeLater: p.maybeLater,
      neverAsk: p.neverAsk,
      timing: p.timing,
    }));
  return prompts.length ? { ...settings, prompts } : undefined;
}

export interface PromptOptions {
  id?: string;
  category?: string;
  question?: string;
}

export interface PromptRequest extends PromptOptions {
  kind: PromptKind;
}

export interface PromptPreferences {
  firstVisit: number;
  never?: boolean;
  ratingUntil?: number;
  feedbackUntil?: number;
  pauses: { id: string; until: number; othersUntil: number }[];
}

export function mergePreferences(
  a: PromptPreferences,
  b: PromptPreferences,
  now: number
): PromptPreferences {
  const pauses = new Map<string, PromptPreferences['pauses'][number]>();
  for (const p of [...a.pauses, ...b.pauses]) {
    if (Math.max(p.until, p.othersUntil) <= now) continue;
    const previous = pauses.get(p.id);
    pauses.set(p.id, {
      id: p.id,
      until: Math.max(previous?.until ?? 0, p.until),
      othersUntil: Math.max(previous?.othersUntil ?? 0, p.othersUntil),
    });
  }
  return {
    firstVisit: Math.min(a.firstVisit, b.firstVisit),
    never: a.never || b.never,
    ratingUntil: Math.max(a.ratingUntil ?? 0, b.ratingUntil ?? 0),
    feedbackUntil: Math.max(a.feedbackUntil ?? 0, b.feedbackUntil ?? 0),
    pauses: Array.from(pauses.values()),
  };
}

const DAY = 86_400_000;

export function choosePrompt(
  settings: PublicPromptSettings,
  categories: readonly PromptCategory[],
  preferences: PromptPreferences,
  locale: LocaleCode,
  now: number,
  request?: PromptRequest
) {
  if (preferences.never) return;
  if (request?.question !== undefined && typeof request.question !== 'string') return;
  const question = request?.question?.trim();
  if (request?.question !== undefined && (!question || question.length > 300)) return;
  for (const prompt of settings.prompts) {
    const kind = promptKind(prompt, categories);
    if (!kind || (preferences[`${kind}Until`] ?? 0) > now) continue;
    if (request) {
      if (
        request.kind !== kind ||
        (request.id !== undefined && request.id !== prompt.id) ||
        (request.category !== undefined && request.category !== prompt.categoryId)
      )
        continue;
    } else {
      const initialDays = prompt.timing?.initialDays ?? settings.timing.initialDays;
      if (prompt.mode !== 'automatic' || preferences.firstVisit + initialDays * DAY > now) continue;
    }
    if (preferences.pauses.some((p) => (p.id === prompt.id ? p.until : p.othersUntil) > now))
      continue;
    return {
      prompt,
      kind,
      invitation: {
        promptId: prompt.id,
        promptQuestion: question || prompt.question[locale] || prompt.question.en,
      },
    };
  }
  return undefined;
}

export type PromptAction =
  | { type: 'ignored' | 'close' | 'later' | 'never'; promptId: string }
  | { type: 'submitted'; promptId?: string; preset: string; rating?: number };

export function recordPromptAction(
  settings: PublicPromptSettings,
  preferences: PromptPreferences,
  action: PromptAction,
  now: number
): PromptPreferences {
  if (action.type === 'never') return { ...preferences, never: true };
  const prompt = settings.prompts.find((p) => p.id === action.promptId);
  const timing = { ...settings.timing, ...prompt?.timing };
  if (action.type === 'submitted' && !action.promptId) {
    if (!action.rating && action.preset !== 'feedback' && action.preset !== 'rating')
      return preferences;
    const until = now + timing.submittedDays * DAY;
    return mergePreferences(
      preferences,
      {
        firstVisit: now,
        pauses: [],
        ratingUntil: action.rating || action.preset === 'rating' ? until : undefined,
        feedbackUntil: action.preset === 'feedback' ? until : undefined,
      },
      now
    );
  }
  if (!action.promptId) return preferences;
  const days =
    action.type === 'submitted'
      ? timing.submittedDays
      : action.type === 'later'
        ? timing.snoozeDays
        : timing.repeatDays;
  return mergePreferences(
    preferences,
    {
      firstVisit: now,
      pauses: [
        {
          id: action.promptId,
          until: now + days * DAY,
          othersUntil: now + timing.betweenDays * DAY,
        },
      ],
    },
    now
  );
}
