import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import { DEFAULT_PROMPT_TIMING, type PromptCategory, type PublicPrompt } from '@shared/prompts';
import type { WidgetConfig } from '../../src/config';
import { usePrompts } from '../../src/hooks/use-prompts';
import { promptApi } from '../../src/lib/prompt-api';
import { installDom } from '../helpers/dom';

const written: PublicPrompt = {
  id: 'dashboard',
  categoryId: 'feedback',
  enabled: true,
  mode: 'developer',
  question: { en: 'How can we improve?' },
  maybeLater: true,
  neverAsk: false,
};
const categories: PromptCategory[] = [{ id: 'feedback', preset: 'feedback', public: true }];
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
  const { PromptCard } = await import('../../src/components/PromptCard');
  const config: WidgetConfig = {
    ...defaultConfig,
    apiKey: 'project-key',
    projectId: 'shop',
    serverUrl: 'https://installation.example',
    prompts: { timing: DEFAULT_PROMPT_TIMING, prompts: [written] },
  };
  const onFeedback = mock(() => {});
  function Launcher() {
    const { selection, dismiss, interact } = usePrompts(config, categories, false, false);
    return (
      <>
        <button id="launcher">Open</button>
        {selection && (
          <PromptCard
            prompt={selection.prompt}
            question={selection.invitation.promptQuestion}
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
  promptApi.showFeedbackPrompt({ category: 'feedback', question: 'Share your experience?' });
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
  promptApi.showFeedbackPrompt();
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
  expect(() => promptApi.identify('  ')).toThrow(TypeError);
  promptApi.showFeedbackPrompt();
  await flush();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await promptApi.identify('visitor-a');
  promptApi.showFeedbackPrompt();
  await flush();
  expect(root.querySelector('section')).toBeNull();
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toContain('visitor-a');
  await promptApi.resetIdentity();
  promptApi.showFeedbackPrompt();
  await flush();
  expect(root.textContent).toContain(written.question.en);
});
