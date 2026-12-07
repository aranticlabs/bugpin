import { useEffect, useRef, useState } from 'preact/hooks';
import { hasHostModal, hostShadowRoots } from '../lib/live-annotation-dom.js';

const OBSERVED = { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] };

/**
 * Whether the host page shows a modal dialog, kept current while `watching`. A dialog opened or
 * closed changes its `open` attribute. A removed dialog is gone without that change, so removals
 * are checked while a modal is open. The document and every open shadow root of the page are
 * observed; showing or closing a dialog also moves focus, which catches shadow roots that
 * appeared since the last check.
 */
export function useHostModal(watching: boolean): boolean {
  const [open, setOpen] = useState(() => hasHostModal());
  const openRef = useRef(open);

  useEffect(() => {
    if (!watching) return;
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
    function check() {
      const shadowRoots = hostShadowRoots();
      // Observing a node again keeps a single registration, so new roots are simply added.
      for (const root of shadowRoots) observer?.observe(root, OBSERVED);
      openRef.current = hasHostModal(shadowRoots);
      setOpen(openRef.current);
    }
    observer?.observe(document.documentElement, OBSERVED);
    check();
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
