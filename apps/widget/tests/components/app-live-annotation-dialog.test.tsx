import { defaultCategorySettings } from '@shared/categories';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { render, type ComponentProps } from 'preact';
import type { PageMark } from '@shared/page-marks';
import type { FormData, WidgetDialog } from '../../src/components/WidgetDialog';
import type { AnnotationCanvas } from '../../src/annotate/AnnotationCanvas';
import type { CapturedMedia } from '../../src/components/ScreenshotManager';
import type { WidgetConfig } from '../../src/config';
import type { CaptureOptions } from '../../src/capture/screenshot';
import type { SendOptions, SubmitReportInput } from '../../src/api/submit';
import { buildSubmitFormData, type MediaData } from '../../src/api/submit-form';
import type { Box } from '../../src/lib/page-geometry';
import { draftStorage } from '../../src/storage/draft-storage';
import { liveAnnotationSession } from '../../src/storage/live-annotation-session';
import { t } from '../../src/i18n/index';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const PAGE_URL = 'https://shop.example.com/checkout';
const CLEAN = 'data:image/png;base64,Y2xlYW4=';
const BAKED = 'data:image/png;base64,YmFrZWQ=';
const realSetTimeout = setTimeout;
const originalImage = globalThis.Image;

const captureScreenshotWithArea = mock(async (_options?: CaptureOptions) => ({
  dataUrl: CLEAN,
  area: { left: 0, top: 0, width: 800, height: 600 },
}));
const composeMarks = mock(
  async (_image: MediaData, _marks: readonly PageMark[], _scale?: number): Promise<MediaData> => ({
    dataUrl: BAKED,
  })
);
const submitReport = mock(
  async (
    _input: SubmitReportInput,
    _options?: SendOptions
  ): Promise<{ success: boolean; queued?: boolean }> => ({ success: true })
);
const captureContext = mock(() => ({
  url: PAGE_URL,
  browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
  device: { type: 'desktop' as const, os: 'macOS' },
  viewport: { width: 800, height: 600, devicePixelRatio: 2 },
  timestamp: new Date().toISOString(),
}));

let lastDialogProps: ComponentProps<typeof WidgetDialog> | null = null;
let lastAnnotationProps: ComponentProps<typeof AnnotationCanvas> | null = null;
const WidgetDialogStub = (props: ComponentProps<typeof WidgetDialog>) => {
  lastDialogProps = props;
  return <div data-testid="widget-dialog" />;
};
const AnnotationCanvasStub = (props: ComponentProps<typeof AnnotationCanvas>) => {
  lastAnnotationProps = props;
  return <div data-testid="annotation" />;
};
function dialog(): ComponentProps<typeof WidgetDialog> {
  if (!lastDialogProps) throw new Error('The dialog is not open');
  return lastDialogProps;
}

let restoreDom: (() => void) | null = null;
let container: HTMLElement;

class MockImage {
  width = 800;
  height = 600;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => realSetTimeout(resolve, 0));
}

const FORM: FormData = {
  title: 'Checkout total',
  description: '',
  priority: 'medium',
  reporterEmail: '',
  reporterName: '',
};
const page = {
  url: PAGE_URL,
  scrollX: 0,
  scrollY: 0,
  viewportWidth: 800,
  viewportHeight: 600,
  devicePixelRatio: 1,
};
const rect = { x: 0.1, y: 0.1, width: 0.2, height: 0.1 };

function marks(count: number): PageMark[] {
  return Array.from({ length: count }, (_, index) => ({ number: index + 1, rect }));
}

function capturedPass(id: string, markCount: number): CapturedMedia {
  return {
    id,
    dataUrl: CLEAN,
    timestamp: new Date(),
    annotated: false,
    mimeType: 'image/png',
    width: 800,
    height: 600,
    pageMarks: { page, marks: marks(markCount) },
  };
}

function plainScreenshot(id: string): CapturedMedia {
  return {
    id,
    dataUrl: 'data:image/png;base64,cGxhaW4=',
    timestamp: new Date(),
    annotated: false,
    mimeType: 'image/png',
  };
}

async function seedDraft(media: CapturedMedia[]) {
  await draftStorage.save('proj_key', FORM, 'details', media);
}

