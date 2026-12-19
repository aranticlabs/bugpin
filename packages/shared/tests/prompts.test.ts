import { expect, it } from 'bun:test';
import {
  DEFAULT_PROMPT_TIMING,
  choosePrompt,
  mergePreferences,
  publicPrompts,
  recordPromptAction,
  resolvePrompts,
  type Prompt,
  type PromptCategory,
  type PromptPreferences,
  type PromptRequest,
} from '../src/prompts';

const day = 86400000;
const rating: Prompt = {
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
const written: Prompt = { ...rating, id: 'dashboard', categoryId: 'write', mode: 'developer' };
const categories: PromptCategory[] = [
  { id: 'rate', preset: 'rating', public: true },
  { id: 'write', preset: 'feedback', public: true },
];
const settings = { timing: DEFAULT_PROMPT_TIMING, prompts: [rating, other, written] };
const fresh: PromptPreferences = { firstVisit: 0, pauses: [] };
const choose = (days: number, prefs = fresh, request?: PromptRequest) =>
  choosePrompt(settings, categories, prefs, 'de', days * day, request);

it('inherits independent prompts, priority and timing while allowing overrides and reverts', () => {
  const local = { ...written, id: 'local' };
  const override = { ...rating, enabled: false };
  const global = { ...settings, prompts: [rating, { ...other, name: 'New' }, written] };
  const resolved = resolvePrompts(global, {
    order: ['local', 'obsolete', 'checkout'],
    prompts: [override, local],
    timing: { initialDays: 0 },
  });
  expect(resolved.prompts.map((p) => p.name)).toEqual([
    local.name,
    rating.name,
    'New',
    written.name,
  ]);
  expect(resolved.timing).toEqual({ ...DEFAULT_PROMPT_TIMING, initialDays: 0 });
  expect(choosePrompt(resolved, categories, fresh, 'fr', 0)?.prompt.id).toBe('other');
  expect(resolvePrompts(global, { prompts: [] })).toEqual(global);
  expect(publicPrompts({ ...settings, prompts: [override] }, categories)).toBeUndefined();
  expect(publicPrompts({ ...settings, prompts: [] }, categories)).toBeUndefined();
});

it('excludes hidden, archived, missing and incompatible categories regardless of destination', () => {
  const only = { ...settings, prompts: [rating] };
  for (const category of [
    { public: false },
    { archived: true },
    { id: 'missing' },
    { preset: 'feature-request' },
    { preset: 'feedback' },
  ] as const) {
    expect(publicPrompts(only, [{ ...categories[0], ...category }])).toBeUndefined();
  }
  for (const destination of ['reports', 'feedback']) {
    const visible = [{ ...categories[0], destination }];
    const offered = publicPrompts(only, visible)?.prompts[0];
    expect(offered).not.toHaveProperty('name');
    expect(offered).toMatchObject({ id: rating.id, maybeLater: true, neverAsk: true });
  }
  expect(
    choosePrompt({ ...only, prompts: [written] }, categories, fresh, 'en', 200 * day)
  ).toBeUndefined();
});

it('selects by priority at the exact first-visit deadline and lets eligible developer requests take precedence', () => {
  expect(choose(14 - 1 / day)).toBeUndefined();
  expect(choose(14)?.invitation).toEqual({ promptId: 'checkout', promptQuestion: 'Bewerten' });
  expect(choose(0, fresh, { kind: 'rating' })?.prompt.id).toBe('checkout');
  expect(
    choose(15, fresh, { kind: 'feedback', question: '  Better? ', category: 'write' })?.invitation
  ).toEqual({ promptId: 'dashboard', promptQuestion: 'Better?' });
  expect(choose(0, fresh, { kind: 'rating', id: 'other' })?.prompt.id).toBe('other');
  expect(choosePrompt(settings, categories, fresh, 'ja', 14 * day)?.invitation.promptQuestion).toBe(
    'Rate us'
  );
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

it('applies cross-prompt spacing on display, repeat, snooze and submission even to explicit requests', () => {
  const trigger = { kind: 'rating', id: 'checkout' } as const;
  const shown = recordPromptAction(settings, fresh, { type: 'ignored', promptId: 'checkout' }, 0);
  expect(choose(30, shown)?.prompt).toEqual(other);
  expect(choose(29, shown, { kind: 'feedback' })).toBeUndefined();
  expect(choose(30, shown, { kind: 'feedback' })?.prompt).toEqual(written);
  for (const [type, days] of [
    ['close', 90],
    ['later', 14],
    ['submitted', 180],
  ] as const) {
    const prefs = recordPromptAction(
      settings,
      fresh,
      { type, promptId: 'checkout', preset: 'rating' },
      0
    );
    expect(choose(days - 1 / day, prefs, trigger)).toBeUndefined();
    expect(choose(days, prefs, trigger)?.prompt).toEqual(rating);
    expect(choose(29, prefs, { kind: 'rating', id: 'other' })).toBeUndefined();
    expect(choose(30, prefs, { kind: 'rating', id: 'other' })?.prompt).toEqual(other);
  }
  const never = recordPromptAction(settings, fresh, { type: 'never', promptId: 'checkout' }, 0);
  expect(choose(9999, never, { kind: 'feedback' })).toBeUndefined();
  expect(choose(9999, never)).toBeUndefined();
});

it('applies manual cooldowns only to relevant requests, including scores attached to regular reports', () => {
  const submit = (preset: string, rating?: number) =>
    recordPromptAction(settings, fresh, { type: 'submitted', preset, rating }, day);
  for (const preset of ['feature-request', 'bug-report']) {
    expect(submit(preset)).toBe(fresh);
    expect(choose(180, submit(preset, 1))).toBeUndefined();
    expect(choose(181, submit(preset, 1))?.prompt).toEqual(rating);
  }
  expect(choose(20, submit('feedback'))?.prompt).toEqual(rating);
  expect(choose(20, submit('feedback'), { kind: 'feedback' })).toBeUndefined();
  expect(choose(20, submit('feedback', 5))).toBeUndefined();
  expect(choose(20, submit('rating', 5), { kind: 'feedback' })?.prompt).toEqual(written);
});

it('keeps earliest visit and longest restrictions, prunes expired entries and honors per-prompt settings', () => {
  const custom = {
    ...settings,
    prompts: [{ ...rating, timing: { initialDays: 0, submittedDays: 365 } }],
  };
  expect(choosePrompt(custom, categories, fresh, 'de', 0)?.prompt.id).toBe('checkout');
  const submitted = recordPromptAction(
    custom,
    fresh,
    { type: 'submitted', promptId: 'checkout', preset: 'rating' },
    0
  );
  const closed = recordPromptAction(
    settings,
    { ...fresh, firstVisit: day },
    { type: 'close', promptId: 'checkout' },
    day
  );
  const merged = mergePreferences(closed, submitted, day);
  expect(merged.firstVisit).toBe(0);
  expect(merged.pauses).toEqual([{ id: 'checkout', until: 365 * day, othersUntil: 31 * day }]);
  expect(mergePreferences(submitted, closed, day)).toEqual(merged);
  expect(mergePreferences(merged, fresh, 365 * day).pauses).toEqual([]);
});
