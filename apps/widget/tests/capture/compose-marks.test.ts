import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { PageMark, PageMarkRect } from '@shared/page-marks';
import {
  composeMarks,
  layoutMarks,
  pagePixelRatio,
  reducedPixelRatios,
  type MarkLayout,
} from '../../src/capture/compose-marks';
import { installDom } from '../helpers/dom';

const elementMark: PageMark = {
  number: 1,
  rect: { x: 0.1, y: 0.2, width: 0.2, height: 0.3 },
  element: { selector: 'button', tag: 'button' },
};
const region: PageMark = {
  number: 12,
  rect: { x: 0.5, y: 0.4, width: 0.25, height: 0.2 },
};

function withinImage(badge: MarkLayout['badge'], width: number, height: number) {
  expect(badge.left).toBeGreaterThanOrEqual(0);
  expect(badge.top).toBeGreaterThanOrEqual(0);
  expect(badge.left + badge.width).toBeLessThanOrEqual(width);
  expect(badge.top + badge.height).toBeLessThanOrEqual(height);
}

describe('layoutMarks', () => {
  it.each([
    ['top-left', 0, 0],
    ['top', 0.4, 0],
    ['top-right', 0.75, 0],
    ['left', 0, 0.4],
    ['right', 0.75, 0.4],
    ['bottom-left', 0, 0.75],
    ['bottom', 0.4, 0.75],
    ['bottom-right', 0.75, 0.75],
  ] as const)('places the badge outside a mark at the %s edge', (_edge, x, y) => {
    const rect: PageMarkRect = { x, y, width: 0.25, height: 0.25 };
    const [{ outline, badge }] = layoutMarks([{ ...region, rect }], 400, 300);
    expect(outline).toMatchObject({ left: x * 400, top: y * 300, width: 100, height: 75 });
    withinImage(badge, 400, 300);
    expect(
      badge.top + badge.height <= outline.top ||
        badge.left >= outline.left + outline.width ||
        badge.top >= outline.top + outline.height ||
        badge.left + badge.width <= outline.left
    ).toBe(true);
  });

  it('keeps the badge on the image when the region fills the image, including a tiny image', () => {
    const fullImage = { ...region, rect: { x: 0, y: 0, width: 1, height: 1 } };
    for (const [width, height] of [
      [400, 300],
      [8, 2],
    ]) {
      const [{ badge }] = layoutMarks([fullImage], width, height);
      withinImage(badge, width, height);
      expect(badge.width).toBeGreaterThan(0);
    }
  });

  it('places the badge on the left when only that side has room', () => {
    const rect = { x: 0.25, y: 0, width: 0.75, height: 1 };
    const [{ outline, badge }] = layoutMarks([{ ...region, rect }], 400, 300);
    expect(badge.left + badge.width).toBeLessThan(outline.left);
    withinImage(badge, 400, 300);
  });

  it('scales the rendering with the image pixel dimensions', () => {
    const [normal] = layoutMarks([elementMark], 1200, 900);
    const [doubled] = layoutMarks([elementMark], 2400, 1800);
    expect(doubled.outline.strokeWidth).toBe(normal.outline.strokeWidth * 2);
    expect(doubled.badge.width).toBe(normal.badge.width * 2);
    expect(doubled.badge.borderWidth).toBe(normal.badge.borderWidth * 2);
  });
});

const WIDTH = 1280;
const HEIGHT = 720;
const INPUT_DATA_URL = 'data:image/png;base64,AQ==';
const BAKED_DATA_URL = 'data:image/png;base64,AA==';
const OBJECT_URL = 'blob:https://example.com/image';
const marks = [elementMark, region];