async function renderApp(overrides: Partial<WidgetConfig> = {}) {
  const { defaultConfig } = await import('../../src/config');
  // @ts-expect-error - Query params in import for test isolation
  const { App } = await import('../../src/components/App?app-live-annotation-dialog');
  render(
    <App
      config={{
        ...defaultConfig,
        apiKey: 'proj_key',
        serverUrl: 'https://bugpin.example.com',
        ...overrides,
      }}
      deps={{
        WidgetDialog: WidgetDialogStub,
        AnnotationCanvas: AnnotationCanvasStub,
        captureScreenshotWithArea,
        captureContext,
        submitReport,
        composeMarks,
        isRecordingSupported: () => true,
      }}
    />,
    container
  );
  await settle();
}

async function openDialog() {
  document.dispatchEvent(new window.CustomEvent('bugpin:open'));
  await settle();
}

function bar(): HTMLElement | null {
  return container.querySelector('[data-live-annotation-bar]');
}

function press(label: string) {
  const found = Array.from(container.querySelectorAll('button')).find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  );
  if (!found) throw new Error(`No button "${label}"`);
  found.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function pageElement(box: Box, testId: string): HTMLElement {
  const element = document.body.appendChild(document.createElement('button'));
  element.setAttribute('data-testid', testId);
  element.getBoundingClientRect = () =>
    ({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;
  document.elementFromPoint = (() => element) as typeof document.elementFromPoint;
  return element;
}

async function placeMark(element: Element) {
  for (const type of ['pointerdown', 'pointerup']) {
    element.dispatchEvent(
      new window.PointerEvent(type, {
        clientX: 110,
        clientY: 110,
        button: 0,
        isPrimary: true,
        pointerId: 1,
        bubbles: true,
        cancelable: true,
      })
    );
  }
  await settle();
  const input = container.querySelector<HTMLTextAreaElement>(
    '[data-live-annotation-note] textarea'
  );
  if (input) {
    input.value = 'Check this element';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  input?.dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  );
  await settle();
}

beforeEach(() => {
  restoreDom = installDom(PAGE_URL);
  installFakeIndexedDB();
  window.localStorage.clear();
  container = document.createElement('div');
  container.setAttribute('data-bugpin-exclude', 'true');
  document.body.appendChild(container);
  globalThis.PointerEvent = window.PointerEvent;
  globalThis.Image = MockImage as unknown as typeof Image;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
  // The pass waits briefly for its UI to unmount before capturing.
  globalThis.setTimeout = ((handler: TimerHandler, timeout?: number) => {
    if (typeof timeout === 'number' && timeout > 0 && timeout <= 200) {
      if (typeof handler === 'function') handler();
      return 0 as never;
    }
    return realSetTimeout(handler, timeout);
  }) as typeof setTimeout;
  lastDialogProps = null;
  lastAnnotationProps = null;
  captureScreenshotWithArea.mockClear();
  composeMarks.mockClear();
  submitReport.mockClear();
});

afterEach(() => {
  render(null, container);
  restoreDom?.();
  restoreDom = null;
  globalThis.Image = originalImage;
  globalThis.setTimeout = realSetTimeout;
});

describe('the launcher seam', () => {
  it('starts a pass with the dialog closed and ends on the Live annotation tab', async () => {
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).not.toBeNull();
    expect(lastDialogProps).toBeNull();

    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(bar()).toBeNull();
    expect(dialog().activeTab).toBe('live-annotation');
    expect(dialog().media.filter((item) => item.pageMarks)).toHaveLength(1);
  });

  it('is refused while the report is being submitted', async () => {
    let finishUpload = () => undefined as void;
    submitReport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishUpload = () => resolve({ success: true });
        })
    );
    await seedDraft([capturedPass('a', 1)]);
    await renderApp();
    await openDialog();
    dialog().onSubmit(FORM, dialog().media);
    await settle();
    expect(submitReport).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).toBeNull();

    finishUpload();
    await settle();
    expect(bar()).toBeNull();
  });

  it('starts a pass again after a submit finishes', async () => {
    await seedDraft([capturedPass('a', 1)]);
    await renderApp();
    await openDialog();
    dialog().onSubmit(FORM, dialog().media);
    await settle();
    expect(submitReport).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).not.toBeNull();
  });

  it('starts a pass again after a submit is canceled', async () => {
    submitReport.mockImplementationOnce(
      (_input, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Upload canceled', 'AbortError'))
          );
        })
    );
    await seedDraft([capturedPass('a', 1)]);
    await renderApp();
    await openDialog();
    dialog().onSubmit(FORM, dialog().media);
    await settle();
    expect(dialog().isSubmitting).toBe(true);

    dialog().onCancelSubmit();
    await settle();
    expect(dialog().isSubmitting).toBe(false);

    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).not.toBeNull();
  });

  it('is refused when the feature is off', async () => {
    await renderApp({ enableLiveAnnotation: false });
    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).toBeNull();
    expect(lastDialogProps).toBeNull();
  });

  it('counts the passes of a saved draft against the report limit', async () => {
    await seedDraft([
      capturedPass('a', 25),
      capturedPass('b', 25),
      capturedPass('c', 25),
      capturedPass('d', 25),
    ]);
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    expect(bar()).toBeNull();
    expect(container.textContent).toContain(t('liveAnnotation.limitReached', { max: 100 }));
  });
});

