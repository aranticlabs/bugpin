import {
  choosePrompt,
  type PromptAction,
  type PromptCategory,
  type PromptRequest,
  type PromptSettings,
} from '@shared/prompts';
import { getLocale } from '../i18n/index.js';
import { promptVisitor } from '../storage/prompt-preferences.js';

type Selection = ReturnType<typeof choosePrompt>;

interface SessionConfig {
  serverUrl: string;
  apiKey: string;
  projectId: string;
  prompts: PromptSettings;
  categories: PromptCategory[];
  userId?: string;
}

export function promptSession(config: SessionConfig, render: (selection: Selection) => void) {
  let userId = config.userId;
  let visitor = promptVisitor(config, userId);
  let busyVisitor: ReturnType<typeof promptVisitor> | undefined;
  let automatic = true;
  let shown: Selection;
  let pending: PromptRequest | undefined;
  let disposed = false;

  function display() {
    if (disposed || busyVisitor || shown || (!pending && !automatic)) return;
    const state = visitor.current();
    if (!state) return;
    const select = (request?: PromptRequest) =>
      choosePrompt(config.prompts, config.categories, state, getLocale(), Date.now(), request);
    shown = (pending && select(pending)) || (automatic ? select() : undefined);
    pending = undefined;
    automatic = false;
    if (!shown) return;
    visitor.record({ type: 'shown', promptId: shown.prompt.id });
    render(shown);
  }

  function hide() {
    if (!shown) return;
    shown = undefined;
    render(undefined);
  }

  function submitted(event: Event) {
    const detail = (event as CustomEvent<Extract<PromptAction, { type: 'submitted' }>>).detail;
    if (!detail) return;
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
  void visitor.initialized.then(display);

  return {
    async identify(next?: string) {
      if (next === userId) return;
      hide();
      userId = next;
      pending = undefined;
      automatic = true;
      visitor = promptVisitor(config, userId);
      await visitor.initialized;
      display();
    },
    request(request: PromptRequest) {
      if (busyVisitor || shown || disposed) return;
      pending = request;
      display();
    },
    setBusy(next: boolean) {
      if (next) {
        busyVisitor ??= visitor;
        pending = undefined;
        hide();
      } else {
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
      disposed = true;
      document.removeEventListener('bugpin:submitted', submitted);
      window.removeEventListener('online', reconnect);
    },
  };
}
