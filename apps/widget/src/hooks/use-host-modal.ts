import { useEffect, useState } from 'preact/hooks';
import { hasHostModal } from '../lib/live-annotation-dom.js';

/**
 * Whether the host page shows a modal dialog, kept current while `watching`. A dialog opened or
 * closed in the light DOM changes its `open` attribute. One in an open shadow root is outside
 * the observer, but showing or closing it moves focus, which reaches `window`.
 */
export function useHostModal(watching: boolean): boolean {
  const [open, setOpen] = useState(hasHostModal);

  useEffect(() => {
    if (!watching) return;
    const check = () => setOpen(hasHostModal());
    check();
    const Observer = window.MutationObserver;
    const observer = typeof Observer === 'function' ? new Observer(check) : null;
    observer?.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    window.addEventListener('focusin', check, true);
    window.addEventListener('focusout', check, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('focusin', check, true);
      window.removeEventListener('focusout', check, true);
    };
  }, [watching]);

  return open;
}
