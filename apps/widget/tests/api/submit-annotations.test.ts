import { describe, expect, it, mock } from 'bun:test';
import { PAGE_MARK_LIMITS, type PageMark, type PageMarkPage } from '@shared/page-marks';
import {
  buildReportAnnotations,
  buildSubmitFormData,
  type MediaItem,
} from '../../src/api/submit-form';
import { bakePasses } from '../../src/capture/bake-passes';
import type { MediaData } from '../../src/api/submit-form';

const page: PageMarkPage = {
  url: 'https://shop.example.com/checkout',
  scrollX: 0,
  scrollY: 120,
  viewportWidth: 1280,
  viewportHeight: 720,
  devicePixelRatio: 2,
};

function marks(count: number, note?: string): PageMark[] {
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
    ...(note ? { note } : {}),
  }));
}

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

function pass(markCount: number, note?: string): MediaItem {
  return {
    dataUrl: PNG,
    mimeType: 'image/png',
    pageMarks: { page, marks: marks(markCount, note) },
  };
}

function submittedData(media: MediaItem[]) {
  const { formData } = buildSubmitFormData({
    title: 'Price is wrong',
    priority: 'medium',
    metadata: {},
    media,
  });
  return {
    formData,
    data: JSON.parse(formData.get('data') as string) as {
      annotations?: Record<string, unknown>;
      mediaMetadata: Array<{ filename: string }>;
    },
  };
}

describe('buildReportAnnotations', () => {
  it('omits the field when no item has marks or editor objects', () => {
    const { data } = submittedData([
      { dataUrl: PNG, mimeType: 'image/png' },
      { dataUrl: PNG, mimeType: 'image/png', annotations: { objects: [] } },
    ]);
    expect(data).not.toHaveProperty('annotations');
    expect(data).not.toHaveProperty('mediaAnnotations');
  });

  it('omits empty arrays and items without objects', () => {
    expect(buildReportAnnotations([pass(2)], ['screenshot-0.png'])).toEqual({
      version: 1,
      pageMarks: [{ filename: 'screenshot-0.png', page, marks: marks(2) }],
    });
    expect(
      buildReportAnnotations(
        [{ dataUrl: PNG, mimeType: 'image/png', annotations: { objects: [{ type: 'rect' }] } }],
        ['screenshot-0.png']
      )
    ).toEqual({
      version: 1,
      canvasAnnotations: [{ filename: 'screenshot-0.png', objects: [{ type: 'rect' }] }],
    });
  });

  it('correlates every entry with the uploaded file name and its media metadata', () => {
    const recording: MediaItem = {
      blob: new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/webm' }),
      mimeType: 'video/webm',
      source: 'recording',
    };
    // An earlier pass was deleted in the dialog, so the remaining items are numbered afresh.
    const media: MediaItem[] = [
      recording,
      { dataUrl: PNG, mimeType: 'image/png' },
      { ...pass(2), annotations: { objects: [{ type: 'image', data: { type: 'pixelate' } }] } },
      pass(1, 'Wrong total'),
    ];
    const { formData, data } = submittedData(media);

    const uploaded = [...formData.getAll('media'), ...formData.getAll('recording')].map(
      (entry) => (entry as File).name
    );
    const metadataNames = data.mediaMetadata.map((entry) => entry.filename);
    expect(data.annotations).toEqual({
      version: 1,
      pageMarks: [
        { filename: 'screenshot-2.png', page, marks: marks(2) },
        { filename: 'screenshot-3.png', page, marks: marks(1, 'Wrong total') },
      ],
      canvasAnnotations: [
        { filename: 'screenshot-2.png', objects: [{ type: 'image', data: { type: 'pixelate' } }] },
      ],
    });
    for (const { filename } of data.annotations?.pageMarks as Array<{ filename: string }>) {
      expect(uploaded).toContain(filename);
      expect(metadataNames).toContain(filename);
    }
    expect(metadataNames[3]).toBe('screenshot-3.png');
    expect(uploaded).toContain('recording-0.webm');
  });

  it('never sends a file ID', () => {
    const annotations = buildReportAnnotations([pass(1)], ['screenshot-0.png']);
    expect(JSON.stringify(annotations)).not.toContain('fileId');
  });

  it('drops editor JSON that would push the field past the server limit, keeping the marks', () => {
    const huge = 'x'.repeat(PAGE_MARK_LIMITS.maxAnnotationsBytes);
    const annotations = buildReportAnnotations(
      [{ ...pass(1), annotations: { objects: [{ type: 'image', src: huge }] } }],
      ['screenshot-0.png']
    );
    expect(annotations).toEqual({
      version: 1,
      pageMarks: [{ filename: 'screenshot-0.png', page, marks: marks(1) }],
    });
    expect(
      buildReportAnnotations(
        [{ dataUrl: PNG, mimeType: 'image/png', annotations: { objects: [{ src: huge }] } }],
        ['screenshot-0.png']
      )
    ).toBeUndefined();
  });

  it('stays within the bounds of the server schema for a full report', () => {
    const note = 'n'.repeat(PAGE_MARK_LIMITS.maxNoteLength);
    const media = [pass(25, note), pass(25, note), pass(25, note), pass(25, note)];
    const annotations = buildReportAnnotations(
      media,
      media.map((_, index) => `screenshot-${index}.png`)
    );
    const groups = annotations?.pageMarks ?? [];
    expect(groups).toHaveLength(4);
    expect(groups.every((group) => group.marks.length <= PAGE_MARK_LIMITS.maxMarksPerPass)).toBe(
      true
    );
    expect(groups.reduce((count, group) => count + group.marks.length, 0)).toBe(
      PAGE_MARK_LIMITS.maxMarksPerReport
    );
    expect(new TextEncoder().encode(JSON.stringify(annotations)).byteLength).toBeLessThan(
      PAGE_MARK_LIMITS.maxAnnotationsBytes
    );
  });
});

