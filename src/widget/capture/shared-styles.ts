import type { CloneRoot } from './capture-clone';

// Above this many characters of inline styles the image is at risk of being too large
// to draw: WebKit rejects image URLs of about 70 million characters.
const SHARE_ABOVE_CHARACTERS = 20_000_000;

const ATTRIBUTE = 'data-bugpin-style';

// Ranks above the page's own rules, which are part of the image, as inline styles did.
const OUTRANK = ':not(#_#_#_)';

function importantDeclarations(style: CSSStyleDeclaration): string {
  return Array.from(style)
    .map((name) => `${name}:${style.getPropertyValue(name)} !important`)
    .join(';');
}

/**
 * Elements of a large page mostly repeat each other's styles. Replace each repeated
 * inline style with one shared rule. This must run after all other changes to the
 * clone, because later inline declarations would not override the shared rules.
 */
export function shareRepeatedStyles(
  cloneRoot: CloneRoot,
  limit: number = SHARE_ABOVE_CHARACTERS
): void {
  const groups = new Map<string, Element[]>();
  let total = 0;
  for (const element of [cloneRoot, ...Array.from(cloneRoot.querySelectorAll('*'))]) {
    const style = element.getAttribute('style');
    if (!style) continue;
    total += style.length;
    const group = groups.get(style);
    if (group) group.push(element);
    else groups.set(style, [element]);
  }
  if (total <= limit) return;

  const rules: string[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const name = String(rules.length);
    const { style } = members[0] as HTMLElement;
    rules.push(`[${ATTRIBUTE}="${name}"]${OUTRANK}{${importantDeclarations(style)}}`);
    for (const element of members) {
      element.removeAttribute('style');
      element.setAttribute(ATTRIBUTE, name);
    }
  }
  const sheet = cloneRoot.ownerDocument.createElement('style');
  sheet.textContent = rules.join('\n');
  cloneRoot.appendChild(sheet);
}
