import { afterEach, beforeEach, expect, it } from 'bun:test';
import { DEFAULT_INVITATION_TIMING, type Invitation } from '@shared/widget-invitations';
import { invitationSession } from '../../src/lib/invitation-session';
import { installDom } from '../helpers/dom';

const rating: Invitation = {
  id: 'checkout',
  name: 'Checkout',
  categoryId: 'rate',
  mode: 'automatic',
  enabled: true,
  maybeLater: true,
  neverAsk: true,
  question: { en: 'Rate us' },
};
const written: Invitation = { ...rating, id: 'dashboard', categoryId: 'write', mode: 'developer' };
const config: Parameters<typeof invitationSession>[0] = {
  serverUrl: 'https://installation.example',
  apiKey: 'project-key',
  projectId: 'shop',
  categories: [
    { id: 'rate', preset: 'rating', public: true },
    { id: 'write', preset: 'feedback', public: true },
  ],
  invitationSettings: {
    timing: { ...DEFAULT_INVITATION_TIMING, initialDays: 0 },
    invitations: [rating, written],
  },
};

let restore: () => void;
const cards: (string | undefined)[] = [];
let session: ReturnType<typeof invitationSession>;
beforeEach(() => {
  restore = installDom();
  cards.length = 0;
});
function start() {
  session = invitationSession(config, (selection) =>
    cards.push(selection?.attribution.invitationQuestion)
  );
}
afterEach(() => {
  session.dispose();
  restore();
});

it('prioritizes an explicit invitation before automatic selection and never stacks invitations', async () => {
  start();
  session.request({ kind: 'feedback', question: 'What could we improve?' });
  await new Promise((resolve) => window.setTimeout(resolve, 0));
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
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  expect(cards).toEqual([]);
  session.setBusy(false);
  expect(cards).toEqual(['Rate us']);
  session.setBusy(true);
  session.setBusy(false);
  expect(cards).toEqual(['Rate us', undefined]);
});

it('applies local queue acceptance immediately and keeps other invitations paused', async () => {
  start();
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  document.dispatchEvent(
    new CustomEvent('bugpin:submitted', {
      detail: { preset: 'rating', invitationId: 'checkout', rating: 5, queued: true },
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
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  session.request({ kind: 'feedback' });
  expect(cards).toEqual([]);
});

it('allows one eligible explicit request to replace an untouched automatic card', async () => {
  start();
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  session.request({ kind: 'feedback', id: 'unknown' });
  session.request({ kind: 'feedback', question: 'New question' });
  session.request({ kind: 'rating' });
  expect(cards).toEqual(['Rate us', 'New question']);
  session.dismiss('later');
  session.request({ kind: 'rating' });
  expect(cards).toEqual(['Rate us', 'New question', undefined]);
});

it('preserves active input and applies repeat timing to ignored invitations on navigation', async () => {
  start();
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  session.interact();
  session.request({ kind: 'feedback', question: 'New question' });
  expect(cards).toEqual(['Rate us']);
  window.dispatchEvent(new Event('pagehide'));
  session.dispose();
  start();
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  session.request({ kind: 'feedback' });
  expect(cards).toEqual(['Rate us', undefined]);
});

it('checks restrictions from other tabs before replacing an automatic invitation', async () => {
  start();
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  const key = localStorage.key(0)!;
  localStorage.setItem(key, JSON.stringify({ firstVisit: 0, never: true, pauses: [] }));
  session.request({ kind: 'feedback', question: 'New question' });
  expect(cards).toEqual(['Rate us']);
});

it('uses the submitted interval after opening a full form even when repeat is longer', async () => {
  session = invitationSession(
    {
      ...config,
      invitationSettings: {
        ...config.invitationSettings,
        timing: { ...config.invitationSettings.timing, submittedDays: 2 },
      },
    },
    () => {}
  );
  session.request({ kind: 'feedback' });
  session.setBusy(true);
  document.dispatchEvent(
    new CustomEvent('bugpin:submitted', {
      detail: { preset: 'feedback', invitationId: 'dashboard' },
    })
  );
  session.setBusy(false);
  const saved = JSON.parse(localStorage.getItem(localStorage.key(0)!)!);
  expect(saved.pauses[0].until).toBeLessThanOrEqual(Date.now() + 2 * 86400000);
  expect(saved.pauses[0].until).toBeGreaterThan(Date.now() + 86400000);
});