describe('bakePasses', () => {
  const baked = 'data:image/png;base64,YmFrZWQ=';

  it('bakes only marked items into copies and keeps their marks for the payload', async () => {
    const compose = mock(async (_image: MediaData, _marks: readonly PageMark[]) => ({
      dataUrl: baked,
    }));
    const plain: MediaItem = { dataUrl: PNG, mimeType: 'image/png' };
    const marked = pass(2);
    const result = await bakePasses([plain, marked], 1024, compose);

    expect(compose).toHaveBeenCalledTimes(1);
    expect(compose.mock.calls[0]).toEqual([marked, marked.pageMarks?.marks ?? []]);
    expect(result).toEqual({
      ok: true,
      media: [plain, { ...marked, dataUrl: baked, blob: undefined, mimeType: 'image/png' }],
    });
    expect(marked.dataUrl).toBe(PNG);
  });

  it('preserves recovered numbered images without drawing their marks twice', async () => {
    const recovered = { ...pass(2), blob: undefined, dataUrl: baked, baked: true };
    const compose = mock(async () => ({ dataUrl: PNG }));
    expect(await bakePasses([recovered], 1024, compose)).toEqual({ ok: true, media: [recovered] });
    expect(compose).not.toHaveBeenCalled();
  });

  it('keeps blob images as blobs', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const result = await bakePasses([pass(1)], 1024, async () => ({ blob }));
    expect(result.ok && result.media[0]).toMatchObject({ blob, dataUrl: undefined });
  });

  it('accepts a padded PNG at the byte limit and rejects it one byte over', async () => {
    const item = { ...pass(1), imagePixelRatio: 0.5 };
    const compose = async () => ({ dataUrl: baked });
    const result = await bakePasses([item], 5, compose);
    if (!result.ok) throw new Error('Expected the five-byte image to fit');
    const file = submittedData(result.media).formData.get('media') as File;
    expect(file.type).toBe('image/png');
    expect(await file.text()).toBe('baked');
    expect(await bakePasses([item], 4, compose)).toEqual({ ok: false, index: 0, size: 5 });
  });

  it('bakes again at pixel ratios 1, 0.75 and 0.5 until the image fits', async () => {
    const sizes = [9, 7, 5, 3];
    const compose = mock(
      async (_image: MediaData, _marks: readonly PageMark[], _scale?: number) => ({
        blob: new Blob([new Uint8Array(sizes.shift() ?? 0)]),
      })
    );
    const marked = pass(2);
    const result = await bakePasses([marked], 4, compose);

    // The page has pixel ratio 2, so ratio 1 is half the image size.
    expect(compose.mock.calls.map(([, , scale]) => scale)).toEqual([undefined, 0.5, 0.375, 0.25]);
    expect(compose.mock.calls.every(([image]) => image === marked)).toBe(true);
    expect(result.ok && result.media[0]).toMatchObject({ pageMarks: marked.pageMarks });
    expect(result.ok && result.media[0].blob?.size).toBe(3);
  });

  it('continues a pass reduced at Done from its own ratio and stops at 0.5', async () => {
    const tooLarge = mock(
      async (_image: MediaData, _marks: readonly PageMark[], _scale?: number) => ({
        blob: new Blob([new Uint8Array(9)]),
      })
    );
    // The page has pixel ratio 2, but Done already stored the image at 1 or at 0.75.
    const atOne = { ...pass(1), imagePixelRatio: 1 };
    expect(await bakePasses([atOne], 4, tooLarge)).toEqual({ ok: false, index: 0, size: 9 });
    expect(tooLarge.mock.calls.map(([, , scale]) => scale)).toEqual([undefined, 0.75, 0.5]);

    tooLarge.mockClear();
    await bakePasses([{ ...pass(1), imagePixelRatio: 0.75 }], 4, tooLarge);
    expect(tooLarge.mock.calls.map(([, , scale]) => scale)).toEqual([undefined, 0.5 / 0.75]);

    // An image already at 0.5 has no step left.
    tooLarge.mockClear();
    await bakePasses([{ ...pass(1), imagePixelRatio: 0.5 }], 4, tooLarge);
    expect(tooLarge.mock.calls.map(([, , scale]) => scale)).toEqual([undefined]);
  });

  it('steps down from ratio 2 when the window ratio is higher', async () => {
    const compose = mock(
      async (_image: MediaData, _marks: readonly PageMark[], _scale?: number) => ({
        blob: new Blob([new Uint8Array(9)]),
      })
    );
    const marked = pass(1);
    const highDensity: MediaItem = {
      ...marked,
      pageMarks: { page: { ...page, devicePixelRatio: 3 }, marks: marked.pageMarks?.marks ?? [] },
    };

    await bakePasses([highDensity], 4, compose);

    // The capture rendered at ratio 2, its maximum: 1x, 0.75x and 0.5x of CSS pixels.
    expect(compose.mock.calls.map(([, , scale]) => scale)).toEqual([undefined, 0.5, 0.375, 0.25]);
  });

  it('sends the size of the baked image that is uploaded', async () => {
    const sizes = [9, 7, 3];
    const compose = mock(
      async (_image: MediaData, _marks: readonly PageMark[], _scale?: number) => ({
        blob: new Blob([new Uint8Array(sizes.shift() ?? 1)]),
      })
    );
    const reduced = { ...pass(1), width: 2560, height: 1441 };
    const fits = { ...pass(1), width: 1280, height: 720 };
    const result = await bakePasses([reduced, fits], 4, compose);
    if (!result.ok) throw new Error('Expected the passes to fit');

    // Ratio 0.75 of an image at ratio 2 is 0.375 of its size, rounded as the canvas rounds it.
    expect(compose.mock.calls[2][2]).toBe(0.375);
    const { data } = submittedData(result.media);
    expect(data.mediaMetadata).toMatchObject([
      { width: 960, height: 540 },
      { width: 1280, height: 720 },
    ]);
  });

  it('never submits the stored pixel ratio of a pass image', () => {
    const { data } = submittedData([{ ...pass(1), imagePixelRatio: 0.75 }]);
    expect(JSON.stringify(data)).not.toContain('imagePixelRatio');
  });

  it('reports the first baked image over the screenshot size limit', async () => {
    const result = await bakePasses([pass(1), pass(1)], 4, async () => ({
      blob: new Blob([new Uint8Array(5)]),
    }));
    expect(result).toEqual({ ok: false, index: 0, size: 5 });
  });
});
