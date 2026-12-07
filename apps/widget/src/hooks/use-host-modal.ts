import { useEffect, useRef, useState } from 'preact/hooks';
import { hasHostModal } from '../lib/live-annotation-dom.js';

/**
 * Whether the host page shows a modal dialog, kept current while `watching`. A dialog opened or
 * closed in the light DOM changes its `open` attribute. A removed dialog is gone without that
 * change, so removals are checked while a modal is open. One in an open shadow root is outside
 * the observer, but showing or closing it moves focus, which reaches `window`.
 */
export function useHostModal(watching: boolean): boolean {
  const [open, setOpen] = useState(hasHostModal);
  const openRef = useRef(open);

  useEffect(() => {
    if (!watching) return;
    const check = () => {
      openRef.current = hasHostModal();
      setOpen(openRef.current);
    };
    check();
    const Observer = window.MutationObserver;
    // Only a removal can close a modal without an attribute change, and the check walks the
    // page, so other child-list changes are ignored.
    const observer =
      typeof Observer === 'function'
        ? new Observer((records) => {
            const changed = records.some(
              (record) =>
                record.type === 'attributes' || (openRef.current && record.removedNodes.length > 0)
            );
            if (changed) check();
          })
        : null;
    observer?.observe(document.documentElement, {
      subtree: true,
      childList: true,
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
