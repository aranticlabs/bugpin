import { afterEach, beforeEach, expect, it } from 'bun:test';
import { render } from 'preact';
import { defaultCategorySettings } from '@shared/categories';
import { DEFAULT_INVITATION_TIMING, type PublicInvitation } from '@shared/widget-invitations';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const originalFetch = globalThis.fetch;
const serverUrl = 'https://bugpin.example.test';
const invitation: PublicInvitation = {
  id: 'checkout',
  categoryId: 'rating',
  enabled: true,
  mode: 'automatic',
  question: { en: 'Rate checkout' },
  maybeLater: true,
  neverAsk: true,
};
let restore: () => void;

function root() {
  return document.getElementById('bugpin-widget')?.shadowRoot?.getElementById('bugpin-root');
}

beforeEach(() => {
  restore = installDom();
  installFakeIndexedDB();
});
afterEach(() => {
  const mounted = root();
  if (mounted) render(null, mounted);
  globalThis.fetch = originalFetch;
  restore();
});

for (const hosted of [true, false]) {
  it(`exposes invitations and scopes identity preferences through the ${hosted ? 'hosted' : 'npm'} entry point`, async () => {
    const { defaultConfig } = await import('../../src/config');
    const config = {
      ...defaultConfig,
      projectId: 'shop',
      features: { consoleCapture: false, networkCapture: false, userActivityCapture: 'disabled' },
      categories: defaultCategorySettings().categories.map((c) => ({ ...c, public: true })),
      invitationSettings: { timing: DEFAULT_INVITATION_TIMING, invitations: [invitation] },
    };
    const syncs: string[] = [];
    const firstSync = Promise.withResolvers<void>();
    globalThis.fetch = Object.assign(
      async (url: RequestInfo | URL, options?: RequestInit) => {
        if (String(url).includes('/widget/config/'))
          return Response.json({ success: true, config });
        if (String(url) !== serverUrl + '/api/v2/widget/invitation-preferences')
          throw new Error('Unexpected request');
        const body = String(options?.body);
        syncs.push(body);
        firstSync.resolve();
        return Response.json({ preferences: JSON.parse(body).preferences });
      },
      { preconnect: originalFetch.preconnect }
    );
    if (hosted) {
      const script = document.createElement('script');
      script.src = serverUrl + '/widget.js';
      script.dataset.apiKey = 'project-key';
      script.dataset.userId = 'visitor-a';
      Object.defineProperty(document, 'currentScript', { value: script });
    }
    const entry = `../../src/index.ts?invitations-${hosted}`;
    const { default: BugPin }: typeof import('../../src/index') = await import(entry);
    expect(window.BugPin).toBe(BugPin);
    if (!hosted) {
      await BugPin.init({ apiKey: 'project-key', serverUrl });
      await BugPin.identify('visitor-a');
    }
    await firstSync.promise;
    expect(syncs).toHaveLength(1);
    expect(syncs[0]).not.toContain('visitor-a');
    expect(JSON.parse(syncs[0]).visitorKey).toMatch(/^[a-f0-9]{64}$/);
    expect(root()?.querySelector('section')).toBeNull();
    BugPin.showFeedbackInvitation();
    BugPin.showRatingInvitation({ id: 'checkout', question: 'How was delivery?' });
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(root()?.querySelector('section')?.getAttribute('aria-label')).toBe('How was delivery?');
    await BugPin.resetIdentity();
    BugPin.showRatingInvitation();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(root()?.querySelector('section')?.getAttribute('aria-label')).toBe(
      invitation.question.en
    );
  });
}
