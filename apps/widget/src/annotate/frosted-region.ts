import * as fabric from 'fabric/es';

/** Weakest blur, in screenshot pixels, so that even small text never stays readable. */
const MIN_BLUR_IMAGE_PX = 8;
/**
 * Strongest blur, in screenshot pixels. Beyond it a large region averages out to one flat color
 * and stops looking like frosted glass.
 */
const MAX_BLUR_IMAGE_PX = 18;
/** Blur strength relative to the region's shorter side, between the two limits above. */
const BLUR_PER_SIDE = 0.1;
const TINT = 'rgba(255, 255, 255, 0.08)';
/** Blurring washes colors out; this brings some of them back. */
const SATURATION = 1.3;
/** Peak-to-peak brightness of the grain, out of 255. */
const GRAIN = 14;
const GRAIN_SEED = 0x9e3779b9;
/** Longest side of the drawn region in output pixels, well below browser canvas limits. */
const MAX_OUTPUT_SIDE = 4096;
/**
 * Stronger blurs run on a copy shrunk by halves until the deviation drops to about this many
 * pixels, then get scaled back up. The result looks the same at a fraction of the cost.
 */
const WORKING_SIGMA = 4;

/**
 * Blur radius, in scene units, for a region of the given scene size. `imagePixelsPerUnit` converts
 * scene units to screenshot pixels and keeps the floor at a fixed size on the screenshot.
 */
export function frostedBlurRadius(
  width: number,
  height: number,
  imagePixelsPerUnit: number
): number {
  const radius = Math.min(width, height) * BLUR_PER_SIDE;
  return Math.min(
    Math.max(radius, MIN_BLUR_IMAGE_PX / imagePixelsPerUnit),
    MAX_BLUR_IMAGE_PX / imagePixelsPerUnit
  );
}

/** Small deterministic generator, so the grain looks the same every time a region is redrawn. */
function grainGenerator(): () => number {
  let state = GRAIN_SEED;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Widths of three box blurs that together approximate a Gaussian with deviation `sigma`. */
function boxWidths(sigma: number): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower--;
  const upper = lower + 2;
  const lowerCount = Math.round(
    (12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4)
  );
  return [0, 1, 2].map((pass) => (pass < lowerCount ? lower : upper));
}

/** One running-sum box blur pass over every channel, along rows or columns. */
function boxBlurPass(
  source: Float32Array,
  target: Float32Array,
  width: number,
  height: number,
  radius: number,
  horizontal: boolean
): void {
  const lines = horizontal ? height : width;
  const length = horizontal ? width : height;
  const step = horizontal ? 4 : width * 4;
  const span = radius * 2 + 1;
  for (let line = 0; line < lines; line++) {
    const start = horizontal ? line * width * 4 : line * 4;
    for (let channel = 0; channel < 4; channel++) {
      const at = (index: number) =>
        source[start + Math.min(length - 1, Math.max(0, index)) * step + channel];
      let sum = 0;
      for (let index = -radius; index <= radius; index++) sum += at(index);
      for (let index = 0; index < length; index++) {
        target[start + index * step + channel] = sum / span;
        sum += at(index + radius + 1) - at(index - radius);
      }
    }
  }
}

/**
 * Gaussian-like blur on premultiplied colors, so pixels outside the screenshot (transparent)
 * do not darken the edge. Every pixel the blur reaches comes out opaque; partial alpha near the
 * screenshot's border would let the sharp original show through.
 */
function blurImageData(image: ImageData, sigma: number): void {
  const { data, width, height } = image;
  const buffer = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    buffer[i] = data[i] * alpha;
    buffer[i + 1] = data[i + 1] * alpha;
    buffer[i + 2] = data[i + 2] * alpha;
    buffer[i + 3] = data[i + 3];
  }
  const spare = new Float32Array(data.length);
  for (const boxWidth of boxWidths(sigma)) {
    const radius = (boxWidth - 1) / 2;
    boxBlurPass(buffer, spare, width, height, radius, true);
    boxBlurPass(spare, buffer, width, height, radius, false);
  }
  for (let i = 0; i < data.length; i += 4) {
    const alpha = buffer[i + 3];
    const scale = alpha > 0 ? 255 / alpha : 0;
    data[i] = buffer[i] * scale;
    data[i + 1] = buffer[i + 1] * scale;
    data[i + 2] = buffer[i + 2] * scale;
    data[i + 3] = alpha > 0 ? 255 : 0;
  }
}

/** Raises saturation around each pixel's luma, then adds the grain. */
function saturateAndGrain(image: ImageData): void {
  const random = grainGenerator();
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const offset = (random() - 0.5) * GRAIN;
    data[i] = luma + (data[i] - luma) * SATURATION + offset;
    data[i + 1] = luma + (data[i + 1] - luma) * SATURATION + offset;
    data[i + 2] = luma + (data[i + 2] - luma) * SATURATION + offset;
  }
}

/**
 * Returns `source` halved in size, each half averaging 2 x 2 pixels, until blurring the copy with
 * a proportionally smaller deviation is close to `WORKING_SIGMA`.
 */
