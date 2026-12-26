import { composeMarks, pagePixelRatio, reducedPixelRatios } from './compose-marks';
import { canvasPngSize } from '../lib/data-url';
import type { MediaData, MediaItem } from '../api/submit-form';

type BakeResult =
  | { ok: true; media: MediaItem[] }
  /** The baked image at `index` is larger than the screenshot size limit */
  | { ok: false; index: number; size: number };

/**
 * Draws the marks of every Live annotation pass onto a copy of its image, after any Annotation
 * Editor output, so only the numbered version is uploaded. A baked image over the size limit is
 * baked again at lower resolutions until one fits. The items passed in keep their clean images.
 * Runs once per submit: a queued report holds the baked images and is never baked again.
 */
export async function bakePasses(
  media: readonly MediaItem[],
  maxScreenshotSize: number,
  compose: typeof composeMarks = composeMarks
): Promise<BakeResult> {
  const baked: MediaItem[] = [];
  for (const [index, item] of media.entries()) {
    if (item.baked || !item.pageMarks || item.pageMarks.marks.length === 0) {
      baked.push(item);
      continue;
    }
    const { page, marks } = item.pageMarks;
    const sizeOf = (image: MediaData) =>
      image.blob ? image.blob.size : canvasPngSize(image.dataUrl);
    // A pass that Done already reduced continues from its own ratio, never below the last step.
    const current = item.imagePixelRatio ?? pagePixelRatio(page);
    let scale = 1;
    let image = await compose(item, marks);
    let size = sizeOf(image);
    for (const ratio of reducedPixelRatios(current)) {
      if (size <= maxScreenshotSize) break;
      scale = ratio / current;
      image = await compose(item, marks, scale);
      size = sizeOf(image);
    }
    if (size > maxScreenshotSize) return { ok: false, index, size };
    // The size of the uploaded copy, rounded as the canvas of composeMarks rounds it.
    const scaled = (side?: number) => side && Math.round(side * scale);
    const copy = { ...item, width: scaled(item.width), height: scaled(item.height) };
    baked.push(
      image.blob
        ? { ...copy, mimeType: 'image/png', blob: image.blob, dataUrl: undefined }
        : { ...copy, mimeType: 'image/png', dataUrl: image.dataUrl, blob: undefined }
    );
  }
  return { ok: true, media: baked };
}
