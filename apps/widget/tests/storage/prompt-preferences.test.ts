import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { DEFAULT_PROMPT_TIMING, type PromptPreferences } from '@shared/prompts';
import { captureContext } from '../../src/capture/context';
import { promptSession } from '../../src/lib/prompt-session';
import { promptVisitor } from '../../src/storage/prompt-preferences';
import { installDom } from '../helpers/dom';

const config = {
  projectId: 'shop',
  apiKey: 'project-key',
  serverUrl: 'https://installation.example',
  prompts: { timing: DEFAULT_PROMPT_TIMING, prompts: [] },
};
const day = 86400000;
let restore: () => void;
let now: number;
let resetClock: () => void;
const originalFetch = globalThis.fetch;
let offline = false;
const otherDevices = new Map<string, PromptPreferences>();
const sent: RequestInit[] = [];

beforeEach(() => {
  restore = installDom();
  otherDevices.clear();
  sent.length = 0;
  offline = false;
  now = day;
  const clock = spyOn(Date, 'now').mockImplementation(() => now);
  resetClock = () => clock.mockRestore();
  globalThis.fetch = Object.assign(
    async (url: RequestInfo | URL, options?: RequestInit) => {
      if (offline) throw new Error('Offline');
      if (url !== 'https://installation.example/api/v2/widget/prompt-preferences' || !options)
        throw new Error('Unexpected request');
      sent.push(options);
      const { visitorKey, preferences } = JSON.parse(String(options.body));
      const remote = otherDevices.get(visitorKey) ?? preferences;
      return Response.json({ preferences: remote });
    },
    { preconnect: originalFetch.preconnect }
  );
});

afterEach(() => {
  restore();
  resetClock();
  globalThis.fetch = originalFetch;
});

it('keeps anonymous visits local, isolated by project and absent from diagnostic keys', async () => {
  const first = promptVisitor(config);
  first.record({ type: 'later', promptId: 'checkout' });
  now += day;
  expect(promptVisitor(config).current()).toMatchObject({
    firstVisit: day,
    pauses: [{ id: 'checkout', until: 15 * day, othersUntil: 31 * day }],
  });
  expect(promptVisitor({ ...config, projectId: 'other' }).current()?.pauses).toEqual([]);
  expect(sent).toHaveLength(0);
  localStorage.setItem('test', 'data');
  expect(captureContext().storageKeys?.localStorage).toEqual(['test']);
  localStorage.clear();
  expect(promptVisitor(config).current()?.firstVisit).toBe(now);
});

it('transfers once, separates identities and projects, and omits the opaque ID from local keys and requests', async () => {
  const anon = promptVisitor(config);
  anon.record({ type: 'never', promptId: 'checkout' });
  const alice = promptVisitor(config, 'alice-opaque');
  expect(alice.current()).toBeUndefined();
  const bob = promptVisitor(config, 'bob-opaque');
  await Promise.all([alice.initialized, bob.initialized]);
  expect(alice.current()?.never).toBe(true);
  expect(bob.current()?.never).toBeFalsy();
  expect(promptVisitor(config).current()?.never).toBeFalsy();
  const project = promptVisitor({ ...config, projectId: 'other' }, 'alice-opaque');
  await project.initialized;
  expect(project.current()?.never).toBeFalsy();
  expect(JSON.stringify(sent)).not.toContain('alice-opaque');
  expect(JSON.stringify(localStorage)).not.toContain('alice-opaque');
  expect(sent[0]).toMatchObject({
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'X-API-Key': config.apiKey },
  });
  expect(new Set(sent.map((s) => JSON.parse(String(s.body)).visitorKey)).size).toBe(3);
  const same = promptVisitor(config, 'alice-opaque');
  await same.initialized;
  expect(same.current()?.never).toBe(true);
});

it('retains the longest local or remote restriction after clearing device data', async () => {
  const first = promptVisitor(config, 'alice');
  await first.initialized;
  const { visitorKey } = JSON.parse(String(sent[0].body));
  otherDevices.set(visitorKey, {
    firstVisit: 0,
    pauses: [{ id: 'checkout', until: 200 * day, othersUntil: 2 * day }],
  });
  localStorage.clear();
  promptVisitor(config).record({ type: 'close', promptId: 'checkout' });
  const second = promptVisitor(config, 'alice');
  await second.initialized;
  expect(second.current()).toMatchObject({
    firstVisit: 0,
    pauses: [{ id: 'checkout', until: 200 * day, othersUntil: 31 * day }],
  });
});

it('starts cooldown on local acceptance even while offline and keeps the original deadline on sync', async () => {
  offline = true;
  const visitor = promptVisitor(config, 'alice');
  visitor.record({ type: 'submitted', preset: 'rating', rating: 5, promptId: 'checkout' });
  await visitor.initialized;
  expect(visitor.current()).toBeUndefined();
  now += 7 * day;
  offline = false;
  await visitor.sync();
  expect(visitor.current()?.pauses[0].until).toBe(181 * day);
  await visitor.sync();
  expect(visitor.current()?.pauses[0].until).toBe(181 * day);
});

it('does not send an extra request for voluntary unrated bugs or feature requests', async () => {
  const visitor = promptVisitor(config, 'alice');
  await visitor.initialized;
  visitor.record({ type: 'submitted', preset: 'bug-report' });
  visitor.record({ type: 'submitted', preset: 'feature-request' });
  expect(sent).toHaveLength(1);
});

it('keeps in-flight completion with its visitor through account switching and sign-out', async () => {
  const session = promptSession({ ...config, categories: [] }, () => {});
  try {
    await session.identify('alice');
    session.setBusy(true);
    await session.identify('bob');
    document.dispatchEvent(
      new CustomEvent('bugpin:submitted', { detail: { preset: 'rating', rating: 5, queued: true } })
    );
    session.setBusy(false);
    await session.identify();
    expect(promptVisitor(config).current()?.ratingUntil).toBeFalsy();
    const bob = promptVisitor(config, 'bob');
    const alice = promptVisitor(config, 'alice');
    await Promise.all([alice.initialized, bob.initialized]);
    expect(bob.current()?.ratingUntil).toBeFalsy();
    expect(alice.current()?.ratingUntil).toBe(181 * day);
  } finally {
    session.dispose();
  }
});
