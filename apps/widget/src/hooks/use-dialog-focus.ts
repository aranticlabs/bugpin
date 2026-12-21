import type { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

export function useDialogFocus(enabled: boolean, onCancel: () => void, submitted = false) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (
      enabled &&
      node &&
      !node.contains((node.getRootNode() as Document | ShadowRoot).activeElement)
    )
      (
        node.querySelector<HTMLElement>(
          '[data-default], form input:enabled, form textarea:enabled'
        ) ?? node.querySelector<HTMLButtonElement>('button:enabled')
      )?.focus();
  }, [enabled, submitted]);

  const onKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    if (!enabled) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === 'Tab') {
      const controls = event.currentTarget.querySelectorAll<HTMLElement>(
        'input:enabled, button:enabled, textarea:enabled, select:enabled, a[href]'
      );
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
