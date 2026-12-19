import { afterEach, beforeEach, expect, it } from 'bun:test';
import { DEFAULT_PROMPT_TIMING, type Prompt } from '@shared/prompts';
import { promptSession } from '../../src/lib/prompt-session';
import { installDom } from '../helpers/dom';

const rating: Prompt = {
  id: 'checkout',
  name: 'Checkout',
  categoryId: 'rate',
  mode: 'automatic',
  enabled: true,
  maybeLater: true,
  neverAsk: true,
  question: { en: 'Rate us' },
};
const written: Prompt = { ...rating, id: 'dashboard', categoryId: 'write', mode: 'developer' };
const config = {
  serverUrl: 'https://installation.example',
  apiKey: 'project-key',
  projectId: 'shop',
  categories: [
    { id: 'rate', preset: 'rating', public: true },
    { id: 'write', preset: 'feedback', public: true },
  ],
  prompts: { timing: { ...DEFAULT_PROMPT_TIMING, initialDays: 0 }, prompts: [rating, written] },
};

let restore: () => void;
const cards: (string | undefined)[] = [];
let session: ReturnType<typeof promptSession>;
beforeEach(() => {
  restore = installDom();
  cards.length = 0;
});
function start() {
  session = promptSession(config, (selection) => cards.push(selection?.invitation.promptQuestion));
}
afterEach(() => {
  session.dispose();
  restore();
});

it('prioritizes an explicit invitation before automatic selection and never stacks prompts', async () => {
  start();
  session.request({ kind: 'feedback', question: 'What could we improve?' });
  await Promise.resolve();
  session.request({ kind: 'rating' });
  expect(cards).toEqual(['What could we improve?']);
  session.dismiss('later');
  session.request({ kind: 'feedback' });
  expect(cards).toEqual(['What could we improve?', undefined]);
});

it('never interrupts manual entry, capture or submission and closes on busy transitions', async () => {
  start();
  session.setBusy(true);
  session.request({ kind: 'feedback' });
  await Promise.resolve();
  expect(cards).toEqual([]);
  session.setBusy(false);
  expect(cards).toEqual(['Rate us']);
  session.setBusy(true);
  session.setBusy(false);
  expect(cards).toEqual(['Rate us', undefined]);
});

it('applies local queue acceptance immediately and keeps other prompts paused', async () => {
  start();
  await Promise.resolve();
  document.dispatchEvent(
    new CustomEvent('bugpin:submitted', {
      detail: { preset: 'rating', promptId: 'checkout', rating: 5, queued: true },
    })
  );
  session.request({ kind: 'rating' });
  session.request({ kind: 'feedback' });
  expect(cards).toEqual(['Rate us', undefined]);
});

it('applies a manual score even while the dialog is busy and unsubscribes on teardown', async () => {
  start();
  session.setBusy(true);
  document.dispatchEvent(
    new CustomEvent('bugpin:submitted', {
      detail: { preset: 'bug-report', rating: 1, queued: false },
    })
  );
  session.setBusy(false);
  session.request({ kind: 'rating' });
  expect(cards).toEqual([]);
  session.dispose();
  await Promise.resolve();
  session.request({ kind: 'feedback' });
  expect(cards).toEqual([]);
});