function mockCanvas() {
  const context = {
    drawImage: mock(),
    setLineDash: mock(),
    strokeRect: mock(),
    fillRect: mock(),
    fillText: mock(),
  };
  const imagePrototype = Object.getPrototypeOf(document.createElement('img')) as HTMLImageElement;
  const canvasPrototype = Object.getPrototypeOf(
    document.createElement('canvas')
  ) as HTMLCanvasElement;
  const decode = mock(async () => {});
  const getContext = mock<() => typeof context | null>(() => context);
  Object.defineProperties(imagePrototype, {
    naturalWidth: { get: () => WIDTH },
    naturalHeight: { get: () => HEIGHT },
    decode: { value: decode },
  });
  canvasPrototype.getContext = getContext as unknown as HTMLCanvasElement['getContext'];
  const toDataURL = spyOn(canvasPrototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
    type
  ) {
    expect([this.width, this.height, type]).toEqual([WIDTH, HEIGHT, 'image/png']);
    return BAKED_DATA_URL;
  });
  const blob = new Blob(['baked pixels'], { type: 'image/png' });
  const toBlob = spyOn(canvasPrototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type
  ) {
    expect([this.width, this.height, type]).toEqual([WIDTH, HEIGHT, 'image/png']);
    callback(blob);
  });
  const createUrl = spyOn(URL, 'createObjectURL').mockReturnValue(OBJECT_URL);
  const revokeUrl = spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { blob, context, decode, getContext, toDataURL, toBlob, createUrl, revokeUrl };
}

function originalBlob() {
  return { blob: new Blob(['original pixels'], { type: 'image/png' }) };
}

