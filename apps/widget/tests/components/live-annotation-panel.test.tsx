import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { render, type ComponentProps } from 'preact';
import type { PageMark } from '@shared/page-marks';
import { WidgetDialog } from '../../src/components/WidgetDialog';
import type { CapturedMedia, CapturedPageMarks } from '../../src/components/ScreenshotManager';
import { t } from '../../src/i18n/index';
import { installDom } from '../helpers/dom';

const realSetTimeout = setTimeout;
let restoreDom: (() => void) | null = null;
let container: HTMLElement;

const rect = { x: 0.1, y: 0.2, width: 0.25, height: 0.1 };
const page = {
  url: 'https://shop.example.com/checkout/payment?step=2',
  scrollX: 0,
  scrollY: 0,
  viewportWidth: 1280,
  viewportHeight: 720,
  devicePixelRatio: 1,
};

function marks(...notes: Array<string | undefined>): PageMark[] {
  return notes.map((note, index) => ({
    number: index + 1,
    rect,
    ...(note ? { note } : {}),
    ...(index === 0
      ? {
          element: {
            selector: 'button.pay',
            tag: 'button',
            testAttribute: { name: 'data-testid', value: 'pay' },
          },
        }
      : {}),
  }));
}

function item(id: string, extra: Partial<CapturedMedia> = {}): CapturedMedia {
  return {
    id,
    dataUrl: 'data:image/png;base64,AA==',
    timestamp: new Date('2026-12-07T10:00:00Z'),
    annotated: false,
    mimeType: 'image/png',
    width: 1280,
    height: 720,
    ...extra,
  } as CapturedMedia;
}

const plain = item('plain');
const upload = item('upload', { mimeType: 'image/jpeg' });
const firstPass = item('pass-1', { pageMarks: { page, marks: marks('Pay button', undefined) } });
const secondPass = item('pass-2', {
  pageMarks: { page: { ...page, url: 'https://shop.example.com/' }, marks: marks('Logo') },
});
const clip = item('clip', {
  mimeType: 'video/webm',
  dataUrl: undefined,
  blob: new Blob([new Uint8Array([1])], { type: 'video/webm' }),
});

type DialogProps = ComponentProps<typeof WidgetDialog>;

function dialogProps(overrides: Partial<DialogProps> = {}): DialogProps {
  return {
    onClose: () => undefined,
    onSubmit: () => undefined,
    onCaptureScreenshot: () => undefined,
    onAnnotateMedia: () => undefined,
    media: [plain, firstPass, upload, secondPass, clip],
    onAddMedia: () => undefined,
    onRemoveMedia: () => undefined,
    isSubmitting: false,
    uploadProgress: null,
    onCancelSubmit: () => undefined,
    isCapturing: false,
    enableAnnotation: true,
    activeTab: 'live-annotation',
    onActiveTabChange: () => undefined,
    formData: {
      title: '',
      description: '',
      priority: 'medium',
      reporterEmail: '',
      reporterName: '',
    },
    onFormDataChange: () => undefined,
    showScreenCaptureConsent: false,
    onConsentConfirm: () => undefined,
    onConsentCancel: () => undefined,
    oversizedCapture: null,
    onDismissOversizedCapture: () => undefined,
    liveAnnotationEnabled: true,
    ...overrides,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => realSetTimeout(resolve, 0));
}

async function show(overrides: Partial<DialogProps> = {}) {
  render(<WidgetDialog {...dialogProps(overrides)} />, container);
  await settle();
}

function tabs(): Array<{ id: string | null; text: string }> {
  return Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => ({
    id: tab.id,
    text: tab.textContent ?? '',
  }));
}

function cards(): HTMLElement[] {
  return Array.from(container.querySelectorAll('[data-live-annotation-pass]'));
}

function button(scope: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll('button')).find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  );
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

function click(target: HTMLElement) {
  target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  restoreDom = installDom();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  render(null, container);
  restoreDom?.();
  restoreDom = null;
});