describe('the report mark limit', () => {
  it('starts the next pass of a report with 90 marks with a cap of 10', async () => {
    await seedDraft([
      capturedPass('a', 25),
      capturedPass('b', 25),
      capturedPass('c', 25),
      capturedPass('d', 15),
    ]);
    await renderApp();
    await openDialog();
    expect(dialog().liveAnnotationMarksLeft).toBe(10);

    dialog().onStartLiveAnnotation?.();
    await settle();
    for (let index = 0; index < 11; index++) {
      await placeMark(
        pageElement({ left: 10 + index * 60, top: 100, width: 50, height: 30 }, `item-${index}`)
      );
    }
    expect(container.querySelectorAll('[data-live-annotation-pin]')).toHaveLength(10);
    expect(container.textContent).toContain(t('liveAnnotation.bar.markLimit', { max: 10 }));
  });

  it('resumes a stored pass with the cap of the report', async () => {
    await seedDraft([capturedPass('a', 25), capturedPass('b', 25), capturedPass('c', 25)]);
    liveAnnotationSession.save('proj_key', {
      url: PAGE_URL,
      scrollX: 0,
      scrollY: 0,
      mode: 'mark',
      touchTool: 'element',
      marks: Array.from({ length: 25 }, (_, index) => ({
        note: 'Check area',
        rect: { left: index, top: 10, width: 5, height: 5 },
      })),
    } as Parameters<typeof liveAnnotationSession.save>[1]);
    await renderApp();
    await settle();
    expect(bar()).not.toBeNull();
    expect(container.querySelectorAll('[data-live-annotation-pin]')).toHaveLength(25);

    render(null, container);
    await seedDraft([
      capturedPass('a', 25),
      capturedPass('b', 25),
      capturedPass('c', 25),
      capturedPass('d', 20),
    ]);
    liveAnnotationSession.save('proj_key', {
      url: PAGE_URL,
      scrollX: 0,
      scrollY: 0,
      mode: 'mark',
      touchTool: 'element',
      marks: Array.from({ length: 8 }, (_, index) => ({
        note: 'Check area',
        rect: { left: index, top: 10, width: 5, height: 5 },
      })),
    } as Parameters<typeof liveAnnotationSession.save>[1]);
    await renderApp();
    await settle();
    expect(container.querySelectorAll('[data-live-annotation-pin]')).toHaveLength(5);
  });

  it('refuses a new pass once the report holds 100 marks', async () => {
    await seedDraft([
      capturedPass('a', 25),
      capturedPass('b', 25),
      capturedPass('c', 25),
      capturedPass('d', 25),
    ]);
    await renderApp();
    await openDialog();
    expect(dialog().liveAnnotationMarksLeft).toBe(0);
    dialog().onStartLiveAnnotation?.();
    await settle();
    expect(bar()).toBeNull();
  });
});

