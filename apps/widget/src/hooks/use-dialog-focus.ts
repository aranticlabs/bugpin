import type { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

export function useDialogFocus(enabled: boolean, onCancel: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (enabled) ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [enabled]);

  const onKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    if (!enabled) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === 'Tab') {
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('input, button, a[href]');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  };

  return { ref, onKeyDown };
}
