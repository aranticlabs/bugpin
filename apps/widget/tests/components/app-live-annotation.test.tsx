import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { render, type ComponentProps } from 'preact';
import type { FormData, WidgetDialog } from '../../src/components/WidgetDialog';
import type { CapturedMedia } from '../../src/components/ScreenshotManager';
import type { WidgetConfig } from '../../src/config';
import type { CaptureOptions } from '../../src/capture/screenshot';
import type { Box } from '../../src/lib/page-geometry';
import type { MediaData } from '../../src/api/submit-form';
import type { PageMark } from '@shared/page-marks';
import { draftStorage } from '../../src/storage/draft-storage';
import { liveAnnotationSession } from '../../src/storage/live-annotation-session';
import { t } from '../../src/i18n/index';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const PAGE_URL = 'https://shop.example.com/checkout';
const SESSION_KEY = 'bugpin-live-annotation-proj_key';
const realSetTimeout = setTimeout;
const originalImage = globalThis.Image;

const captureScreenshot = mock(async () => 'data:image/png;base64,abc');
const captureScreenshotWithArea = mock(async (_options?: CaptureOptions) => ({
  dataUrl: 'data:image/png;base64,abc',
  area: { left: 0, top: 0, width: 800, height: 600 },
}));
const navigate = mock((_href: string) => undefined);
/** Scales the capture down: a 3-byte image unless a test makes a scale fit */
const scaleDown = async (
  _image: MediaData,
  _marks: readonly PageMark[],
  _scale?: number
): Promise<MediaData> => ({ dataUrl: 'data:image/png;base64,YWJj' });
const composeMarks = mock(scaleDown);

let lastDialogProps: ComponentProps<typeof WidgetDialog> | null = null;
function dialogProps(): ComponentProps<typeof WidgetDialog> | null {
  return lastDialogProps;
}
const WidgetDialogStub = (props: ComponentProps<typeof WidgetDialog>) => {
  lastDialogProps = props;
  return <div data-testid="widget-dialog" />;
};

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

async function config(overrides: Partial<WidgetConfig> = {}): Promise<WidgetConfig> {
  const { defaultConfig } = await import('../../src/config');
  return {
    ...defaultConfig,
    apiKey: 'proj_key',
    serverUrl: 'https://bugpin.example.com',
    ...overrides,
  };
}

async function renderApp(overrides: Partial<WidgetConfig> = {}) {
  // @ts-expect-error - Query params in import for test isolation
  const { App } = await import('../../src/components/App?app-live-annotation');
  render(
    <App
      config={await config(overrides)}
      deps={{
        WidgetDialog: WidgetDialogStub,
        captureScreenshot,
        captureScreenshotWithArea,
        composeMarks,
        navigate,
      }}
    />,
    container
  );
  await settle();
}

function bar(): HTMLElement | null {
  return container.querySelector('[data-live-annotation-bar]');
}

function pins(): Element[] {
  return Array.from(container.querySelectorAll('[data-live-annotation-pin]'));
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

async function placeMark(element: Element, note = 'Check this element') {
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
  const input = container.querySelector(
    '[data-live-annotation-note] textarea'
  ) as HTMLTextAreaElement;
  if (note) {
    input.value = note;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle();
  }
  input.dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  );
  await settle();
}

async function openDialogAndStartPass() {
  document.dispatchEvent(new window.CustomEvent('bugpin:open'));
  await settle();
  expect(lastDialogProps).not.toBeNull();
  dialogProps()?.onStartLiveAnnotation?.();
  await settle();
}

beforeEach(() => {
  restoreDom = installDom(PAGE_URL);
  installFakeIndexedDB();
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
  captureScreenshot.mockClear();
  captureScreenshotWithArea.mockClear();
  composeMarks.mockClear();
  composeMarks.mockImplementation(scaleDown);
  navigate.mockClear();
});

afterEach(() => {
  render(null, container);
  restoreDom?.();
  restoreDom = null;
  globalThis.Image = originalImage;
  globalThis.setTimeout = realSetTimeout;
});

