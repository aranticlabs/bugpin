import type { PromptOptions, PromptRequest } from '@shared/prompts';
import { promptSession } from './prompt-session.js';

let active: ReturnType<typeof promptSession> | undefined;
let identity: string | null | undefined;
let pending: PromptRequest | undefined;

function request(options: PromptOptions | undefined, kind: PromptRequest['kind']) {
  const next = { ...options, kind };
  if (active) active.request(next);
  else pending = next;
}

function changeIdentity(id: string | null) {
  pending = undefined;
  if (active) return active.identify(id ?? undefined);
  identity = id;
  return Promise.resolve();
}

export const promptApi = {
  showRatingPrompt: (options?: PromptOptions) => request(options, 'rating'),
  showFeedbackPrompt: (options?: PromptOptions) => request(options, 'feedback'),
  identify(id: string) {
    if (typeof id !== 'string' || !id.trim())
      throw new TypeError('Expected a non-empty visitor ID');
    return changeIdentity(id);
  },
  resetIdentity: () => changeIdentity(null),
};

export function attachPrompts(
  config: Parameters<typeof promptSession>[0],
  render: Parameters<typeof promptSession>[1],
  busy: boolean
) {
  const userId = identity === undefined ? config.userId : (identity ?? undefined);
  const session = promptSession({ ...config, userId }, render);
  active = session;
  if (busy) session.setBusy(true);
  if (pending) session.request(pending);
  identity = pending = undefined;
  return {
    ...session,
    dispose() {
      if (active === session) active = undefined;
      session.dispose();
    },
  };
}
