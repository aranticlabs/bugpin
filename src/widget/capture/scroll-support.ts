// A box showing a white pixel above a black one, scrolled to the black pixel by
// scroll snapping.
const PROBE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><foreignObject width="1" height="1">' +
  '<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:1px;height:1px;overflow:hidden;scroll-snap-type:y mandatory">' +
  '<div style="height:1px;background:#fff"></div><div style="height:1px;background:#000"></div>' +
  '<div style="position:absolute;left:0;top:1px;width:1px;height:1px;scroll-snap-align:start"></div>' +
  '</div></foreignObject></svg>';

let support: Promise<boolean> | null = null;

async function probe(): Promise<boolean> {
  try {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(PROBE_SVG)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.drawImage(image, 0, 0);
    const [red, , , alpha] = context.getImageData(0, 0, 1, 1).data;
    return alpha > 0 && red < 128;
  } catch {
    // Some browsers refuse to read back a canvas that shows HTML.
    return false;
  }
}

/** Whether this browser shows scroll positions in the static image of a capture. */
export function canRenderScrollPositions(): Promise<boolean> {
  if (support) return support;
  const attempt = probe();
  support = attempt;
  // Only a success is kept, since a failed probe can be transient.
  void attempt.then((supported) => {
    if (!supported && support === attempt) support = null;
  });
  return attempt;
}

/** Forget the cached answer, for tests that change the environment. */
export function resetScrollSupport(): void {
  support = null;
}
