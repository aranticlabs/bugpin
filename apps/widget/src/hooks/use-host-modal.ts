import { useEffect, useRef, useState } from 'preact/hooks';
import { hasHostModal, hostShadowRoots } from '../lib/live-annotation-dom.js';

const OBSERVED = { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] };

/**
 * Whether the host page shows a modal dialog, while `watching`; false otherwise. The render that
 * starts watching checks the page itself, so the caller never acts on a state from before. While
 * watching, changes are followed: a dialog opened or closed changes its `open` attribute, and a
 * removed dialog, checked while a modal is open, is gone without that change. The document and
 * every open shadow root of the page are observed, those of added nodes included; showing or
 * closing a dialog also moves focus.
 */
export function useHostModal(watching: boolean): boolean {
  const [, rerender] = useState(0);
  const openRef = useRef(false);
  const watchingRef = useRef(false);
  if (watching && !watchingRef.current) openRef.current = hasHostModal();
  watchingRef.current = watching;

  useEffect(() => {
    if (!watching) return;
    const Observer = window.MutationObserver;
    // The check walks the page, so only changes that can open or close a modal run it.
    const observer =
      typeof Observer === 'function'
        ? new Observer((records) => {
            for (const record of records) {
              // A dialog in a new shadow root opens through its `open` attribute, so it is enough
              // to observe the roots in added nodes, without a check of the whole page.
              for (const node of Array.from(record.addedNodes)) {
                if (node.nodeType !== 1) continue;
                for (const root of hostShadowRoots(node as Element)) {
                  observer?.observe(root, OBSERVED);
                }
              }
            }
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
      const open = hasHostModal(shadowRoots);
      if (open === openRef.current) return;
      openRef.current = open;
      rerender((count) => count + 1);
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

  return watching && openRef.current;
}
