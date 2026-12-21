import {
  chooseInvitation,
  type InvitationAction,
  type InvitationCategory,
  type InvitationRequest,
  type PublicInvitationSettings,
} from '@shared/widget-invitations';
import { getLocale } from '../i18n/index.js';
import { invitationVisitor } from '../storage/invitation-preferences.js';

type Selection = ReturnType<typeof chooseInvitation>;

interface SessionConfig {
  serverUrl: string;
  apiKey: string;
  projectId: string;
  invitationSettings: PublicInvitationSettings;
  categories: InvitationCategory[];
  userId?: string;
}

export function invitationSession(config: SessionConfig, render: (selection: Selection) => void) {
  let userId = config.userId;
  let visitor = invitationVisitor(config, userId);
  let busyVisitor: ReturnType<typeof invitationVisitor> | undefined;
  let deferredInvitation: string | undefined;
  let automatic = true;
  let shown: Selection;
  let replaceable = false;
  let pending: InvitationRequest | undefined;
  let disposed = false;

  function display() {
    if (disposed || busyVisitor || shown || (!pending && !automatic)) return;
    const state = visitor.current();
    if (!state) return;
    const select = (request?: InvitationRequest) =>
      chooseInvitation(
        config.invitationSettings,
        config.categories,
        state,
        getLocale(),
        Date.now(),
        request
      );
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
    const invitationId = shown?.invitation.id ?? deferredInvitation;
    if (!invitationId) return;
    (busyVisitor ?? visitor).record({ type: 'ignored', invitationId });
    deferredInvitation = undefined;
    hide();
  }

  function submitted(event: Event) {
    const detail = (event as CustomEvent<Extract<InvitationAction, { type: 'submitted' }>>).detail;
    if (!detail) return;
    if (deferredInvitation === detail.invitationId) deferredInvitation = undefined;
    (busyVisitor ?? visitor).record({
      type: 'submitted',
      invitationId: detail.invitationId,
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
      visitor = invitationVisitor(config, userId);
      await visitor.initialized;
      display();
    },
    request(request: InvitationRequest) {
      if (busyVisitor || disposed) return;
      if (shown) {
        if (!replaceable) return;
        const state = visitor.current();
        const next =
          state &&
          chooseInvitation(
            config.invitationSettings,
            config.categories,
            state,
            getLocale(),
            Date.now(),
            request
          );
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
          deferredInvitation = shown.invitation.id;
          hide();
        }
      } else if (busyVisitor) {
        if (deferredInvitation) ignore();
        busyVisitor = undefined;
        display();
      }
    },
    dismiss(type: 'close' | 'later' | 'never') {
      if (!shown) return;
      visitor.record({ type, invitationId: shown.invitation.id });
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
