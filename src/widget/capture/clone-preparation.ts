import type { CloneRoot } from './capture-clone';
import { matchLiveRendering } from './clone-rendering';
import type { CustomPropertyRecorder } from './clone-styles';
import type { FrameRecorder } from './frames';
import type { ScrollPositionRecorder } from './scroll-positions';
import type { ScrollbarRecorder } from './scrollbars';
import { shareRepeatedStyles } from './shared-styles';
import { removeXmlUnsafeAttributes } from './xml-safe-serialization';

export interface CloneRecorders {
  customProperties: CustomPropertyRecorder;
  // Null when the browser cannot show scroll positions.
  positions: ScrollPositionRecorder | null;
  scrollbars: ScrollbarRecorder;
  frames: FrameRecorder;
}

/** Run one preparation of the clone. A failure leaves that part as html-to-image built it. */
function attempt(step: () => void): void {
  try {
    step();
  } catch {
    // The capture still succeeds without this preparation.
  }
}

/**
 * Prepare html-to-image's clone of `root` right before it is serialized. Recorders
 * pair clones with live elements by their order and overflow, so they pair before
 * anything changes the overflow, and frames are rebuilt only after both pairings,
 * so their boxes are not taken for page elements.
 */
export function prepareClone(
  root: HTMLElement,
  recorders: CloneRecorders,
  svg: SVGSVGElement,
  cloneRoot: CloneRoot
): void {
  const { customProperties, positions, scrollbars, frames } = recorders;
  attempt(() => matchLiveRendering(root, cloneRoot));
  attempt(() => customProperties.apply(cloneRoot));
  let scrollClones: (() => void) | undefined;
  attempt(() => {
    scrollClones = positions?.match(cloneRoot);
  });
  scrollbars.apply(cloneRoot);
  attempt(() => frames.apply(cloneRoot));
  attempt(() => scrollClones?.());
  removeXmlUnsafeAttributes(svg);
  // Runs last, because later inline declarations would not override the shared rules.
  attempt(() => shareRepeatedStyles(cloneRoot));
}