describe('editing passes', () => {
  it('keeps note edits and deleted marks in the draft', async () => {
    await seedDraft([capturedPass('a', 3)]);
    await renderApp();
    await openDialog();
    const [pass] = dialog().media;
    dialog().onChangePassMarks?.('a', { page, marks: [{ number: 1, note: 'Total', rect }] }, true);
    await settle();
    expect(dialog().media[0]).toMatchObject({ id: 'a', dataUrl: pass.dataUrl });
    expect(dialog().media[0].pageMarks?.marks).toEqual([{ number: 1, note: 'Total', rect }]);
    const draft = await draftStorage.load('proj_key');
    expect(draft?.media[0].pageMarks?.marks).toEqual([{ number: 1, note: 'Total', rect }]);
  });

  it('opens a pass in the Annotation Editor with its marks as an overlay', async () => {
    await seedDraft([capturedPass('a', 2)]);
    await renderApp();
    await openDialog();
    dialog().onAnnotateMedia('a');
    await settle();
    expect(lastAnnotationProps?.screenshot).toBe(CLEAN);
    expect(lastAnnotationProps?.marks).toEqual(marks(2));

    lastAnnotationProps?.onSave('data:image/png;base64,ZnJvc3RlZA==', {
      objects: [{ type: 'image', data: { type: 'pixelate' } }],
    });
    await settle();
    const [item] = dialog().media;
    expect(item).toMatchObject({
      dataUrl: 'data:image/png;base64,ZnJvc3RlZA==',
      annotated: true,
      pageMarks: { page, marks: marks(2) },
    });
  });

  it('reopens an edited screenshot from its clean image with the drawings as objects', async () => {
    await seedDraft([capturedPass('a', 2)]);
    await renderApp();
    await openDialog();
    dialog().onAnnotateMedia('a');
    await settle();
    expect(lastAnnotationProps?.initial).toBeUndefined();

    const first = { objects: [{ type: 'Rect' }], sceneScale: 0.5 };
    lastAnnotationProps?.onSave('data:image/png;base64,Zmlyc3Q=', first);
    await settle();
    dialog().onAnnotateMedia('a');
    await settle();
    expect(lastAnnotationProps?.screenshot).toBe(CLEAN);
    expect(lastAnnotationProps?.initial).toEqual(first);

    // A second save still starts from the clean image, not from the first export.
    const second = { objects: [{ type: 'Rect' }, { type: 'Ellipse' }], sceneScale: 0.5 };
    lastAnnotationProps?.onSave('data:image/png;base64,c2Vjb25k', second);
    await settle();
    expect(dialog().media[0].dataUrl).toBe('data:image/png;base64,c2Vjb25k');
    dialog().onAnnotateMedia('a');
    await settle();
    expect(lastAnnotationProps?.screenshot).toBe(CLEAN);
    expect(lastAnnotationProps?.initial).toEqual(second);
  });
});