describe('composeMarks', () => {
  let restoreDom: () => void;
  let canvas: ReturnType<typeof mockCanvas>;

  beforeEach(() => {
    restoreDom = installDom();
    canvas = mockCanvas();
  });

  afterEach(() => {
    canvas.createUrl.mockRestore();
    canvas.revokeUrl.mockRestore();
    restoreDom();
  });

  it('scales the image down and places the marks on it', async () => {
    const { context, toDataURL } = canvas;
    const sizes: number[][] = [];
    toDataURL.mockImplementation(function (this: HTMLCanvasElement) {
      sizes.push([this.width, this.height]);
      return BAKED_DATA_URL;
    });
    const [elementLayout] = layoutMarks(marks, WIDTH / 2, HEIGHT / 2);

    await composeMarks({ dataUrl: INPUT_DATA_URL }, marks, 0.5);
    // A scale above 1 never scales the image up.
    await composeMarks({ dataUrl: INPUT_DATA_URL }, [], 2);

    expect(sizes).toEqual([
      [WIDTH / 2, HEIGHT / 2],
      [WIDTH, HEIGHT],
    ]);
    expect(context.drawImage.mock.calls[0]).toEqual([
      expect.anything(),
      0,
      0,
      WIDTH / 2,
      HEIGHT / 2,
    ]);
    const { outline } = elementLayout;
    expect(context.strokeRect.mock.calls[0]).toEqual([
      outline.left,
      outline.top,
      outline.width,
      outline.height,
    ]);
  });

  it('shrinks a capture narrower than the viewport, such as a scrolled container', async () => {
    const sizes: number[][] = [];
    canvas.toDataURL.mockImplementation(function (this: HTMLCanvasElement) {
      sizes.push([this.width, this.height]);
      return BAKED_DATA_URL;
    });
    // At pixel ratio 2, the 1280px image shows a container half as wide as the viewport.
    for (const ratio of reducedPixelRatios(2)) {
      await composeMarks({ dataUrl: INPUT_DATA_URL }, [], ratio / 2);
    }

    expect(sizes).toEqual([
      [WIDTH / 2, HEIGHT / 2],
      [(WIDTH * 3) / 8, (HEIGHT * 3) / 8],
      [WIDTH / 4, HEIGHT / 4],
    ]);
  });

  it.each(['data URL', 'Blob'])(
    'bakes PNG outlines and badges at native pixel size for %s input',
    async (representation) => {
      const { blob, context, toDataURL, toBlob, createUrl, revokeUrl } = canvas;
      const input = representation === 'Blob' ? originalBlob() : { dataUrl: INPUT_DATA_URL };
      const [elementLayout, regionLayout] = layoutMarks(marks, WIDTH, HEIGHT);
      const result = await composeMarks(input, marks);
      if ('blob' in input) {
        expect(result).toEqual({ blob });
        expect(createUrl).toHaveBeenCalledWith(input.blob);
        expect(revokeUrl).toHaveBeenCalledWith(OBJECT_URL);
        expect(toBlob).toHaveBeenCalledTimes(1);
      } else {
        expect(result).toEqual({ dataUrl: BAKED_DATA_URL });
        expect(toDataURL).toHaveBeenCalledTimes(1);
      }
      expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, WIDTH, HEIGHT);
      expect(context.setLineDash.mock.calls).toEqual([[[]], [regionLayout.outline.dash], [[]]]);
      expect(elementLayout.outline.dash).toEqual([]);
      expect(regionLayout.outline.dash).toHaveLength(2);
      expect(context.strokeRect).toHaveBeenCalledTimes(4);
      for (const [index, { outline, badge, number }] of [elementLayout, regionLayout].entries()) {
        expect(context.strokeRect.mock.calls[index]).toEqual([
          outline.left,
          outline.top,
          outline.width,
          outline.height,
        ]);
        expect(context.fillRect.mock.calls[index]).toEqual([
          badge.left,
          badge.top,
          badge.width,
          badge.height,
        ]);
        expect(context.fillText.mock.calls[index]).toEqual([
          String(number),
          badge.left + badge.width / 2,
          badge.top + badge.height / 2,
          badge.width - badge.borderWidth * 2,
        ]);
      }
      expect(context.fillText).toHaveBeenCalledTimes(2);
      expect(context.fillRect).toHaveBeenCalledTimes(2);
    }
  );

  it('revokes the object URL and surfaces image decode failures', async () => {
    const error = new Error('Image decode failed');
    canvas.decode.mockRejectedValueOnce(error);
    await expect(composeMarks(originalBlob(), marks)).rejects.toBe(error);
    expect(canvas.revokeUrl).toHaveBeenCalledWith(OBJECT_URL);
  });

  it('revokes the object URL and rejects when there is no 2D context', async () => {
    canvas.getContext.mockReturnValueOnce(null);
    await expect(composeMarks(originalBlob(), marks)).rejects.toThrow('Unable to create a canvas');
    expect(canvas.revokeUrl).toHaveBeenCalledWith(OBJECT_URL);
  });

  it('revokes the object URL and rejects when the canvas returns no PNG blob', async () => {
    canvas.toBlob.mockImplementationOnce((callback) => callback(null));
    await expect(composeMarks(originalBlob(), marks)).rejects.toThrow(
      'Unable to encode the Live annotation PNG'
    );
    expect(canvas.revokeUrl).toHaveBeenCalledWith(OBJECT_URL);
  });

  it('rejects when the canvas returns an empty data URL', async () => {
    canvas.toDataURL.mockReturnValueOnce('data:,');
    await expect(composeMarks({ dataUrl: INPUT_DATA_URL }, marks)).rejects.toThrow(
      'Unable to encode the Live annotation PNG'
    );
    expect(canvas.createUrl).not.toHaveBeenCalled();
    expect(canvas.revokeUrl).not.toHaveBeenCalled();
  });
});

describe('pass pixel ratios', () => {
  const page = { url: 'https://shop.example.com/', scrollX: 0, scrollY: 0, viewportHeight: 600 };

  it('takes the ratio a capture renders at when the image has none stored', () => {
    expect(pagePixelRatio({ ...page, viewportWidth: 800, devicePixelRatio: 2 })).toBe(2);
    // A capture renders at ratio 2 at most, and at 1 at least (a zoomed-out window).
    expect(pagePixelRatio({ ...page, viewportWidth: 800, devicePixelRatio: 3 })).toBe(2);
    expect(pagePixelRatio({ ...page, viewportWidth: 1600, devicePixelRatio: 0.5 })).toBe(1);
  });

  it('steps down to 1, 0.75 and 0.5 below the current ratio', () => {
    expect(reducedPixelRatios(2)).toEqual([1, 0.75, 0.5]);
    expect(reducedPixelRatios(1.5)).toEqual([1, 0.75, 0.5]);
    expect(reducedPixelRatios(1)).toEqual([0.75, 0.5]);
    expect(reducedPixelRatios(0.75)).toEqual([0.5]);
    expect(reducedPixelRatios(0.5)).toEqual([]);
  });
});
