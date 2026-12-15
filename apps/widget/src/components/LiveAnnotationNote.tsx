import { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import { t } from '../i18n/index.js';
import { cn } from '../lib/utils';
import { FORM_CONTROL_CLASS } from './ui/form-control';

interface LiveAnnotationNoteProps {
  number: number;
  value: string;
  disabled?: boolean;
  onInput: JSX.GenericEventHandler<HTMLTextAreaElement>;
  onChange?: JSX.GenericEventHandler<HTMLTextAreaElement>;
  onKeyDown?: JSX.KeyboardEventHandler<HTMLTextAreaElement>;
  screenHeight?: number;
}

export function LiveAnnotationNote({
  number,
  value,
  screenHeight,
  ...events
}: LiveAnnotationNoteProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) {
      field.style.setProperty('field-sizing', 'content');
      return;
    }
    // Older browsers need an explicit height, including the two borders outside scrollHeight.
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [value, screenHeight]);

  useLayoutEffect(() => {
    if (screenHeight !== undefined) ref.current?.focus();
  }, [number, screenHeight !== undefined]);

  return (
    <textarea
      ref={ref}
      rows={1}
      class={cn(
        FORM_CONTROL_CLASS,
        'min-h-8 min-w-0 resize-none py-1 leading-5',
        screenHeight !== undefined && 'flex-1'
      )}
      style={{ maxHeight: Math.min(140, (screenHeight ?? Infinity) - 28) }}
      aria-label={t('liveAnnotation.note.label', { number })}
      placeholder={t('liveAnnotation.note.placeholder')}
      maxLength={PAGE_MARK_LIMITS.maxNoteLength}
      value={value}
      {...events}
    />
  );
}