describe('leaving the page', () => {
  function unload(): boolean {
    const event = new window.Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('asks before a reload only while a report with content is open', async () => {
    await seedDraft([plainScreenshot('a')]);
    await renderApp();
    // The widget is closed and the draft is saved, so nothing would be lost.
    expect(unload()).toBe(false);

    await openDialog();
    expect(dialog().media).toHaveLength(1);
    expect(unload()).toBe(true);
  });

  it('does not ask for an open report that is still empty', async () => {
    await renderApp();
    await openDialog();
    expect(unload()).toBe(false);
  });
});

describe('submitting passes', () => {
  async function submit() {
    dialog().onSubmit(FORM, dialog().media);
    await settle();
  }

  it('bakes every pass into a copy, after the Annotation Editor output, before submitting', async () => {
    const recording: CapturedMedia = {
      id: 'recording-1',
      blob: new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/webm' }),
      timestamp: new Date(),
      annotated: false,
      mimeType: 'video/webm',
      source: 'recording',
    };
    await seedDraft([
      capturedPass('first', 2),
      plainScreenshot('plain'),
      recording,
      capturedPass('second', 3),
    ]);
    await renderApp({ enableScreenRecording: true });
    await openDialog();
    // The reporter deletes the earlier pass and redacts the other one in the Annotation Editor.
    dialog().onRemoveMedia('first');
    await settle();
    dialog().onAnnotateMedia('second');
    await settle();
    lastAnnotationProps?.onSave('data:image/png;base64,ZnJvc3RlZA==', {
      objects: [{ type: 'image', data: { type: 'pixelate' } }],
    });
    await settle();
    await submit();

    expect(composeMarks).toHaveBeenCalledTimes(1);
    const [image, bakedMarks] = composeMarks.mock.calls[0];
    // The badges are drawn over the editor output, so frosted regions end up under them.
    expect(image.dataUrl).toBe('data:image/png;base64,ZnJvc3RlZA==');
    expect(bakedMarks).toEqual(marks(3));

    const [[input]] = submitReport.mock.calls;
    expect(input.media?.map((item) => item.dataUrl ?? 'blob')).toEqual([
      'data:image/png;base64,cGxhaW4=',
      'blob',
      BAKED,
    ]);
    const { formData } = buildSubmitFormData(input);
    const data = JSON.parse(formData.get('data') as string);
    const uploaded = [...formData.getAll('media'), ...formData.getAll('recording')].map(
      (entry) => (entry as File).name
    );
    expect(data.annotations).toEqual({
      version: 1,
      pageMarks: [{ filename: 'screenshot-2.png', page, marks: marks(3) }],
      canvasAnnotations: [
        { filename: 'screenshot-2.png', objects: [{ type: 'image', data: { type: 'pixelate' } }] },
      ],
    });
    expect(uploaded).toContain('screenshot-2.png');
    expect(data.mediaMetadata[2].filename).toBe('screenshot-2.png');
    expect(uploaded).toEqual(['screenshot-0.png', 'screenshot-2.png', 'recording-1.webm']);
  });

  const tooLarge = async () => ({
    blob: new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'image/png' }),
  });

  it('submits a pass baked again at a lower resolution when the full-size bake is too large', async () => {
    composeMarks.mockImplementationOnce(tooLarge);
    await seedDraft([capturedPass('pass', 2)]);
    await renderApp({ maxScreenshotSize: 1024 * 1024 });
    await openDialog();
    await submit();

    // The page has pixel ratio 1, so the next step scales the image to 0.75.
    expect(composeMarks.mock.calls.map(([, bakedMarks, scale]) => [bakedMarks, scale])).toEqual([
      [marks(2), undefined],
      [marks(2), 0.75],
    ]);
    expect(dialog().oversizedPass).toBeNull();
    const [[input]] = submitReport.mock.calls;
    expect(input.media?.[0].dataUrl).toBe(BAKED);
    const data = JSON.parse(buildSubmitFormData(input).formData.get('data') as string);
    expect(data.annotations.pageMarks).toEqual([
      { filename: 'screenshot-0.png', page, marks: marks(2) },
    ]);
    expect(dialog().media[0]).toMatchObject({ id: 'pass', dataUrl: CLEAN });
  });

  it('bakes a pass reduced at Done from the ratio Done left it at', async () => {
    const small = async () => ({ dataUrl: 'data:image/png;base64,YQ==' });
    // Done reduces the 5-byte capture to ratio 0.75, and the full-size bake at submit is too large.
    composeMarks
      .mockImplementationOnce(small)
      .mockImplementationOnce(async () => ({ dataUrl: BAKED }))
      .mockImplementationOnce(small);
    await renderApp({ maxScreenshotSize: 4 });
    document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
    await settle();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(dialog().media[0]).toMatchObject({ imagePixelRatio: 0.75, width: 800, height: 600 });

    await submit();

    // From ratio 0.75 the next step is 0.5, not 0.75 again as for a pass at the page's ratio 1.
    expect(composeMarks.mock.calls.map(([, , scale]) => scale)).toEqual([
      0.75,
      undefined,
      0.5 / 0.75,
    ]);
    const [[input]] = submitReport.mock.calls;
    const data = JSON.parse(buildSubmitFormData(input).formData.get('data') as string);
    expect(data.mediaMetadata[0]).toMatchObject({ width: 533, height: 400 });
  });

  it('keeps the clean images and shows the oversized message when every bake is too large', async () => {
    for (let step = 0; step < 3; step++) composeMarks.mockImplementationOnce(tooLarge);
    await seedDraft([plainScreenshot('plain'), capturedPass('pass', 2)]);
    await renderApp({ maxScreenshotSize: 1024 * 1024 });
    await openDialog();
    dialog().onActiveTabChange('details');
    await settle();
    await submit();

    expect(composeMarks.mock.calls.map(([, , scale]) => scale)).toEqual([undefined, 0.75, 0.5]);
    expect(submitReport).not.toHaveBeenCalled();
    expect(dialog().oversizedPass).toEqual({ id: 'pass', sizeMb: 2, limitMb: 1 });
    expect(dialog().activeTab).toBe('live-annotation');
    expect(dialog().isSubmitting).toBe(false);
    expect(dialog().media[1]).toMatchObject({ id: 'pass', dataUrl: CLEAN });

    // Deleting a mark changes the baked image, so the message goes away.
    dialog().onChangePassMarks?.('pass', { page, marks: marks(1) }, true);
    await settle();
    expect(dialog().oversizedPass).toBeNull();
  });

  it('neither sends nor queues a report canceled while its passes are baked', async () => {
    let finishBake = () => undefined as void;
    composeMarks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBake = () => resolve({ dataUrl: BAKED });
        })
    );
    await seedDraft([capturedPass('pass', 1)]);
    await renderApp();
    await openDialog();
    dialog().onSubmit(FORM, dialog().media);
    await settle();
    expect(composeMarks).toHaveBeenCalledTimes(1);

    dialog().onCancelSubmit();
    finishBake();
    await settle();
    expect(submitReport).not.toHaveBeenCalled();
    expect(dialog().isSubmitting).toBe(false);
    expect(dialog().media[0]).toMatchObject({ id: 'pass', dataUrl: CLEAN });
  });

  it('submits marked screenshots as plain ones when the feature is off', async () => {
    await seedDraft([capturedPass('pass', 2)]);
    await renderApp({ enableLiveAnnotation: false });
    await openDialog();
    await submit();

    expect(composeMarks).not.toHaveBeenCalled();
    const [[input]] = submitReport.mock.calls;
    expect(input.media?.[0]).not.toHaveProperty('pageMarks');
    expect(input.media?.[0].dataUrl).toBe(CLEAN);
  });
});

