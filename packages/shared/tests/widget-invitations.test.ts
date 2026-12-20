import { expect, it } from 'bun:test';
import {
  DEFAULT_INVITATION_TIMING,
  chooseInvitation,
  mergePreferences,
  publicInvitations,
  recordInvitationAction,
  resolveInvitations,
  type Invitation,
  type InvitationCategory,
  type InvitationPreferences,
  type InvitationRequest,
} from '../src/widget-invitations';

const day = 86400000;
const rating: Invitation = {
  id: 'checkout',
  name: 'Checkout',
  categoryId: 'rate',
  question: { en: 'Rate us', de: 'Bewerten' },
  enabled: true,
  mode: 'automatic',
  maybeLater: true,
  neverAsk: true,
};
const other = { ...rating, id: 'other' };
const written: Invitation = { ...rating, id: 'dashboard', categoryId: 'write', mode: 'developer' };
const categories: InvitationCategory[] = [
  { id: 'rate', preset: 'rating', public: true },
  { id: 'write', preset: 'feedback', public: true },
];
const settings = { timing: DEFAULT_INVITATION_TIMING, invitations: [rating, other, written] };
const fresh: InvitationPreferences = { firstVisit: 0, pauses: [] };
const choose = (days: number, prefs = fresh, request?: InvitationRequest) =>
  chooseInvitation(settings, categories, prefs, 'de', days * day, request);

it('inherits independent invitations, priority and timing while allowing overrides and reverts', () => {
  const local = { ...written, id: 'local' };
  const override = { ...rating, enabled: false };
  const global = { ...settings, invitations: [rating, { ...other, name: 'New' }, written] };
  const resolved = resolveInvitations(global, {
    order: ['local', 'obsolete', 'checkout'],
    invitations: [override, local],
    timing: { initialDays: 0 },
  });
  expect(resolved.invitations.map((p) => p.name)).toEqual([
    local.name,
    rating.name,
    'New',
    written.name,
  ]);
  expect(resolved.timing).toEqual({ ...DEFAULT_INVITATION_TIMING, initialDays: 0 });
  expect(chooseInvitation(resolved, categories, fresh, 'fr', 0)?.invitation.id).toBe('other');
  expect(resolveInvitations(global, { invitations: [] })).toEqual(global);
  expect(publicInvitations({ ...settings, invitations: [override] }, categories)).toBeUndefined();
  expect(publicInvitations({ ...settings, invitations: [] }, categories)).toBeUndefined();
});

it('excludes hidden, archived, missing and incompatible categories regardless of destination', () => {
  const only = { ...settings, invitations: [rating] };
  for (const category of [
    { public: false },
    { archived: true },
    { id: 'missing' },
    { preset: 'feature-request' },
    { preset: 'feedback' },
  ] as const) {
    expect(publicInvitations(only, [{ ...categories[0], ...category }])).toBeUndefined();
  }
  for (const destination of ['reports', 'feedback']) {
    const visible = [{ ...categories[0], destination }];
    const offered = publicInvitations(only, visible)?.invitations[0];
    expect(offered).not.toHaveProperty('name');
    expect(offered).toMatchObject({ id: rating.id, maybeLater: true, neverAsk: true });
  }
  expect(
    chooseInvitation({ ...only, invitations: [written] }, categories, fresh, 'en', 200 * day)
  ).toBeUndefined();
});

it('selects by priority at the exact first-visit deadline and lets eligible developer requests take precedence', () => {
  expect(choose(14 - 1 / day)).toBeUndefined();
  expect(choose(14)?.attribution).toEqual({
    invitationId: 'checkout',
    invitationQuestion: 'Bewerten',
  });
  expect(choose(0, fresh, { kind: 'rating' })?.invitation.id).toBe('checkout');
  expect(
    choose(15, fresh, { kind: 'feedback', question: '  Better? ', category: 'write' })?.attribution
  ).toEqual({ invitationId: 'dashboard', invitationQuestion: 'Better?' });
  expect(choose(0, fresh, { kind: 'rating', id: 'other' })?.invitation.id).toBe('other');
  expect(
    chooseInvitation(settings, categories, fresh, 'ja', 14 * day)?.attribution.invitationQuestion
  ).toBe('Rate us');
  for (const request of [
    { id: 'missing' },
    { category: 'write' },
    { id: 'dashboard' },
    { question: ' ' },
    { question: 'a'.repeat(301) },
  ]) {
    expect(choose(30, fresh, { kind: 'rating', ...request })).toBeUndefined();
  }
});

