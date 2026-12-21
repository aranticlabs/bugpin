import type { PageMark, PageMarkPage } from '@shared/page-marks';
import type { MediaData } from '../api/submit-form';
import type { Box } from '../lib/page-geometry';
import { MAX_PIXEL_RATIO } from './pixel-ratio';

// Match --bugpin-primary-700 in the widget styles.
const BRAND = '#02658d';
const WHITE = '#fff';

export interface MarkLayout {
  number: number;
  outline: Box & { color: string; strokeWidth: number; dash: number[] };
  badge: Box & {
    fill: string;
    border: string;
    borderWidth: number;
    textColor: string;
    font: string;
  };
}

function placeBadge(outline: Box, size: number, gap: number, width: number, height: number): Box {
  const left = Math.min(outline.left, width - size);
  const top = Math.min(outline.top, height - size);
  const right = outline.left + outline.width;
  const bottom = outline.top + outline.height;
  for (const offset of [gap, 0]) {
    if (outline.top >= size + offset) {
      return { left, top: outline.top - size - offset, width: size, height: size };
    }
    if (right + size + offset <= width) {
      return { left: right + offset, top, width: size, height: size };
    }
    if (bottom + size + offset <= height) {
      return { left, top: bottom + offset, width: size, height: size };
    }
    if (outline.left >= size + offset) {
      return { left: outline.left - size - offset, top, width: size, height: size };
    }
  }
  return { left, top, width: size, height: size };
}

export function layoutMarks(
  marks: readonly PageMark[],
  imageWidth: number,
  imageHeight: number
): MarkLayout[] {
  const shortSide = Math.min(imageWidth, imageHeight);
  const size = Math.min(shortSide, Math.max(20, shortSide * 0.035));
  const strokeWidth = size / 10;
  return marks.map(({ number, rect, element }) => {
    const outline = {
      left: rect.x * imageWidth,
      top: rect.y * imageHeight,
      width: rect.width * imageWidth,
      height: rect.height * imageHeight,
      color: BRAND,
      strokeWidth,
      dash: element ? [] : [strokeWidth * 3, strokeWidth * 2],
    };
    return {
      number,
      outline,
      badge: {
        ...placeBadge(outline, size, strokeWidth * 1.5, imageWidth, imageHeight),
        fill: BRAND,
        border: WHITE,
        borderWidth: strokeWidth,
        textColor: WHITE,
        font: `bold ${size * 0.6}px system-ui, sans-serif`,
      },
    };
  });
}

function drawMarks(context: CanvasRenderingContext2D, layout: readonly MarkLayout[]): void {
  for (const { outline } of layout) {
    context.strokeStyle = outline.color;
    context.lineWidth = outline.strokeWidth;
    context.setLineDash(outline.dash);
    context.strokeRect(outline.left, outline.top, outline.width, outline.height);
  }
  context.setLineDash([]);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { number, badge } of layout) {
    context.fillStyle = badge.fill;
    context.fillRect(badge.left, badge.top, badge.width, badge.height);
    context.strokeStyle = badge.border;
    context.lineWidth = badge.borderWidth;
    const inset = badge.borderWidth / 2;
    context.strokeRect(
      badge.left + inset,
      badge.top + inset,
      badge.width - badge.borderWidth,
      badge.height - badge.borderWidth
    );
    context.fillStyle = badge.textColor;
    context.font = badge.font;
    context.fillText(
      String(number),
      badge.left + badge.width / 2,
      badge.top + badge.height / 2,
      badge.width - badge.borderWidth * 2
    );
  }
}

/** Pixel ratios a pass image is reduced to, in turn, while it is over the screenshot size limit */
const REDUCED_PIXEL_RATIOS = [1, 0.75, 0.5];

/**
 * The reduced pixel ratios below a pass image's current one, largest first. The image is scaled
 * by `ratio / current` for each, so a capture of a scrolled container, narrower than the
 * viewport, shrinks as much as a full one. An image already at 0.5 has no step left.
 */
export function reducedPixelRatios(current: number): number[] {
  return REDUCED_PIXEL_RATIOS.filter((ratio) => ratio < current);
}

/**
 * The pixel ratio of a pass image without a stored one: a DOM capture renders at the window's
 * ratio, but never below 1 or above the capture's maximum.
 */
export function pagePixelRatio(page?: PageMarkPage): number {
  const devicePixelRatio = page?.devicePixelRatio ?? 1;
  return Math.min(MAX_PIXEL_RATIO, Math.max(1, devicePixelRatio));
}

/**
 * Draws the marks onto a copy of the image. With `scale` below 1, the copy is scaled down by it
 * first; the marks are normalized, so they land on the same spots.
 */
export async function composeMarks(
  image: MediaData,
  marks: readonly PageMark[],
  scale = 1
): Promise<MediaData> {
  const source = document.createElement('img');
  const canvas = document.createElement('canvas');
  const sourceUrl = image.blob ? URL.createObjectURL(image.blob) : image.dataUrl;
  try {
    source.src = sourceUrl;
    await source.decode();
    const factor = Math.min(1, scale);
    canvas.width = Math.round(source.naturalWidth * factor);
    canvas.height = Math.round(source.naturalHeight * factor);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to create a canvas for Live annotation');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    drawMarks(context, layoutMarks(marks, canvas.width, canvas.height));
  } finally {
    if (image.blob) URL.revokeObjectURL(sourceUrl);
  }

  if (image.blob) {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('Unable to encode the Live annotation PNG'));
      }, 'image/png');
    });
    return { blob };
  }
  const dataUrl = canvas.toDataURL('image/png');
  if (!dataUrl.startsWith('data:image/png;')) {
    throw new Error('Unable to encode the Live annotation PNG');
  }
  return { dataUrl };
}
