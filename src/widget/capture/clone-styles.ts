import type { CloneRoot } from './capture-clone';

/**
 * The computed properties html-to-image copies onto every cloned element.
 *
 * Custom properties are left out: the copied values are already resolved, and pages
 * with many design tokens would otherwise repeat them on each element until the
 * image is too large to be drawn. `recordCustomProperties` adds them where needed.
 *
 * html-to-image reduces a font size it reads under the name `font-size`. The same
 * property under another capitalization is copied unchanged.
 */
export function copiedStyleProperties(): string[] {
  return Array.from(window.getComputedStyle(document.documentElement))
    .filter((name) => !name.startsWith('--'))
    .map((name) => (name === 'font-size' ? 'Font-Size' : name));
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** The custom properties of `style` that differ from `inherited`. */
function customProperties(
  style: CSSStyleDeclaration,
  inherited?: CSSStyleDeclaration
): [string, string][] {
  const properties: [string, string][] = [];
  for (const name of Array.from(style)) {
    if (!name.startsWith('--')) continue;
    const value = style.getPropertyValue(name);
    if (value !== inherited?.getPropertyValue(name)) properties.push([name, value]);
  }
  return properties;
}

function setAll(clone: Element, properties: [string, string][]): void {
  for (const [name, value] of properties) (clone as HTMLElement).style.setProperty(name, value);
}

function isSvgRoot(element: Element): boolean {
  return element.localName === 'svg' && element.namespaceURI === SVG_NAMESPACE;
}

export interface CustomPropertyRecorder {
  /** Wraps html-to-image's `filter` option to measure inline SVG as it is cloned. */
  observe(include: (node: HTMLElement) => boolean): (node: HTMLElement) => boolean;
  /** Sets the recorded custom properties on the clones. */
  apply(cloneRoot: CloneRoot): void;
}

/**
 * Record the custom properties that the markup of a capture of `root` still refers
 * to. The root and the body get theirs on their clones. Inline SVG is copied without
 * computed styles, so each SVG root also gets the values that differ from what it
 * inherits there. SVG roots are paired with their clones in the order in which
 * html-to-image clones them.
 */
export function recordCustomProperties(root: Element): CustomPropertyRecorder {
  // The body, when the capture shows the whole document.
  const bodyOf = (): HTMLElement | null => {
    const { documentElement, body } = root.ownerDocument;
    return root === documentElement ? body : null;
  };
  // What the clones between the body and an SVG root inherit.
  let inherited: CSSStyleDeclaration | undefined;
  const svgProperties: [string, string][][] = [];
  let reliable = true;

  return {
    observe: (include) => (node) => {
      const included = include(node);
      if (included && reliable && isSvgRoot(node)) {
        try {
          inherited ??= window.getComputedStyle(bodyOf() ?? root);
          svgProperties.push(customProperties(window.getComputedStyle(node), inherited));
        } catch {
          reliable = false;
        }
      }
      return included;
    },
    apply: (cloneRoot) => {
      const rootStyle = window.getComputedStyle(root);
      setAll(cloneRoot, customProperties(rootStyle));
      const body = bodyOf();
      const cloneBody = body ? cloneRoot.querySelector(':scope > body') : null;
      if (body && cloneBody) {
        setAll(cloneBody, customProperties(window.getComputedStyle(body), rootStyle));
      }

      // SVG roots inside other SVG content, such as the symbols html-to-image adds for
      // `<use>`, were not cloned separately. The clone root sits in an SVG wrapper.
      const svgRoots = Array.from(cloneRoot.querySelectorAll('svg')).filter((svg) => {
        const outer = svg.parentElement?.closest('svg');
        return isSvgRoot(svg) && !(outer && cloneRoot.contains(outer));
      });
      // An unexpected number means the measurements cannot be matched.
      if (!reliable || svgRoots.length !== svgProperties.length) return;
      svgRoots.forEach((svg, index) => setAll(svg, svgProperties[index]));
    },
  };
}
