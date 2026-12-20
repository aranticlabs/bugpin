import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import {
  DEFAULT_INVITATION_TIMING,
  type InvitationCategory,
  type PublicInvitation,
} from '@shared/widget-invitations';
import type { WidgetConfig } from '../../src/config';
import { useInvitations } from '../../src/hooks/use-invitations';
import { invitationApi } from '../../src/lib/invitation-api';
import { installDom } from '../helpers/dom';

const written: PublicInvitation = {
  id: 'dashboard',
  categoryId: 'feedback',
  enabled: true,
  mode: 'developer',
  question: { en: 'How can we improve?' },
  maybeLater: true,
  neverAsk: false,
};
const categories: InvitationCategory[] = [{ id: 'feedback', preset: 'feedback', public: true }];
let restore: () => void;
let root: HTMLElement;
const originalFetch = globalThis.fetch;
const flush = () => new Promise((resolve) => window.setTimeout(resolve, 0));

beforeEach(() => {
  restore = installDom();
  root = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  render(null, root);
  globalThis.fetch = originalFetch;
  restore();
});
async function mount() {
  const { defaultConfig } = await import('../../src/config');
  const { InvitationPanel } = await import('../../src/components/InvitationPanel');
  const config: WidgetConfig = {
    ...defaultConfig,
    apiKey: 'project-key',
    projectId: 'shop',
    serverUrl: 'https://installation.example',
    invitationSettings: { timing: DEFAULT_INVITATION_TIMING, invitations: [written] },
  };
  const onFeedback = mock(() => {});
  function Launcher() {
    const { selection, dismiss, interact } = useInvitations(config, categories, false, false);
    return (
      <>
        <button id="launcher">Open</button>
        {selection && (
          <InvitationPanel
            invitation={selection.invitation}
            question={selection.attribution.invitationQuestion}
            submitting={false}
            onDismiss={dismiss}
            onInteract={interact}
            onFeedback={onFeedback}
            focusLauncher={() => document.getElementById('launcher')?.focus()}
          />
        )}
      </>
    );
  }
  render(<Launcher />, root);
  await flush();
  return onFeedback;
}

it('accepts a queued request, respects dismissal choices and closes on Escape without opening a form', async () => {
  invitationApi.showFeedbackInvitation({
    category: 'feedback',
    question: 'Share your experience?',
  });
  const open = await mount();
  expect(root.querySelector('section')?.getAttribute('aria-label')).toBe('Share your experience?');
  expect(root.textContent).toContain('Give feedback');
  expect(root.textContent).toContain('Maybe later');
  expect(root.textContent).not.toContain('Don’t ask again');
  root.querySelector<HTMLButtonElement>('section button')?.focus();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await flush();
  expect(root.querySelector('section')).toBeNull();
  expect(open).not.toHaveBeenCalled();
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(root.querySelector('section')).toBeNull();
});

it('carries anonymous preferences to a runtime identity once and resets at sign-out', async () => {
  const requests: string[] = [];
  globalThis.fetch = Object.assign(
    async (_url: RequestInfo | URL, options?: RequestInit) => {
      requests.push(String(options?.body));
      return Response.json({ preferences: JSON.parse(String(options?.body)).preferences });
    },
    { preconnect: originalFetch.preconnect }
  );
  await mount();
  expect(root.querySelector('section')).toBeNull();
  expect(() => invitationApi.identify('  ')).toThrow(TypeError);
  invitationApi.showFeedbackInvitation();
  await flush();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await invitationApi.identify('visitor-a');
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(root.querySelector('section')).toBeNull();
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toContain('visitor-a');
  await invitationApi.resetIdentity();
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(root.textContent).toContain(written.question.en);
});
