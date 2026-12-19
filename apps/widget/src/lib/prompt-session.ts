import {
  choosePrompt,
  type PromptAction,
  type PromptCategory,
  type PromptRequest,
  type PublicPromptSettings,
} from '@shared/prompts';
import { getLocale } from '../i18n/index.js';
import { promptVisitor } from '../storage/prompt-preferences.js';

type Selection = ReturnType<typeof choosePrompt>;

interface SessionConfig {
  serverUrl: string;
  apiKey: string;
  projectId: string;
  prompts: PublicPromptSettings;
  categories: PromptCategory[];
  userId?: string;
}

export function promptSession(config: SessionConfig, render: (selection: Selection) => void) {
  let userId = config.userId;
  let visitor = promptVisitor(config, userId);
  let busyVisitor: ReturnType<typeof promptVisitor> | undefined;
  let deferredPrompt: string | undefined;
  let automatic = true;
  let shown: Selection;
  let replaceable = false;
  let pending: PromptRequest | undefined;
  let disposed = false;

  function display() {
    if (disposed || busyVisitor || shown || (!pending && !automatic)) return;
    const state = visitor.current();
    if (!state) return;
    const select = (request?: PromptRequest) =>
      choosePrompt(config.prompts, config.categories, state, getLocale(), Date.now(), request);
    const requested = pending && select(pending);
    shown = requested ?? (automatic ? select() : undefined);
    replaceable = !requested;
    pending = undefined;
    automatic = false;
    if (!shown) return;
    render(shown);
  }

  function hide() {
    if (!shown) return;
    shown = undefined;
    render(undefined);
  }

  // The untouched card is provisional until the visitor acts or leaves this page.
  function ignore() {
    const promptId = shown?.prompt.id ?? deferredPrompt;
    if (!promptId) return;
    (busyVisitor ?? visitor).record({ type: 'ignored', promptId });
    deferredPrompt = undefined;
    hide();
  }

  function submitted(event: Event) {
    const detail = (event as CustomEvent<Extract<PromptAction, { type: 'submitted' }>>).detail;
    if (!detail) return;
    if (deferredPrompt === detail.promptId) deferredPrompt = undefined;
    (busyVisitor ?? visitor).record({
      type: 'submitted',
      promptId: detail.promptId,
      preset: detail.preset,
      rating: detail.rating,
    });
    hide();
  }

  function reconnect() {
    void visitor.sync().then(display);
  }

  document.addEventListener('bugpin:submitted', submitted);
  window.addEventListener('online', reconnect);
  window.addEventListener('pagehide', ignore);
  // Let a developer request made immediately after init win the first display.
  const scheduled = window.setTimeout(() => void visitor.initialized.then(display), 0);

  return {
    async identify(next?: string) {
      if (next === userId) return;
      ignore();
      userId = next;
      pending = undefined;
      automatic = true;
      visitor = promptVisitor(config, userId);
      await visitor.initialized;
      display();
    },
    request(request: PromptRequest) {
      if (busyVisitor || disposed) return;
      if (shown) {
        if (!replaceable) return;
        const state = visitor.current();
        const next =
          state &&
          choosePrompt(config.prompts, config.categories, state, getLocale(), Date.now(), request);
        if (next) {
          replaceable = false;
          shown = next;
          render(next);
        }
        return;
      }
      pending = request;
      display();
    },
    interact() {
      replaceable = false;
    },
    setBusy(next: boolean, keepCard = false) {
      if (next) {
        busyVisitor ??= visitor;
        pending = undefined;
        // Wait for the full form to close before deciding which interval applies.
        if (!keepCard && shown) {
          deferredPrompt = shown.prompt.id;
          hide();
        }
      } else if (busyVisitor) {
        if (deferredPrompt) ignore();
        busyVisitor = undefined;
        display();
      }
    },
    dismiss(type: 'close' | 'later' | 'never') {
      if (!shown) return;
      visitor.record({ type, promptId: shown.prompt.id });
      hide();
    },
    dispose() {
      ignore();
      disposed = true;
      window.removeEventListener('pagehide', ignore);
      window.clearTimeout(scheduled);
      document.removeEventListener('bugpin:submitted', submitted);
      window.removeEventListener('online', reconnect);
    },
  };
}
