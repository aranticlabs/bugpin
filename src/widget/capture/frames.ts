import type { CloneRoot } from './capture-clone';

/** How a live same-origin iframe shows its document. */
interface FrameSnapshot {
  inline: boolean;
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  // The background longhands of the frame's canvas, empty when it is transparent.
  background: [string, string][];
  // The computed declarations of the iframe's body.
  body: [string, string][];
  backgroundOnBody: boolean;
}

export interface FrameRecorder {
  /** Wraps html-to-image's `filter` option to measure iframes as they are cloned. */
  observe(include: (node: HTMLElement) => boolean): (node: HTMLElement) => boolean;
  /** Turns what html-to-image built for each iframe into a box that looks like it. */
  apply(cloneRoot: CloneRoot): void;
}

function isTransparent(style: CSSStyleDeclaration): boolean {
  const color = style.backgroundColor;
  const noColor = !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
  return noColor && (!style.backgroundImage || style.backgroundImage === 'none');
}

// Longhands keep every layer of a background with several images.
const BACKGROUND_PROPERTIES = [
  'background-color',
  'background-image',
  'background-repeat',
  'background-position',
  'background-size',
  'background-origin',
  'background-clip',
];

function snapshotOf(frame: HTMLIFrameElement, properties: string[]): FrameSnapshot | null {
  const document = frame.contentDocument;
  const view = frame.contentWindow;
  if (!document?.body || !view) return null;

  const rootStyle = window.getComputedStyle(document.documentElement);
  const bodyStyle = window.getComputedStyle(document.body);
  // Without a background of its own, the document shows the body's across the whole frame.
  const backgroundOnBody = isTransparent(rootStyle);
  const canvas = backgroundOnBody ? bodyStyle : rootStyle;

  return {
    inline: window.getComputedStyle(frame).display === 'inline',
    width: frame.clientWidth,
    height: frame.clientHeight,
    scrollX: view.scrollX,
    scrollY: view.scrollY,
    background: isTransparent(canvas)
      ? []
      : BACKGROUND_PROPERTIES.map((name) => [name, canvas.getPropertyValue(name)]),
    body: properties.map((name) => [name, bodyStyle.getPropertyValue(name)]),
    backgroundOnBody,
  };
}

/**
 * Replace the `body` that html-to-image puts in place of an iframe with a box for
 * the frame, a layer for its document and a layer for its body. Custom tag names
 * keep the page's own rules from applying to them.
 */
function rebuild(replacement: HTMLElement, snapshot: FrameSnapshot): void {
  const { ownerDocument } = replacement;
  const frame = ownerDocument.createElement('bugpin-frame');
  const page = ownerDocument.createElement('bugpin-frame-page');
  const body = ownerDocument.createElement('bugpin-frame-body');

  frame.setAttribute('style', replacement.getAttribute('style') ?? '');
  frame.className = replacement.className;
  if (snapshot.inline) frame.style.display = 'inline-block';
  frame.style.overflow = 'hidden';
  // Keeps fixed elements of the framed document inside the frame.
  if (!frame.style.transform || frame.style.transform === 'none') {
    frame.style.transform = 'translateZ(0)';
  }
  for (const [name, value] of snapshot.background) frame.style.setProperty(name, value);

  // Absolutely positioned elements of the framed document are placed relative to this.
  page.setAttribute(
    'style',
    `display:block;position:relative;width:${snapshot.width}px;min-height:${snapshot.height}px;` +
      `left:${-snapshot.scrollX}px;top:${-snapshot.scrollY}px`
  );

  for (const [name, value] of snapshot.body) body.style.setProperty(name, value);
  body.style.display = 'block';
  if (snapshot.backgroundOnBody) body.style.background = 'none';

  body.append(...Array.from(replacement.childNodes));
  page.appendChild(body);
  frame.appendChild(page);
  replacement.replaceWith(frame);
}

/**
 * Record the same-origin iframes of an html-to-image capture of `root`.
 *
 * html-to-image walks the body of such an iframe twice and appends both copies, so
 * each node of another document is only cloned the first time. It also puts a bare
 * `body` with the iframe's styles in the iframe's place. Those are paired with the
 * measurements in the order in which they were cloned.
 */
export function recordFrames(root: Element, properties: string[]): FrameRecorder {
  const snapshots: FrameSnapshot[] = [];
  const seen = new WeakSet<Node>();

  return {
    observe: (include) => (node) => {
      if (node.ownerDocument !== root.ownerDocument) {
        if (seen.has(node)) return false;
        seen.add(node);
      }
      const included = include(node);
      if (included && node.localName === 'iframe') {
        try {
          const snapshot = snapshotOf(node as HTMLIFrameElement, properties);
          if (snapshot) snapshots.push(snapshot);
        } catch {
          // Frames of other origins cannot be read, and html-to-image does not replace them.
        }
      }
      return included;
    },
    apply: (cloneRoot) => {
      const pageBody = cloneRoot.querySelector(':scope > body');
      const replacements = Array.from(cloneRoot.querySelectorAll<HTMLElement>('body')).filter(
        (body) => body !== pageBody
      );
      // An unexpected number means the measurements cannot be matched.
      if (replacements.length !== snapshots.length) return;
      replacements.forEach((replacement, index) => rebuild(replacement, snapshots[index]));
    },
  };
}
