type StyleTarget = Document | ShadowRoot;

function createAdoptedSheet(target: StyleTarget, css: string): CSSStyleSheet | null {
  if (!('adoptedStyleSheets' in target) || typeof CSSStyleSheet === 'undefined') return null;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  } catch {
    return null;
  }
}

/**
 * Applies `css` to a document or shadow root and returns a function that removes it again.
 * Uses a constructable stylesheet where supported and a `<style>` element otherwise. With
 * `fallback: false` it does nothing where no constructable stylesheet can be made, for a target
 * that must never gain elements, such as the host page.
 */
export function adoptStylesheet(
  target: StyleTarget,
  css: string,
  { fallback = true }: { fallback?: boolean } = {}
): () => void {
  const sheet = createAdoptedSheet(target, css);
  if (sheet) {
    target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
    return () => {
      target.adoptedStyleSheets = target.adoptedStyleSheets.filter((item) => item !== sheet);
    };
  }
  if (!fallback) return () => undefined;

  const style = document.createElement('style');
  style.textContent = css;
  ('head' in target ? target.head : target).appendChild(style);
  return () => style.remove();
}