describe('Live annotation entry', () => {
  it('offers the Live annotation tab only when the feature is on', async () => {
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:open'));
    await settle();
    expect(dialogProps()?.liveAnnotationEnabled).toBe(true);

    render(null, container);
    lastDialogProps = null;
    await renderApp({ enableLiveAnnotation: false });
    document.dispatchEvent(new window.CustomEvent('bugpin:open'));
    await settle();
    expect(dialogProps()?.liveAnnotationEnabled).toBe(false);
  });

  it('closes the dialog and shows the marking bar', async () => {
    await renderApp();
    await openDialogAndStartPass();

    expect(container.querySelector('[data-testid="widget-dialog"]')).toBeNull();
    expect(bar()).not.toBeNull();
    // The launcher is hidden too, and BugPin.close() does not discard the pass.
    expect(
      container.querySelector('button[aria-label]')?.closest('[data-live-annotation-bar]')
    ).not.toBeNull();
    document.dispatchEvent(new window.CustomEvent('bugpin:close'));
    await settle();
    expect(bar()).not.toBeNull();
  });
});

describe('finishing a pass', () => {
  it('captures the viewport with DOM capture and opens the Live annotation tab', async () => {
    await renderApp({ captureMethod: 'fullpage', useScreenCaptureAPI: true });
    await openDialogAndStartPass();
    const target = pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy');
    await placeMark(target, 'Price is wrong');

    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(captureScreenshot).not.toHaveBeenCalled();
    expect(captureScreenshotWithArea).toHaveBeenCalledWith({
      method: 'visible',
      useScreenCaptureAPI: false,
      viewportOffset: { x: 0, y: 0 },
      beforeRender: expect.any(Function),
    });
    expect(composeMarks).not.toHaveBeenCalled();
    expect(bar()).toBeNull();
    expect(dialogProps()?.activeTab).toBe('live-annotation');
    const [item] = dialogProps()?.media as CapturedMedia[];
    expect(item).toMatchObject({ dataUrl: 'data:image/png;base64,abc', mimeType: 'image/png' });
    expect(item.pageMarks?.page).toMatchObject({ url: PAGE_URL, scrollX: 0, scrollY: 0 });
    const [mark, ...rest] = item.pageMarks?.marks ?? [];
    expect(rest).toEqual([]);
    expect(mark).toMatchObject({
      number: 1,
      note: 'Price is wrong',
      element: {
        selector: '[data-testid="buy"]',
        tag: 'button',
        testAttribute: { name: 'data-testid', value: 'buy' },
      },
    });
    const expected = { x: 0.125, y: 1 / 6, width: 0.1, height: 0.05 };
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(mark.rect[key]).toBeCloseTo(expected[key], 10);
    }
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  function highDensityViewport() {
    window.devicePixelRatio = 2;
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 800 });
  }

  it('finishes the pass at a lower resolution when the full-size capture is too large', async () => {
    highDensityViewport();
    // A 2-byte capture, a 3-byte image at pixel ratio 1 and a 1-byte one at 0.75
    composeMarks.mockImplementation(async (_image, _marks, scale) => ({
      dataUrl: scale === 0.375 ? 'data:image/png;base64,YQ==' : 'data:image/png;base64,YWJj',
    }));
    await renderApp({ maxScreenshotSize: 1 });
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'), 'Note');

    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(composeMarks.mock.calls).toEqual([
      [{ dataUrl: 'data:image/png;base64,abc' }, [], 0.5],
      [{ dataUrl: 'data:image/png;base64,abc' }, [], 0.375],
    ]);
    expect(bar()).toBeNull();
    expect(container.textContent).not.toContain(
      t('liveAnnotation.bar.tooLarge', { size: 0, limit: 0 }).slice(0, 20)
    );
    const [item] = dialogProps()?.media as CapturedMedia[];
    expect(item.dataUrl).toBe('data:image/png;base64,YQ==');
    expect(item.pageMarks?.page.devicePixelRatio).toBe(2);
    // A later bake at submit continues below this ratio.
    expect(item.imagePixelRatio).toBe(0.75);
    const [mark] = item.pageMarks?.marks ?? [];
    expect(mark).toMatchObject({ number: 1, note: 'Note' });
    const expected = { x: 0.125, y: 1 / 6, width: 0.1, height: 0.05 };
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(mark.rect[key]).toBeCloseTo(expected[key], 10);
    }
  });

  it('keeps the pass and its marks when even the lowest resolution is too large', async () => {
    highDensityViewport();
    await renderApp({ maxScreenshotSize: 1 });
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));

    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(composeMarks.mock.calls.map(([, , scale]) => scale)).toEqual([0.5, 0.375, 0.25]);
    expect(bar()).not.toBeNull();
    expect(pins()).toHaveLength(1);
    expect(container.textContent).toContain(
      t('liveAnnotation.bar.tooLarge', { size: 0, limit: 0 })
    );
    expect(container.textContent).not.toContain('1x');
    expect(window.sessionStorage.getItem(SESSION_KEY)).not.toBeNull();

    press(t('liveAnnotation.bar.tryAgain'));
    await settle();
    expect(captureScreenshotWithArea).toHaveBeenCalledTimes(2);
    expect(pins()).toHaveLength(1);
  });

  it('reduces to 1x, 0.75x and 0.5x of the ratio the capture rendered at', async () => {
    // The window has pixel ratio 3, but a capture renders at ratio 2 at most.
    window.devicePixelRatio = 3;
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 800 });
    await renderApp({ maxScreenshotSize: 1 });
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));

    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(composeMarks.mock.calls.map(([, , scale]) => scale)).toEqual([0.5, 0.375, 0.25]);

    // A capture that reports its own ratio, lowered for canvas limits, steps down from it.
    composeMarks.mockClear();
    captureScreenshotWithArea.mockImplementationOnce(async () => ({
      dataUrl: 'data:image/png;base64,abc',
      area: { left: 0, top: 0, width: 800, height: 600 },
      pixelRatio: 1.5,
    }));
    press(t('liveAnnotation.bar.tryAgain'));
    await settle();
    expect(composeMarks.mock.calls.map(([, , scale]) => scale)).toEqual([1 / 1.5, 0.5, 0.5 / 1.5]);
  });

  it('saves the draft with the captured pass before following a link', async () => {
    await renderApp();
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    press(t('liveAnnotation.bar.interact'));
    await settle();

    const link = document.body.appendChild(document.createElement('a'));
    link.href = '/orders';
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    // Saves stay pending until released, then go to the real storage.
    const save = draftStorage.save;
    const pending: Array<() => void> = [];
    draftStorage.save = mock(
      (...args: Parameters<typeof save>) =>
        new Promise<void>((resolve, reject) => {
          pending.push(() => save.apply(draftStorage, args).then(resolve, reject));
        })
    ) as unknown as typeof draftStorage.save;
    try {
      press(t('liveAnnotation.bar.captureFirst'));
      await settle();
      expect(pending.length).toBeGreaterThan(0);
      expect(navigate).not.toHaveBeenCalled();

      pending.splice(0).forEach((release) => release());
      await settle();
    } finally {
      draftStorage.save = save;
    }

    expect(navigate).toHaveBeenCalledWith('https://shop.example.com/orders');
    const draft = await draftStorage.load('proj_key');
    expect(draft?.activeTab).toBe('live-annotation');
    expect(draft?.media).toHaveLength(1);
    expect(draft?.media[0].pageMarks?.marks).toHaveLength(1);
  });

  it('warns again before a reload once the report changes after a link that stayed on the page', async () => {
    const unload = () => {
      const event = new window.Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await renderApp();
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    press(t('liveAnnotation.bar.interact'));
    await settle();

    // A fragment link keeps this document loaded, so the form comes back on the same page.
    const link = document.body.appendChild(document.createElement('a'));
    link.href = '#reviews';
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();
    expect(navigate).toHaveBeenCalledWith('https://shop.example.com/checkout#reviews');
    // The saved draft holds everything, so leaving now loses nothing.
    expect(unload()).toBe(false);

    const props = dialogProps();
    props?.onFormDataChange({ ...props.formData, title: 'Typed after the save' });
    await settle();
    expect(unload()).toBe(true);
  });
});

