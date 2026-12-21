import type { InvitationOptions, InvitationRequest } from '@shared/widget-invitations';
import { invitationSession } from './invitation-session.js';

let active: ReturnType<typeof invitationSession> | undefined;
let identity: string | null | undefined;
let pending: InvitationRequest | undefined;

function request(options: InvitationOptions | undefined, kind: InvitationRequest['kind']) {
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

export const invitationApi = {
  showRatingInvitation: (options?: InvitationOptions) => request(options, 'rating'),
  showFeedbackInvitation: (options?: InvitationOptions) => request(options, 'feedback'),
  identify(id: string) {
    if (typeof id !== 'string' || !id.trim())
      throw new TypeError('Expected a non-empty visitor ID');
    return changeIdentity(id);
  },
  resetIdentity: () => changeIdentity(null),
};

export function attachInvitations(
  config: Parameters<typeof invitationSession>[0],
  render: Parameters<typeof invitationSession>[1],
  busy: boolean
) {
  const userId = identity === undefined ? config.userId : (identity ?? undefined);
  const session = invitationSession({ ...config, userId }, render);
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
