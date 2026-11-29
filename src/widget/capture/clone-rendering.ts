import type { CloneRoot } from './capture-clone';

/** Correct where a clone renders differently from the live page in some browsers. */
export function matchLiveRendering(root: Element, cloneRoot: CloneRoot): void {
  const clone = cloneRoot as HTMLElement;
  // The live root element is a block formatting context. Inside the image it is an
  // ordinary block, where WebKit drops the margins that collapse through the body.
  if (root === root.ownerDocument.documentElement && clone.style.display === 'block') {
    clone.style.display = 'flow-root';
  }
  // WebKit leaves images that are decoded asynchronously out of the image.
  for (const image of Array.from(clone.querySelectorAll('img[decoding="async"]'))) {
    image.setAttribute('decoding', 'sync');
  }
}