it('applies cross-invitation spacing on display, repeat, snooze and submission even to explicit requests', () => {
  const trigger = { kind: 'rating', id: 'checkout' } as const;
  const shown = recordInvitationAction(
    settings,
    fresh,
    { type: 'ignored', invitationId: 'checkout' },
    0
  );
  expect(choose(30, shown)?.invitation).toEqual(other);
  expect(choose(29, shown, { kind: 'feedback' })).toBeUndefined();
  expect(choose(30, shown, { kind: 'feedback' })?.invitation).toEqual(written);
  for (const [type, days] of [
    ['close', 90],
    ['later', 14],
    ['submitted', 180],
  ] as const) {
    const prefs = recordInvitationAction(
      settings,
      fresh,
      { type, invitationId: 'checkout', preset: 'rating' },
      0
    );
    expect(choose(days - 1 / day, prefs, trigger)).toBeUndefined();
    expect(choose(days, prefs, trigger)?.invitation).toEqual(rating);
    expect(choose(29, prefs, { kind: 'rating', id: 'other' })).toBeUndefined();
    expect(choose(30, prefs, { kind: 'rating', id: 'other' })?.invitation).toEqual(other);
  }
  const never = recordInvitationAction(
    settings,
    fresh,
    { type: 'never', invitationId: 'checkout' },
    0
  );
  expect(choose(9999, never, { kind: 'feedback' })).toBeUndefined();
  expect(choose(9999, never)).toBeUndefined();
});

it('applies manual cooldowns only to relevant requests, including scores attached to regular reports', () => {
  const submit = (preset: string, rating?: number) =>
    recordInvitationAction(settings, fresh, { type: 'submitted', preset, rating }, day);
  for (const preset of ['feature-request', 'bug-report']) {
    expect(submit(preset)).toBe(fresh);
    expect(choose(180, submit(preset, 1))).toBeUndefined();
    expect(choose(181, submit(preset, 1))?.invitation).toEqual(rating);
  }
  expect(choose(20, submit('feedback'))?.invitation).toEqual(rating);
  expect(choose(20, submit('feedback'), { kind: 'feedback' })).toBeUndefined();
  expect(choose(20, submit('feedback', 5))).toBeUndefined();
  expect(choose(20, submit('rating', 5), { kind: 'feedback' })?.invitation).toEqual(written);
});

it('keeps earliest visit and longest restrictions, prunes expired entries and honors per-invitation settings', () => {
  const custom = {
    ...settings,
    invitations: [{ ...rating, timing: { initialDays: 0, submittedDays: 365 } }],
  };
  expect(chooseInvitation(custom, categories, fresh, 'de', 0)?.invitation.id).toBe('checkout');
  const submitted = recordInvitationAction(
    custom,
    fresh,
    { type: 'submitted', invitationId: 'checkout', preset: 'rating' },
    0
  );
  const closed = recordInvitationAction(
    settings,
    { ...fresh, firstVisit: day },
    { type: 'close', invitationId: 'checkout' },
    day
  );
  const merged = mergePreferences(closed, submitted, day);
  expect(merged.firstVisit).toBe(0);
  expect(merged.pauses).toEqual([{ id: 'checkout', until: 365 * day, othersUntil: 31 * day }]);
  expect(mergePreferences(submitted, closed, day)).toEqual(merged);
  expect(mergePreferences(merged, fresh, 365 * day).pauses).toEqual([]);
});
