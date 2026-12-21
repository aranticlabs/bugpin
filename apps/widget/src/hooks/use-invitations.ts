import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { chooseInvitation, InvitationCategory } from '@shared/widget-invitations';
import type { WidgetConfig } from '../config.js';
import { attachInvitations } from '../lib/invitation-api.js';

export function useInvitations(
  config: WidgetConfig,
  categories: InvitationCategory[] | undefined,
  busy: boolean,
  submitting: boolean
) {
  const [selection, setSelection] = useState<ReturnType<typeof chooseInvitation>>();
  const session = useRef<ReturnType<typeof attachInvitations>>();
  useLayoutEffect(() => {
    const { invitationSettings, projectId, serverUrl, apiKey, userId } = config;
    if (!invitationSettings?.invitations.length || !categories || !projectId) return;
    const current = attachInvitations(
      { invitationSettings, projectId, categories, serverUrl, apiKey, userId },
      setSelection,
      busy
    );
    session.current = current;
    return () => {
      current.dispose();
      session.current = undefined;
      setSelection(undefined);
    };
  }, [config, categories]);
  useLayoutEffect(() => {
    session.current?.setBusy(busy || submitting, submitting);
  }, [busy, submitting]);
  return {
    interact: () => session.current?.interact(),
    selection: busy ? undefined : selection,
    dismiss: (type: 'close' | 'later' | 'never') => session.current?.dismiss(type),
  };
}