it('submits custom Feedback images and notes without diagnostics or technical mark context', async () => {
  const custom = {
    ...defaultCategorySettings().categories[0],
    id: 'survey',
    preset: 'custom' as const,
    destination: 'feedback' as const,
    diagnostics: true,
    public: true,
  };
  await renderApp({ categories: [custom] });
  await openDialog();
  const image = capturedPass('marked', 1);
  image.imagePixelRatio = 2;
  image.pageMarks = {
    page,
    marks: [{ number: 1, rect, note: 'Here', element: { selector: '#buy', tag: 'button' } }],
  };
  dialog().onSubmit(FORM, [image]);
  await settle();
  const [[input]] = submitReport.mock.calls;
  expect(input.expectedDestination).toBe('feedback');
  expect(input.metadata).toBeUndefined();
  expect(input.media?.[0].dataUrl).toBe(BAKED);
  expect(input.media?.[0].imagePixelRatio).toBeUndefined();
  expect(input.media?.[0].pageMarks).toEqual({ marks: [{ number: 1, rect, note: 'Here' }] });
});

it('keeps unsent page marks through the chooser only for a diagnostic form', async () => {
  const categories = defaultCategorySettings()
    .categories.slice(0, 2)
    .map((item) => ({ ...item, public: true }));
  await renderApp({ categories });
  document.dispatchEvent(new window.CustomEvent('bugpin:live-annotation'));
  await settle();
  await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
  press(t('liveAnnotation.bar.done'));
  await settle();
  press(t('aria.close'));
  await settle();
  press(t('closeConfirm.saveDraftButton'));
  await settle();
  const saved = await draftStorage.load('proj_key');
  const persisted = saved?.media[0]?.pageMarks;
  expect(persisted?.page).toBeUndefined();
  expect(persisted?.marks[0]?.element).toBeUndefined();
  expect(persisted?.marks[0]?.note).toBe('Check this element');
  await openDialog();
  const choice = Array.from(container.querySelectorAll('button')).find((el) =>
    el.textContent?.includes('Bug Report')
  );
  if (!choice) throw new Error('Missing Bug Report choice');
  choice.click();
  await settle();
  expect(dialog().media[0]?.pageMarks?.page?.url).toBe(PAGE_URL);
  dialog().onChangeCategory?.();
  await settle();
  const feature = Array.from(container.querySelectorAll('button')).find((el) =>
    el.textContent?.includes('Feature Request')
  );
  if (!feature) throw new Error('Missing Feature Request choice');
  feature.click();
  await settle();
  expect(dialog().media[0]?.pageMarks).toEqual(persisted);
});