describe('dialog tabs', () => {
  it('shows Details, Screenshots, Live annotation and Recording in this order', async () => {
    await show({ activeTab: 'details', recordingEnabled: true });
    expect(tabs().map((tab) => tab.id)).toEqual([
      'tab-details',
      'tab-media',
      'tab-live-annotation',
      'tab-recording',
    ]);
  });

  it('hides the Live annotation tab when the feature is off', async () => {
    await show({ activeTab: 'live-annotation', liveAnnotationEnabled: false });
    expect(tabs().map((tab) => tab.id)).toEqual(['tab-details', 'tab-media', 'tab-recording']);
    expect(cards()).toHaveLength(0);
  });

  it('counts passes on the Live annotation tab and only plain images on Screenshots', async () => {
    await show({ activeTab: 'details' });
    const [, media, live] = tabs();
    expect(media.text).toBe(`${t('dialog.tabs.media')}2`);
    expect(live.text).toBe(`${t('dialog.tabs.liveAnnotation')}2`);
  });

  it('keeps marked screenshots out of the Screenshots tab', async () => {
    await show({ activeTab: 'media' });
    expect(container.querySelectorAll('[data-live-annotation-pass]')).toHaveLength(0);
    expect(container.querySelectorAll('img[alt="Screenshot"]')).toHaveLength(2);
  });

  it('lists marked screenshots as plain ones when the feature is off', async () => {
    await show({ activeTab: 'details', liveAnnotationEnabled: false });
    expect(tabs()[1].text).toBe(`${t('dialog.tabs.media')}4`);
  });
});