describe('a failed capture', () => {
  async function passAskingToLeave() {
    await renderApp();
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.href = '/orders';
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
  }

  function quietly<T>(run: () => Promise<T>): Promise<T> {
    const error = console.error;
    console.error = () => undefined;
    return run().finally(() => {
      console.error = error;
    });
  }

  it('keeps the pass and its marks when the screenshot throws on Done', async () => {
    captureScreenshotWithArea.mockImplementationOnce(async () => {
      throw new Error('capture failed');
    });
    await renderApp();
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));

    await quietly(async () => {
      press(t('liveAnnotation.bar.done'));
      await settle();
    });

    expect(bar()).not.toBeNull();
    expect(pins()).toHaveLength(1);
    expect(dialogProps()?.media ?? []).toHaveLength(0);
    expect(window.sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
  });

  it('does not follow the link when Capture first fails to capture', async () => {
    await passAskingToLeave();
    captureScreenshotWithArea.mockImplementationOnce(async () => {
      throw new Error('capture failed');
    });

    await quietly(async () => {
      press(t('liveAnnotation.bar.captureFirst'));
      await settle();
    });

    expect(navigate).not.toHaveBeenCalled();
    expect(bar()).not.toBeNull();
    expect(pins()).toHaveLength(1);
  });

  it('does not follow the link when Capture first cannot save the draft', async () => {
    await passAskingToLeave();
    const save = draftStorage.save;
    draftStorage.save = mock(async () => {
      throw new Error('quota exceeded');
    }) as unknown as typeof draftStorage.save;

    try {
      await quietly(async () => {
        press(t('liveAnnotation.bar.captureFirst'));
        await settle();
      });
    } finally {
      draftStorage.save = save;
    }

    expect(navigate).not.toHaveBeenCalled();
    // The capture itself succeeded, so it stays in the dialog instead of being lost.
    expect(dialogProps()?.media).toHaveLength(1);
  });
});

