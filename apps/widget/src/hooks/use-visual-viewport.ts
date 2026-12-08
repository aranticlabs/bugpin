import { useEffect, useState } from 'preact/hooks';
import { visualViewportBox, type VisualViewportBox } from '../lib/page-geometry';

/** The visual viewport, kept current while the reporter pans or pinch-zooms. */
export function useVisualViewport(): VisualViewportBox {
  const [view, setView] = useState(visualViewportBox);
  useEffect(() => {
    const visual = window.visualViewport;
    // The visual viewport also scrolls with the page, which leaves the box as it was.
    const update = () =>
      setView((previous) => {
        const next = visualViewportBox();
        const same = (Object.keys(next) as (keyof VisualViewportBox)[]).every(
          (key) => next[key] === previous[key]
        );
        return same ? previous : next;
      });
    window.addEventListener('resize', update);
    visual?.addEventListener('resize', update);
    visual?.addEventListener('scroll', update);
    return () => {
      window.removeEventListener('resize', update);
      visual?.removeEventListener('resize', update);
      visual?.removeEventListener('scroll', update);
    };
  }, []);
  return view;
}
