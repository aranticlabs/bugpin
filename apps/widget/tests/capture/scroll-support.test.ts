import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { canRenderScrollPositions, resetScrollSupport } from '../../src/capture/scroll-support';

const originalImage = globalThis.Image;
const originalDocument = globalThis.document;

/** Stands in for the browser: `pixel` is what the probe reads back from its canvas. */
function setBrowser(pixel: () => number[]) {
  const decode = mock(async () => {});
  globalThis.Image = class {
    src = '';
    decode = decode;
  } as unknown as typeof Image;
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ drawImage: () => {}, getImageData: () => ({ data: pixel() }) }),
    }),
  } as unknown as Document;
  return { decode };
}

beforeEach(() => resetScrollSupport());

afterEach(() => {
  resetScrollSupport();
  globalThis.Image = originalImage;
  globalThis.document = originalDocument;
});

describe('canRenderScrollPositions', () => {
  it('accepts a browser that shows the scrolled pixel', async () => {
    setBrowser(() => [0, 0, 0, 255]);

    expect(await canRenderScrollPositions()).toBe(true);
  });

  it.each([
    ['the unscrolled pixel', [255, 255, 255, 255]],
    ['nothing', [0, 0, 0, 0]],
  ])('rejects a browser that shows %s', async (_name, pixel) => {
    setBrowser(() => pixel);

    expect(await canRenderScrollPositions()).toBe(false);
  });

  it('rejects a browser that does not let the canvas be read', async () => {
    setBrowser(() => {
      throw new Error('tainted');
    });

    expect(await canRenderScrollPositions()).toBe(false);
  });

  it('probes again after a failed probe', async () => {
    const { decode } = setBrowser(() => [255, 255, 255, 255]);

    await canRenderScrollPositions();
    await canRenderScrollPositions();

    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('probes a supporting browser only once', async () => {
    const { decode } = setBrowser(() => [0, 0, 0, 255]);

    await canRenderScrollPositions();
    await canRenderScrollPositions();

    expect(decode).toHaveBeenCalledTimes(1);
  });
});
