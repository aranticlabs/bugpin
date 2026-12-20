import type { CategoryItem } from './categories';
import type { LocaleCode, LocalizedString } from './types';

interface StoredInvitationFields {
  invitationId?: unknown;
  invitationQuestion?: unknown;
  promptId?: unknown;
  promptQuestion?: unknown;
}

export function upgradeInvitationAttribution(value: StoredInvitationFields) {
  if (!value || typeof value !== 'object') return;
  if ('promptQuestion' in value || 'promptId' in value) {
    if (value.invitationQuestion === undefined && value.invitationId === undefined) {
      value.invitationQuestion = value.promptQuestion;
      value.invitationId = value.promptId;
    }
    delete value.promptQuestion;
    delete value.promptId;
  }
}

export type InvitationKind = 'rating' | 'feedback';

export interface InvitationTiming {
  initialDays: number;
  repeatDays: number;
  snoozeDays: number;
  submittedDays: number;
  betweenDays: number;
}

export const DEFAULT_INVITATION_TIMING: InvitationTiming = {
  initialDays: 14,
  repeatDays: 90,
  snoozeDays: 14,
  submittedDays: 180,
  betweenDays: 30,
};

export interface Invitation extends PublicInvitation {
  name: string;
}

export interface PublicInvitation {
  id: string;
  categoryId: string;
  question: LocalizedString;
  enabled: boolean;
  mode: 'automatic' | 'developer';
  maybeLater: boolean;
  neverAsk: boolean;
  timing?: Partial<InvitationTiming>;
}

export interface PublicInvitationSettings {
  invitations: PublicInvitation[];
  timing: InvitationTiming;
}

export interface InvitationSettings {
  invitations: Invitation[];
  timing: InvitationTiming;
}

export interface ProjectInvitations {
  invitations: Invitation[];
  timing?: Partial<InvitationTiming>;
  order?: string[];
}

export function resolveInvitations(
  global: InvitationSettings,
  project?: ProjectInvitations
): InvitationSettings {
  const invitations = new Map(global.invitations.map((p) => [p.id, p]));
  for (const invitation of project?.invitations ?? []) invitations.set(invitation.id, invitation);
  const order = new Set([...(project?.order ?? []), ...invitations.keys()]);
  return {
    timing: { ...global.timing, ...project?.timing },
    invitations: Array.from(order, (id) => invitations.get(id)).filter((p): p is Invitation => !!p),
  };
}

export type InvitationCategory = Pick<CategoryItem, 'id' | 'preset' | 'public' | 'archived'>;

export function isInvitationCategory(category: InvitationCategory): boolean {
  return (
    category.public &&
    !category.archived &&
    (category.preset === 'rating' || category.preset === 'feedback')
  );
}

export function invitationKind(
  invitation: PublicInvitation,
  categories: readonly InvitationCategory[]
): InvitationKind | undefined {
  const category = categories.find(
    (c) => c.id === invitation.categoryId && isInvitationCategory(c)
  );
  if (!category || !invitation.enabled) return;
  if (category.preset === 'rating') return 'rating';
  if (category.preset === 'feedback' && invitation.mode === 'developer') return 'feedback';
  return undefined;
}

export function publicInvitations(
  settings: PublicInvitationSettings,
  categories: readonly InvitationCategory[]
): PublicInvitationSettings | undefined {
  const invitations = settings.invitations
    .filter((p) => invitationKind(p, categories))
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
  return invitations.length ? { ...settings, invitations } : undefined;
}

export interface InvitationOptions {
  id?: string;
  category?: string;
  question?: string;
}

export interface InvitationRequest extends InvitationOptions {
  kind: InvitationKind;
}

export interface InvitationPreferences {
  firstVisit: number;
  never?: boolean;
  ratingUntil?: number;
  feedbackUntil?: number;
  pauses: { id: string; until: number; othersUntil: number }[];
}

export function mergePreferences(
  a: InvitationPreferences,
  b: InvitationPreferences,
  now: number
): InvitationPreferences {
  const pauses = new Map<string, InvitationPreferences['pauses'][number]>();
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

export function chooseInvitation(
  settings: PublicInvitationSettings,
  categories: readonly InvitationCategory[],
  preferences: InvitationPreferences,
  locale: LocaleCode,
  now: number,
  request?: InvitationRequest
) {
  if (preferences.never) return;
  if (request?.question !== undefined && typeof request.question !== 'string') return;
  const question = request?.question?.trim();
  if (request?.question !== undefined && (!question || question.length > 300)) return;
  for (const invitation of settings.invitations) {
    const kind = invitationKind(invitation, categories);
    if (!kind || (preferences[`${kind}Until`] ?? 0) > now) continue;
    if (request) {
      if (
        request.kind !== kind ||
        (request.id !== undefined && request.id !== invitation.id) ||
        (request.category !== undefined && request.category !== invitation.categoryId)
      )
        continue;
    } else {
      const initialDays = invitation.timing?.initialDays ?? settings.timing.initialDays;
      if (invitation.mode !== 'automatic' || preferences.firstVisit + initialDays * DAY > now)
        continue;
    }
    if (preferences.pauses.some((p) => (p.id === invitation.id ? p.until : p.othersUntil) > now))
      continue;
    return {
      invitation,
      kind,
      attribution: {
        invitationId: invitation.id,
        invitationQuestion: question || invitation.question[locale] || invitation.question.en,
      },
    };
  }
  return undefined;
}

export type InvitationAction =
  | { type: 'ignored' | 'close' | 'later' | 'never'; invitationId: string }
  | { type: 'submitted'; invitationId?: string; preset: string; rating?: number };

export function recordInvitationAction(
  settings: PublicInvitationSettings,
  preferences: InvitationPreferences,
  action: InvitationAction,
  now: number
): InvitationPreferences {
  if (action.type === 'never') return { ...preferences, never: true };
  const invitation = settings.invitations.find((p) => p.id === action.invitationId);
  const timing = { ...settings.timing, ...invitation?.timing };
  if (action.type === 'submitted' && !action.invitationId) {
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
  if (!action.invitationId) return preferences;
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
          id: action.invitationId,
          until: now + days * DAY,
          othersUntil: now + timing.betweenDays * DAY,
        },
      ],
    },
    now
  );
}