function shrinkByHalves(source: HTMLCanvasElement, sigma: number): HTMLCanvasElement {
  let current = source;
  let currentSigma = sigma;
  while (currentSigma > WORKING_SIGMA * 2 && current.width > 2 && current.height > 2) {
    const half = document.createElement('canvas');
    half.width = Math.ceil(current.width / 2);
    half.height = Math.ceil(current.height / 2);
    const ctx = half.getContext('2d');
    if (!ctx) break;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, half.width, half.height);
    current = half;
    currentSigma /= 2;
  }
  return current;
}

/** Skew angle that keeps the same shear after the x and y units are scaled by `ratio`. */
function rescaleSkew(degrees: number, ratio: number): number {
  if (!degrees) return 0;
  return fabric.util.radiansToDegrees(
    Math.atan(Math.tan(fabric.util.degreesToRadians(degrees)) * ratio)
  );
}

/**
 * Fabric calls toDataURL() for every history entry. This patch is finished and never drawn
 * into again. Moving or resizing the region replaces it with a new canvas and a fresh cache.
 */
function cacheFrostedPng(canvas: HTMLCanvasElement): void {
  const encode = canvas.toDataURL.bind(canvas);
  let png: string | undefined;
  canvas.toDataURL = (...args) => {
    if (args.length) return encode(...args);
    if (png) return png;
    const url = encode();
    if (url !== 'data:,') png = url;
    return url;
  };
}

/**
 * Redraws `region` as frosted glass over the background it covers: a blur with a slight color
 * boost, a faint tint and fine grain. Every pixel of the region is opaque, so nothing of the
 * original shows through. The background is sampled through the region's own transform and
 * beyond its edges, so a rotated, flipped or skewed region shows exactly what lies under it,
 * blends into its surroundings, and keeps its size and position. `blurRadius` is in scene units;
 * `resolution` is the number of output pixels per scene unit: the screen's at the current zoom
 * while editing, the screenshot's when exporting. Returns false, leaving `region` unchanged,
 * when the browser cannot provide the canvases it needs.
 */
export function frostRegion(
  region: fabric.FabricImage,
  background: fabric.FabricImage,
  blurRadius: number,
  resolution: number
): boolean {
  const { width, height, scaleX, scaleY, skewX, skewY } = region;
  const scaledWidth = width * Math.abs(scaleX);
  const scaledHeight = height * Math.abs(scaleY);
  if (!(scaledWidth > 0 && scaledHeight > 0)) return false;
  const outputResolution = Math.min(
    resolution,
    MAX_OUTPUT_SIDE / Math.max(scaledWidth, scaledHeight)
  );

  const pixelWidth = Math.max(1, Math.ceil(scaledWidth * outputResolution));
  const pixelHeight = Math.max(1, Math.ceil(scaledHeight * outputResolution));
  const ratioX = pixelWidth / width;
  const ratioY = pixelHeight / height;
  const sigma = blurRadius * outputResolution;
  // Three deviations of extra background on each side feed the blur at the edges.
  const margin = Math.ceil(sigma * 3);

  const sample = document.createElement('canvas');
  sample.width = pixelWidth + margin * 2;
  sample.height = pixelHeight + margin * 2;
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
  if (!sampleCtx) return false;

  // Background image pixels -> scene -> region space -> sample pixels.
  const toSample = fabric.util.multiplyTransformMatrices(
    [ratioX, 0, 0, ratioY, (ratioX * width) / 2 + margin, (ratioY * height) / 2 + margin],
    fabric.util.multiplyTransformMatrices(
      fabric.util.invertTransform(region.calcTransformMatrix()),
      background.calcTransformMatrix()
    )
  );
  sampleCtx.setTransform(...toSample);
  sampleCtx.drawImage(
    background.getElement(),
    -background.width / 2,
    -background.height / 2,
    background.width,
    background.height
  );
  sampleCtx.setTransform(1, 0, 0, 1, 0, 0);

  const working = shrinkByHalves(sample, sigma);
  const workingCtx = working.getContext('2d', { willReadFrequently: true });
  if (!workingCtx) return false;
  const blurred = workingCtx.getImageData(0, 0, working.width, working.height);
  blurImageData(blurred, (sigma * working.width) / sample.width);
  workingCtx.putImageData(blurred, 0, 0);

  const frosted = document.createElement('canvas');
  frosted.width = pixelWidth;
  frosted.height = pixelHeight;
  const ctx = frosted.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(working, -margin, -margin, sample.width, sample.height);
  ctx.fillStyle = TINT;
  ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  const grained = ctx.getImageData(0, 0, pixelWidth, pixelHeight);
  saturateAndGrain(grained);
  ctx.putImageData(grained, 0, 0);
  cacheFrostedPng(frosted);

  // The new element has more or fewer pixels than before, so the scale shrinks by the same
  // factor and the skew is converted to the new units. Size, angle and position stay put.
  // Relative to the parent, which differs from the scene while the region is in a multi-selection.
  const center = region.getRelativeCenterPoint();
  region.setElement(frosted);
  region.set({
    scaleX: scaleX / ratioX,
    scaleY: scaleY / ratioY,
    skewX: rescaleSkew(skewX, ratioX / ratioY),
    skewY: rescaleSkew(skewY, ratioY / ratioX),
  });
  region.setPositionByOrigin(center, 'center', 'center');
  region.setCoords();
  return true;
}