describe('starting and finishing safely', () => {
  it('keeps the dialog open when the draft cannot be saved before the pass', async () => {
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:open'));
    await settle();
    const save = draftStorage.save;
    draftStorage.save = mock(async () => {
      throw new Error('quota exceeded');
    }) as unknown as typeof draftStorage.save;
    const error = console.error;
    console.error = () => undefined;
    try {
      dialogProps()?.onStartLiveAnnotation?.();
      await settle();
    } finally {
      draftStorage.save = save;
      console.error = error;
    }

    expect(bar()).toBeNull();
    expect(container.querySelector('[data-testid="widget-dialog"]')).not.toBeNull();
  });

  it('enters marking only once the draft is saved', async () => {
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:open'));
    await settle();
    let resolveSave: () => void = () => undefined;
    const save = draftStorage.save;
    draftStorage.save = mock(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    ) as unknown as typeof draftStorage.save;
    try {
      dialogProps()?.onStartLiveAnnotation?.();
      await settle();
      expect(bar()).toBeNull();
      resolveSave();
      await settle();
    } finally {
      draftStorage.save = save;
    }

    expect(bar()).not.toBeNull();
  });

  it('also saves form edits made while the draft save was pending', async () => {
    await renderApp();
    document.dispatchEvent(new window.CustomEvent('bugpin:open'));
    await settle();
    const resolvers: Array<() => void> = [];
    const save = draftStorage.save;
    const saveMock = mock(
      (..._args: unknown[]) =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    draftStorage.save = saveMock as unknown as typeof draftStorage.save;
    try {
      dialogProps()?.onStartLiveAnnotation?.();
      await settle();
      const props = dialogProps();
      props?.onFormDataChange?.({ ...(props.formData as FormData), title: 'Typed meanwhile' });
      await settle();
      resolvers[0]?.();
      await settle();
      expect(bar()).toBeNull();
      resolvers[1]?.();
      await settle();
    } finally {
      draftStorage.save = save;
    }

    expect(saveMock).toHaveBeenCalledTimes(2);
    expect((saveMock.mock.calls[1]?.[1] as FormData).title).toBe('Typed meanwhile');
    expect(bar()).not.toBeNull();
  });

  it('does not accept a capture when the page changed route during it', async () => {
    await renderApp();
    await openDialogAndStartPass();
    await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
    captureScreenshotWithArea.mockImplementationOnce(async () => {
      window.History.prototype.pushState.call(window.history, {}, '', '/cart');
      return {
        dataUrl: 'data:image/png;base64,abc',
        area: { left: 0, top: 0, width: 800, height: 600 },
      };
    });

    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(dialogProps()?.media ?? []).toHaveLength(0);
    expect(window.sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(bar()).not.toBeNull();
  });
});

describe('canceling a pass', () => {
  for (const how of ['Cancel', 'Escape']) {
    it(`discards the pass with ${how} after the confirmation and returns to the dialog`, async () => {
      await renderApp();
      await openDialogAndStartPass();
      await placeMark(pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy'));
      expect(window.sessionStorage.getItem(SESSION_KEY)).not.toBeNull();

      if (how === 'Cancel') press(t('liveAnnotation.bar.cancel'));
      else {
        document.body.dispatchEvent(
          new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      }
      await settle();
      expect(bar()).not.toBeNull();
      expect(pins()).toHaveLength(1);

      press(t('liveAnnotation.bar.discard'));
      await settle();

      expect(bar()).toBeNull();
      expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
      expect(dialogProps()?.activeTab).toBe('live-annotation');
      expect(dialogProps()?.media).toEqual([]);
    });
  }
});

describe('a pass after a full page load', () => {
  function storePass() {
    liveAnnotationSession.save('proj_key', {
      url: PAGE_URL,
      scrollX: 0,
      scrollY: 200,
      mode: 'mark',
      touchTool: 'element',
      marks: [{ rect: { left: 10, top: 10, width: 40, height: 40 }, note: 'Here' }],
    });
  }

  it('reopens the pass with its marks', async () => {
    storePass();
    await renderApp();

    expect(bar()).not.toBeNull();
    expect(pins()).toHaveLength(1);
  });

  it('ignores and clears a stored pass when the feature is off', async () => {
    storePass();
    await renderApp({ enableLiveAnnotation: false });

    expect(bar()).toBeNull();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('opens the dialog on the Live annotation tab after Done', async () => {
    storePass();
    await renderApp();

    press(t('liveAnnotation.bar.done'));
    await settle();

    expect(dialogProps()?.activeTab).toBe('live-annotation');
    expect(dialogProps()?.media).toHaveLength(1);
  });
});

describe('WidgetDialog Live annotation tab', () => {
  async function renderDialog(liveAnnotationEnabled: boolean, onStart = mock(() => undefined)) {
    const { WidgetDialog: RealDialog } = await import('../../src/components/WidgetDialog');
    let activeTab = 'details';
    const draw = () =>
      render(
        <RealDialog
          onClose={() => undefined}
          onSubmit={() => undefined}
          onCaptureScreenshot={() => undefined}
          onAnnotateMedia={() => undefined}
          media={[]}
          onAddMedia={() => undefined}
          onRemoveMedia={() => undefined}
          isSubmitting={false}
          uploadProgress={null}
          onCancelSubmit={() => undefined}
          isCapturing={false}
          enableAnnotation
          activeTab={activeTab}
          onActiveTabChange={(tab) => {
            activeTab = tab;
            draw();
          }}
          formData={{
            title: '',
            description: '',
            priority: 'medium',
            reporterEmail: '',
            reporterName: '',
          }}
          onFormDataChange={() => undefined}
          showScreenCaptureConsent={false}
          onConsentConfirm={() => undefined}
          onConsentCancel={() => undefined}
          oversizedCapture={null}
          onDismissOversizedCapture={() => undefined}
          liveAnnotationEnabled={liveAnnotationEnabled}
          onStartLiveAnnotation={onStart}
        />,
        container
      );
    draw();
    await settle();
    return onStart;
  }

  function tabLabels(): string[] {
    return Array.from(container.querySelectorAll('[role="tab"]')).map(
      (tab) => tab.textContent?.trim() ?? ''
    );
  }

  it('shows the tab between Screenshots and Recordings with the start button', async () => {
    const onStart = await renderDialog(true);

    expect(tabLabels()).toEqual([
      t('dialog.tabs.details'),
      t('dialog.tabs.media'),
      t('dialog.tabs.liveAnnotation'),
      t('dialog.tabs.recording'),
    ]);
    (container.querySelector('#tab-live-annotation') as HTMLElement).dispatchEvent(
      new window.MouseEvent('click', { bubbles: true })
    );
    await settle();
    press(t('liveAnnotation.start'));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('hides the tab when the feature is off', async () => {
    await renderDialog(false);

    expect(tabLabels()).not.toContain(t('dialog.tabs.liveAnnotation'));
  });
});

describe('Live annotation from Quick Actions', () => {
  async function selectPass() {
    container.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
    await settle();
    press(t('dialog.tabs.liveAnnotation'));
    await settle();
  }

  it('keeps discard confirmation and restores focus, then opens the completed pass on its own tab', async () => {
    await renderApp({ enableQuickActions: true });
    const target = pageElement({ left: 100, top: 100, width: 80, height: 30 }, 'buy');
    await selectPass();
    expect(bar()).not.toBeNull();
    await placeMark(target);
    press(t('liveAnnotation.bar.cancel'));
    await settle();
    expect(bar()).not.toBeNull();
    press(t('liveAnnotation.bar.discard'));
    await settle();
    expect(document.activeElement).toBe(container.querySelector('[aria-haspopup="menu"]'));
    expect(lastDialogProps).toBeNull();
    await selectPass();
    await placeMark(target);
    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(dialogProps()?.activeTab).toBe('live-annotation');
    expect(dialogProps()?.media).toHaveLength(1);
  });

  it('keeps form text and starts Live annotation with IndexedDB unavailable', async () => {
    // Use a fresh database handle so indexedDB.open fails.
    const modulePath = '../../src/storage/draft-storage?app-offline';
    const unavailable: typeof import('../../src/storage/draft-storage') = await import(modulePath);
    const key = 'bugpin-draft-proj_key';
    const fields = {
      title: 'Previous draft',
      description: '',
      priority: 'medium',
      reporterName: '',
      reporterEmail: '',
    };
    localStorage.setItem(key, JSON.stringify({ formData: fields, activeTab: 'details' }));
    const open = spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new Error('Unavailable');
    });
    const load = spyOn(draftStorage, 'load').mockImplementation(unavailable.draftStorage.load);
    const save = spyOn(draftStorage, 'save');
    try {
      await renderApp({ enableQuickActions: true });
      document.dispatchEvent(new window.CustomEvent('bugpin:open'));
      await settle();
      expect(dialogProps()?.formData).toEqual(fields);
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        t('toast.error.draftLoad')
      );
      dialogProps()?.onFormDataChange({ ...fields, title: 'Keep my changes' });
      await settle();
      dialogProps()?.onStartLiveAnnotation?.();
      await settle();
      expect(bar()).not.toBeNull();
      press(t('liveAnnotation.bar.cancel'));
      await settle();
      dialogProps()?.onClose();
      await settle();
      press(t('closeConfirm.saveDraftButton'));
      await settle();
      expect(container.querySelector('[data-testid="widget-dialog"]')).toBeNull();
      expect(localStorage.getItem(key)).toContain('Keep my changes');
      expect(save).not.toHaveBeenCalled();
      await selectPass();
      expect(bar()).not.toBeNull();
    } finally {
      open.mockRestore();
      load.mockRestore();
      save.mockRestore();
    }
  });

  it('blocks competing actions during startup and ignores an interrupted result', async () => {
    const pending = Promise.withResolvers<null>();
    const read = spyOn(draftStorage, 'load').mockImplementationOnce(() => pending.promise);
    try {
      await renderApp({ enableQuickActions: true });
      await selectPass();
      for (const event of [
        'bugpin:live-annotation',
        'bugpin:open',
        'bugpin:capture',
        'bugpin:close',
      ]) {
        document.dispatchEvent(new window.CustomEvent(event));
      }
      pending.resolve(null);
      await settle();
      expect(read).toHaveBeenCalledTimes(1);
      expect(bar()).toBeNull();
      expect(dialogProps()).toBeNull();
      expect(captureScreenshot).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(container.querySelector('[aria-haspopup="menu"]'));
    } finally {
      read.mockRestore();
    }
  });
});