describe('pass cards', () => {
  it('shows the thumbnail, the badges as an overlay, the page path and the mark list', async () => {
    await show();
    const [first, second] = cards();
    expect(cards()).toHaveLength(2);

    const image = first.querySelector('img') as HTMLImageElement;
    expect(image.getAttribute('src')).toBe(firstPass.dataUrl ?? null);
    expect(image.alt).toBe(t('liveAnnotation.pass.alt', { path: '/checkout/payment' }));
    const overlay = first.querySelector('svg[data-mark-overlay]') as SVGElement;
    expect(overlay.getAttribute('viewBox')).toBe('0 0 1280 720');
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(
      Array.from(overlay.querySelectorAll('[data-mark-badge]')).map((badge) => badge.textContent)
    ).toEqual(['1', '2']);

    expect(first.querySelector('[data-live-annotation-path]')?.textContent).toBe(
      '/checkout/payment'
    );
    expect(second.querySelector('[data-live-annotation-path]')?.textContent).toBe('/');
    const items = Array.from(first.querySelectorAll('[data-live-annotation-mark]'));
    expect(items.map((entry) => entry.getAttribute('data-live-annotation-mark'))).toEqual([
      '1',
      '2',
    ]);
    expect(items[0].innerHTML).not.toContain('data-testid');
    expect(items[1].textContent).toBe('2');
    const notes = Array.from(first.querySelectorAll('textarea')) as HTMLTextAreaElement[];
    expect(notes.map((input) => input.value)).toEqual(['Pay button', '']);
    expect(notes[0].maxLength).toBe(500);
    expect(notes[1].getAttribute('aria-label')).toBe(t('liveAnnotation.note.label', { number: 2 }));
  });

  it('keeps CSS selectors in the report data without displaying them under notes', async () => {
    const selector = ':nth-child(2)>:only-child';
    const mark = { number: 1, rect, note: 'Wrong total', element: { selector, tag: 'div' } };
    const onChangePassMarks = mock(
      (_id: string, _pageMarks: CapturedPageMarks, _persist: boolean) => undefined
    );
    await show({
      media: [item('pass', { pageMarks: { page, marks: [mark] } })],
      onChangePassMarks,
    });
    const card = cards()[0];
    expect(card.textContent).not.toContain(selector);
    expect(
      card.querySelector('[data-live-annotation-mark] [title]')?.getAttribute('title')
    ).not.toBe(selector);
    const input = card.querySelector('textarea') as HTMLTextAreaElement;
    input.value = 'Tax is missing';
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(onChangePassMarks.mock.calls[0][1].marks[0]).toEqual({
      ...mark,
      note: 'Tax is missing',
    });
  });

  it('edits a note, saving the draft once the field is left', async () => {
    const onChangePassMarks = mock(
      (_id: string, _pageMarks: CapturedPageMarks, _persist: boolean) => undefined
    );
    await show({ onChangePassMarks });
    const input = cards()[0].querySelectorAll('textarea')[1] as HTMLTextAreaElement;
    input.value = 'Shipping\nis missing';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));

    expect(
      onChangePassMarks.mock.calls.map(([id, pageMarks, persist]) => [
        id,
        persist,
        pageMarks.marks[1].note,
      ])
    ).toEqual([['pass-1', true, 'Shipping\nis missing']]);
  });

  it('restores a saved note when a blank edit loses focus', async () => {
    const onChangePassMarks = mock(() => undefined);
    await show({ onChangePassMarks });
    const input = cards()[0].querySelector('textarea') as HTMLTextAreaElement;
    input.value = '  \n ';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle();
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await settle();
    expect(input.value).toBe('Pay button');
    expect(onChangePassMarks).not.toHaveBeenCalled();
  });

  it('deletes a single mark and numbers the remaining marks from 1', async () => {
    const onChangePassMarks = mock(
      (_id: string, _pageMarks: CapturedPageMarks, _persist: boolean) => undefined
    );
    await show({ onChangePassMarks });
    click(button(cards()[0], t('liveAnnotation.pass.deleteMark', { number: 1 })));

    const [[id, pageMarks, persist]] = onChangePassMarks.mock.calls;
    expect([id, persist]).toEqual(['pass-1', true]);
    expect(pageMarks.marks).toEqual([{ number: 1, rect }]);
  });

  it('deletes a pass after a confirmation', async () => {
    const onRemoveMedia = mock((_id: string) => undefined);
    await show({ onRemoveMedia });
    const card = cards()[1];
    click(button(card, t('liveAnnotation.pass.delete')));
    await settle();
    expect(card.querySelector('[role="alertdialog"]')?.textContent).toContain(
      t('liveAnnotation.pass.deleteConfirm')
    );
    click(button(card, t('dialog.buttons.cancel')));
    await settle();
    expect(card.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onRemoveMedia).not.toHaveBeenCalled();

    click(button(card, t('liveAnnotation.pass.delete')));
    await settle();
    click(button(card, t('liveAnnotation.pass.deleteButton')));
    expect(onRemoveMedia).toHaveBeenCalledWith('pass-2');
  });

  it('locks an open delete confirmation while the report is being submitted', async () => {
    const onRemoveMedia = mock((_id: string) => undefined);
    await show({ onRemoveMedia });
    click(button(cards()[1], t('liveAnnotation.pass.delete')));
    await settle();
    await show({ onRemoveMedia, isSubmitting: true });
    const card = cards()[1];
    expect(card.querySelector('[role="alertdialog"]')).not.toBeNull();
    const confirm = button(card, t('liveAnnotation.pass.deleteButton'));
    expect(confirm.disabled).toBe(true);
    expect(button(card, t('dialog.buttons.cancel')).disabled).toBe(true);
    // click() skips disabled controls like a real click does; a dispatched event would not.
    confirm.click();
    expect(onRemoveMedia).not.toHaveBeenCalled();
  });

  it('deletes the pass after the same confirmation when its last mark is deleted', async () => {
    const onRemoveMedia = mock((_id: string) => undefined);
    const onChangePassMarks = mock(() => undefined);
    await show({ onRemoveMedia, onChangePassMarks });
    const card = cards()[1];
    click(button(card, t('liveAnnotation.pass.deleteMark', { number: 1 })));
    await settle();
    expect(onChangePassMarks).not.toHaveBeenCalled();
    click(button(card, t('liveAnnotation.pass.deleteButton')));
    expect(onRemoveMedia).toHaveBeenCalledWith('pass-2');
  });

  it('opens a pass in the Annotation Editor', async () => {
    const onAnnotateMedia = mock((_id: string) => undefined);
    await show({ onAnnotateMedia });
    click(button(cards()[0], t('screenshot.action.annotate')));
    expect(onAnnotateMedia).toHaveBeenCalledWith('pass-1');

    render(null, container);
    await show({ enableAnnotation: false });
    expect(() => button(cards()[0], t('screenshot.action.annotate'))).toThrow();
  });

  it('starts more passes for the same report', async () => {
    const onStartLiveAnnotation = mock(() => undefined);
    await show({ onStartLiveAnnotation, liveAnnotationMarksLeft: 10 });
    const start = button(container, t('liveAnnotation.start'));
    expect(start.disabled).toBe(false);
    click(start);
    expect(onStartLiveAnnotation).toHaveBeenCalledTimes(1);
  });

  it('disables Annotate live page with a hint once the report holds 100 marks', async () => {
    await show({ liveAnnotationMarksLeft: 0 });
    const start = button(container, t('liveAnnotation.start'));
    expect(start.disabled).toBe(true);
    const hint = container.querySelector(`#${start.getAttribute('aria-describedby')}`);
    expect(hint?.textContent).toBe(t('liveAnnotation.limitReached', { max: 100 }));
  });

  it('shows the oversized message on the pass whose baked image is too large', async () => {
    const onDismissOversizedPass = mock(() => undefined);
    await show({
      oversizedPass: { id: 'pass-2', sizeMb: 12.5, limitMb: 10 },
      onDismissOversizedPass,
    });
    const [first, second] = cards();
    expect(first.querySelector('[role="alert"]')).toBeNull();
    expect(second.querySelector('[role="alert"]')?.textContent).toContain(
      t('screenshot.error.captureTooLarge', { size: 12.5, limit: 10 })
    );
    click(button(second, t('aria.close')));
    expect(onDismissOversizedPass).toHaveBeenCalled();
  });
});
