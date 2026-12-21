import { X } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PublicInvitation } from '@shared/widget-invitations';
import { t } from '../i18n/index.js';
import { Button } from './ui';

interface Props {
  invitation?: PublicInvitation;
  question: string;
  submitting: boolean;
  onInteract: () => void;
  focusLauncher: () => void;
  onDismiss: (action: 'close' | 'later' | 'never') => void;
  onFeedback?: () => void;
  children?: ComponentChildren;
  footer?: ComponentChildren;
}

export function InvitationPanel({
  invitation,
  question,
  submitting,
  onInteract,
  focusLauncher,
  onDismiss,
  onFeedback,
  children,
  footer,
}: Props) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!invitation) card.current?.querySelector('input')?.focus();
  }, []);
  function dismiss(action: 'close' | 'later' | 'never') {
    if (submitting) return;
    const element = card.current;
    if (element?.matches(':focus-within')) focusLauncher();
    onDismiss(action);
  }
  useLayoutEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !card.current?.closest('[hidden]'))
        dismiss('close');
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  });
  return (
    <section
      ref={card}
      onFocusIn={onInteract}
      onPointerDown={onInteract}
      aria-label={question}
      aria-busy={submitting}
      class="grid gap-3 rounded-lg border border-solid border-border bg-background text-foreground p-4 text-sm"
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') event.stopPropagation();
      }}
    >
      <div class="flex items-start justify-between gap-2">
        <p class="min-w-0 wrap-anywhere text-base font-medium">{question}</p>
        <Button
          variant="ghost"
          size="icon"
          class="shrink-0 -mt-1 -mr-1"
          disabled={submitting}
          aria-label={t('aria.close')}
          onClick={() => dismiss('close')}
        >
          <X size={18} />
        </Button>
      </div>
      {onFeedback ? <Button onClick={onFeedback}>{t('invitation.giveFeedback')}</Button> : children}
      {footer}
      {invitation && (invitation.maybeLater || invitation.neverAsk) && (
        <div class="flex flex-wrap justify-between gap-1">
          {invitation.maybeLater && (
            <Button
              size="sm"
              variant="ghost"
              class="px-1 text-muted-foreground"
              disabled={submitting}
              onClick={() => dismiss('later')}
            >
              {t('invitation.later')}
            </Button>
          )}
          {invitation.neverAsk && (
            <Button
              size="sm"
              variant="ghost"
              class="px-1 text-muted-foreground"
              disabled={submitting}
              onClick={() => dismiss('never')}
            >
              {t('invitation.never')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
