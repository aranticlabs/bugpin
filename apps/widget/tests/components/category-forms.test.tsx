import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import {
  CATEGORY_PRESETS,
  categoryForm,
  defaultCategorySettings,
  localizeCategory,
} from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { SUPPORTED_LOCALES } from '@shared/types';
import {
  captureContext,
  getUserActivity,
  isUserActivityCaptureActive,
} from '../../src/capture/context';
import type { WidgetConfig } from '../../src/config';
import { setLocale } from '../../src/i18n';
import {
  categoryInput,
  configureDiagnostics,
  openInvitation,
  privateMedia,
  publicForms,
  validateFields,
} from '../../src/lib/category-form';
import type { SubmitReportInput } from '../../src/api/submit';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const categories = defaultCategorySettings().categories.map((c) => ({ ...c, public: true }));
const [bug, feature, feedback, rating] = categories;
const survey = {
  ...feedback,
  id: 'survey',
  label: 'Survey',
  preset: 'custom' as const,
  ...categoryForm('custom'),
};
let config: WidgetConfig;
const submitReport = mock(async (_input: SubmitReportInput) => ({ success: true, queued: true }));
let restore: () => void;
let root: HTMLElement;
const flush = () => new Promise((resolve) => setTimeout(resolve, 12));

async function expectRestoredText(read: () => string | null | undefined, expected: string) {
  const deadline = performance.now() + 2000;
  while (read() !== expected && performance.now() < deadline) {
    await new Promise<number>(requestAnimationFrame);
  }
  expect(read()).toBe(expected);
}

beforeEach(async () => {
  restore = installDom();
  const { defaultConfig } = await import('../../src/config');
  config = { ...defaultConfig, categories, apiKey: 'forms', serverUrl: 'https://example.test' };
  installFakeIndexedDB();
  root = document.body.appendChild(document.createElement('div'));
  submitReport.mockClear();
});
afterEach(() => {
  render(null, root);
  setLocale('en');
  restore();
});
async function mount(forms = categories) {
  const { App } = await import('../../src/components/App');
  render(<App config={{ ...config, categories: forms }} deps={{ submitReport }} />, root);
  await flush();
}
function open(category?: string) {
  const detail = { category, accepted: false, invalid: false };
  document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
  return detail;
}
function button(label: string) {
  const el = Array.from(root.querySelectorAll('button')).find((btn) =>
    btn.textContent?.includes(label)
  );
  if (!el) throw new Error('Missing button ' + label);
  return el;
}

it('opens a single form and rejects a disabled, unknown or archived selection', async () => {
  await mount([feature, { ...bug, public: false }, { ...rating, archived: true }]);
  for (const id of ['absent', bug.id, rating.id]) expect(open(id).invalid).toBe(true);
  expect(open().accepted).toBe(true);
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe(feature.label);
  expect(root.querySelector('#bugpin-priority')).toBeNull();
  expect(root.querySelector('input[type=text]')?.getAttribute('placeholder')).toBe(
    categoryFormText.en.request
  );
});

it('focuses the first choice, translates categories and opens the requested dialog', async () => {
  await mount();
  setLocale('de');
  open();
  await flush();
  expect(document.activeElement?.textContent).toContain(localizeCategory(bug, 'de').label);
  button(localizeCategory(feedback, 'de').label).click();
  await flush();
  expect(root.querySelector('#bugpin-title-input')).toBeNull();
  button(categoryFormText.de.sendFeedback).click();
  await flush();
  expect(root.textContent).toContain(categoryFormText.de.required);
  expect(submitReport).not.toHaveBeenCalled();
});

it('retains the invitation score and sends once only after explicit submission', async () => {
  await mount();
  const events: unknown[] = [];
  document.addEventListener('bugpin:submitted', (event) =>
    events.push((event as CustomEvent).detail)
  );
  expect(
    openInvitation(rating.id, { invitationQuestion: 'Rate checkout', invitationId: 'checkout' }, 4)
  ).toBe(true);
  await flush();
  expect(root.querySelector<HTMLInputElement>('input:checked')?.value).toBe('4');
  expect(root.querySelector('[role=tablist]')).toBeNull();
  expect(root.querySelector('#bugpin-title-input')).toBeNull();
  expect(submitReport).not.toHaveBeenCalled();
  button(categoryFormText.en.sendRating).click();
  await flush();
  expect(submitReport).toHaveBeenCalledTimes(1);
  expect(submitReport.mock.calls[0][0]).toMatchObject({
    invitationQuestion: 'Rate checkout',
    categoryId: rating.id,
    rating: 4,
  });
  expect(events).toEqual([
    { categoryId: rating.id, preset: 'rating', rating: 4, invitationId: 'checkout', queued: true },
  ]);
});

it('omits excluded values and skips context collection, including on direct rating entry', async () => {
  const capture = mock((): never => {
    throw new Error('Unexpected capture');
  });
  const data = categoryInput(
    config,
    rating,
    { title: 'hidden', priority: 'medium', reporterName: 'hidden', rating: 5 },
    undefined,
    capture
  );
  expect(JSON.parse(JSON.stringify(data))).toEqual({
    apiKey: config.apiKey,
    serverUrl: config.serverUrl,
    categoryId: rating.id,
    expectedDestination: 'feedback',
    locale: 'en',
    rating: 5,
  });
  expect(capture).not.toHaveBeenCalled();
  await mount();
  open(rating.id);
  await flush();
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale);
    await flush();
    expect(root.querySelector('h1')?.textContent).toBe(localizeCategory(rating, locale).label);
    expect(root.textContent).toContain(categoryFormText[locale].sendRating);
  }
});

it('keeps Feedback-only forms private even when the catalog enables diagnostics', () => {
  const forms = [survey, feedback, rating].map((c) => ({ ...c, diagnostics: true }));
  const onlyFeedback = { ...config, categories: forms, enableStorageKeysCapture: true };
  const original = [console.error, console.warn, window.onerror, window.fetch];
  configureDiagnostics(onlyFeedback);
  expect([console.error, console.warn, window.onerror, window.fetch]).toEqual(original);
  expect(isUserActivityCaptureActive()).toBe(false);
  expect(publicForms(onlyFeedback)?.map((c) => c.diagnostics)).toEqual([false, false, false]);
  const capture = mock((): never => {
    throw new Error('Unexpected capture');
  });
  for (const form of forms) {
    expect(categoryInput(onlyFeedback, form, {}, undefined, capture).metadata).toBeUndefined();
  }
  expect(capture).not.toHaveBeenCalled();
});

it('clears and suspends installed collectors for mixed and Feedback-only flows', async () => {
  const xhr = globalThis.XMLHttpRequest;
  const { error, warn } = console;
  const mixed: WidgetConfig = {
    ...config,
    enableConsoleCapture: true,
    enableNetworkCapture: true,
    userActivityCapture: 'disabled',
  };
  const onlyFeedback = { ...mixed, categories: [{ ...feedback, diagnostics: true }] };
  window.fetch = Object.assign(async () => new Response(null, { status: 503 }), {
    preconnect: fetch.preconnect,
  });
  globalThis.XMLHttpRequest = window.XMLHttpRequest;
  try {
    configureDiagnostics(mixed);
    window.onerror?.('before');
    await window.fetch('/before');
    expect(captureContext().consoleErrors?.map((e) => e.message)).toEqual(['before']);
    expect(captureContext().networkErrors?.map((e) => e.url)).toEqual(['/before']);

    for (const destination of ['feedback', undefined] as const) {
      configureDiagnostics(destination ? mixed : onlyFeedback, destination);
      window.onerror?.('hidden');
      await window.fetch('/hidden');
      expect(captureContext().consoleErrors).toBeUndefined();
      expect(captureContext().networkErrors).toBeUndefined();

      configureDiagnostics(mixed, 'reports');
      window.onerror?.('after');
      await window.fetch('/after');
      expect(captureContext().consoleErrors?.map((e) => e.message)).toEqual(['after']);
      expect(captureContext().networkErrors?.map((e) => e.url)).toEqual(['/after']);
    }
  } finally {
    configureDiagnostics(mixed, 'feedback');
    globalThis.XMLHttpRequest = xhr;
    console.error = error;
    console.warn = warn;
  }
});

it('clears activity on Feedback entry and resumes only for eligible Reports and policy', () => {
  const mixed = { ...config, enableNetworkCapture: false, enableConsoleCapture: false };
  const action = document.body.appendChild(document.createElement('button'));
  try {
    configureDiagnostics(mixed);
    action.click();
    expect(getUserActivity()).toHaveLength(1);
    configureDiagnostics(mixed, 'feedback');
    expect(isUserActivityCaptureActive()).toBe(false);
    action.click();
    expect(getUserActivity()).toEqual([]);
    configureDiagnostics({ ...mixed, userActivityCapture: 'disabled' });
    expect(isUserActivityCaptureActive()).toBe(false);
    configureDiagnostics({ ...mixed, categories: [feature, feedback] });
    expect(isUserActivityCaptureActive()).toBe(false);
    configureDiagnostics(mixed, 'reports');
    expect(getUserActivity()).toEqual([]);
    action.click();
    expect(getUserActivity()).toHaveLength(1);
  } finally {
    configureDiagnostics(mixed, 'feedback');
  }
});

it('narrows capture choices and enforces minimums regardless of destination', () => {
  expect(publicForms(config, true)).toEqual(categories.filter((c) => c.fields.media !== 'hidden'));
  expect(publicForms({ ...config, categories: [rating] }, true)).toEqual([]);
  expect(validateFields(survey, { title: ' abc ' }, true).title).toBeTruthy();
  expect(
    validateFields({ ...feedback, fields: { ...feedback.fields, description: 'hidden' } }, {}, true)
      .description
  ).toBeTruthy();
  expect(
    validateFields(
      { ...rating, fields: { ...rating.fields, media: 'required' } },
      { rating: 1 },
      false
    ).media
  ).toBeTruthy();
  expect(validateFields(rating, { rating: 1 }, false)).toEqual({});
  expect(validateFields(rating, { reporterEmail: 'bad' }, false)).toHaveProperty('reporterEmail');
});

it('keeps numbered notes and image positions without the page, element or screen ratio', () => {
  const rect = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const media = privateMedia([
    {
      id: 'image',
      annotated: false,
      timestamp: new Date(),
      dataUrl: 'data:image/png;base64,QQ==',
      mimeType: 'image/png',
      imagePixelRatio: 2,
      pageMarks: {
        page: {
          url: 'private',
          scrollX: 0,
          scrollY: 0,
          viewportWidth: 800,
          viewportHeight: 600,
          devicePixelRatio: 2,
        },
        marks: [
          {
            number: 1,
            note: 'Here',
            rect,
            element: { selector: '#private', text: 'private', tag: 'p' },
          },
        ],
      },
    },
  ]);
  expect(media[0].pageMarks).toEqual({ marks: [{ number: 1, note: 'Here', rect }] });
  expect(media[0].imagePixelRatio).toBeUndefined();
});

it('recovers a stale selection explicitly with the original ID and no automatic completion', async () => {
  const { saveRecovery, clearBuffer } = await import('../../src/storage/report-buffer');
  await clearBuffer();
  await saveRecovery({
    apiKey: config.apiKey,
    serverUrl: config.serverUrl,
    categoryId: 'gone',
    id: 'local',
    submissionId: 'original-id',
    description: 'Original message',
    createdAt: new Date().toISOString(),
    retryCount: 0,
    recoverUntil: Date.now() + 86400000,
  });
  try {
    await mount([{ ...feedback, diagnostics: true }]);
    open();
    await expectRestoredText(
      () => root.querySelector('#category-title')?.textContent,
      categoryFormText.en.review
    );
    expect(submitReport).not.toHaveBeenCalled();
    button(feedback.label).click();
    await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Original message');
    button(categoryFormText.en.sendFeedback).click();
    await flush();
    expect(submitReport.mock.calls[0][0]).toMatchObject({
      metadata: undefined,
      submissionId: 'original-id',
      description: 'Original message',
      categoryId: feedback.id,
    });
  } finally {
    await clearBuffer();
  }
});

it('requires confirmation if a saved draft would now enter a different destination', async () => {
  const { draftStorage } = await import('../../src/storage/draft-storage');
  await draftStorage.save(
    config.apiKey,
    {
      categoryId: feature.id,
      expectedDestination: 'feedback',
      title: 'Saved request',
      description: '',
      reporterName: '',
      reporterEmail: '',
      priority: 'medium',
      submissionId: 'saved-id',
    },
    'details',
    []
  );
  await mount([feature]);
  open();
  await expectRestoredText(
    () => root.querySelector('#category-title')?.textContent,
    categoryFormText.en.choose
  );
  button(feature.label).click();
  await flush();
  button(categoryFormText.en.sendRequest).click();
  await flush();
  expect(submitReport.mock.calls[0][0]).toMatchObject({
    submissionId: 'saved-id',
    title: 'Saved request',
    expectedDestination: 'reports',
  });
});

it('accepts a direct API call immediately after initialization and rejects a private target', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      success: true,
      config: {
        ...config,
        categories: [feature, rating, { ...bug, public: false }],
        features: { consoleCapture: false, networkCapture: false, userActivityCapture: 'disabled' },
      },
    })) as unknown as typeof fetch;
  try {
    const { default: BugPin } = await import('../../src/index');
    await BugPin.init({ apiKey: 'direct', serverUrl: config.serverUrl });
    const widget = document
      .getElementById('bugpin-widget')
      ?.shadowRoot?.getElementById('bugpin-root');
    if (!widget) throw new Error('Missing widget root');
    expect(() => BugPin.open({ category: bug.id })).toThrow('Category is unavailable');
    BugPin.open({ category: feature.id });
    await flush();
    expect(widget.querySelector('h1')?.textContent).toBe(feature.label);
    render(null, widget);
  } finally {
    globalThis.fetch = original;
  }
});

it('links validation errors to the affected controls and announces missing media on submit', async () => {
  await mount([
    {
      ...rating,
      fields: { ...rating.fields, description: 'required', media: 'required', name: 'required' },
    },
  ]);
  open();
  await flush();
  expect(root.textContent).toContain(categoryFormText.en.mediaRequired);
  expect(root.querySelector('[role=alert]')).toBeNull();
  button(categoryFormText.en.sendRating).click();
  await flush();
  for (const selector of ['input[type=radio]', '#bugpin-description', '#bugpin-name']) {
    const control = root.querySelector(selector);
    expect(control?.getAttribute('aria-invalid')).toBe('true');
    const id = control?.getAttribute('aria-describedby');
    expect(document.getElementById(id ?? '')?.textContent).toBe(categoryFormText.en.required);
  }
  expect(
    Array.from(root.querySelectorAll('[role=alert]')).some(
      (el) => el.textContent === categoryFormText.en.mediaRequired
    )
  ).toBe(true);
});

it('reloads changed online forms, preserves the submission ID and waits for explicit selection and resend', async () => {
  const { CategoryChangedError } = await import('../../src/api/submit');
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      success: true,
      config: {
        categories: [{ ...feature, destination: 'feedback' }],
        position: 'bottom-right',
        hidePoweredBy: false,
        portalUrl: null,
        features: { userActivityCapture: 'disabled' },
      },
    })) as unknown as typeof fetch;
  try {
    config.portalUrl = 'https://portal.example.org';
    config.position = 'top-left';
    config.hidePoweredBy = true;
    await mount([feature]);
    open();
    await flush();
    const title = root.querySelector<HTMLInputElement>('#bugpin-title-input')!;
    title.value = 'Better search';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    submitReport.mockRejectedValueOnce(new CategoryChangedError('stale destination'));
    button(categoryFormText.en.sendRequest).click();
    await flush();
    expect(submitReport).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain(categoryFormText.en.changed);
    expect(root.textContent).not.toContain('stale destination');
    expect(root.querySelector('[aria-current=true]')?.textContent).toContain(
      categoryFormText.en.current
    );
    expect(root.textContent).toContain(categoryFormText.en.destinationFeedback);
    button(feature.label).click();
    await flush();
    expect(submitReport).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain('Powered by');
    expect(root.querySelector<HTMLInputElement>('#bugpin-title-input')?.value).toBe(
      'Better search'
    );
    submitReport.mockResolvedValueOnce({ success: true, queued: false });
    button(categoryFormText.en.sendRequest).click();
    await flush();
    expect(root.querySelector('a')?.href).toBe(config.portalUrl + '/');
    expect(root.querySelector<HTMLElement>('.fixed.z-top')?.style.top).toContain('20px');
    expect(submitReport.mock.calls[0][0].expectedDestination).toBe('reports');
    expect(submitReport.mock.calls[1][0]).toMatchObject({
      submissionId: submitReport.mock.calls[0][0].submissionId,
      expectedDestination: 'feedback',
      title: 'Better search',
    });
    expect(root.textContent).toContain(categoryFormText.en.requestSent);
  } finally {
    globalThis.fetch = original;
  }
});

it('loads the direct category draft even after a separate general draft was cleared', async () => {
  const { draftStorage } = await import('../../src/storage/draft-storage');
  const fields = {
    title: 'Specific draft',
    description: '',
    priority: 'medium',
    reporterName: '',
    reporterEmail: '',
    categoryId: feature.id,
    expectedDestination: feature.destination,
    submissionId: 'direct-id',
  };
  await draftStorage.save(
    config.apiKey,
    { ...fields, categoryId: bug.id, title: 'General draft' },
    'details',
    []
  );
  await draftStorage.save(config.apiKey + ':' + feature.id, fields, 'details', [
    {
      id: 'attachment',
      timestamp: new Date(),
      annotated: false,
      dataUrl: 'data:image/png;base64,QQ==',
      mimeType: 'image/png',
    },
  ]);
  await draftStorage.clear(config.apiKey);
  await mount();
  open(feature.id);
  await expectRestoredText(
    () => root.querySelector<HTMLInputElement>('#bugpin-title-input')?.value,
    'Specific draft'
  );
  button(categoryFormText.en.sendRequest).click();
  await flush();
  expect(submitReport.mock.calls[0][0].submissionId).toBe('direct-id');
  expect(submitReport.mock.calls[0][0].media).toHaveLength(1);
});

it('uses a distinct confirmation for each preset in every locale', async () => {
  const { submissionSuccess } = await import('../../src/lib/category-form');
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale);
    const confirmations = CATEGORY_PRESETS.map((preset) => submissionSuccess(preset));
    expect(confirmations.every((message) => message.trim().length > 0)).toBe(true);
    expect(new Set(confirmations).size).toBe(CATEGORY_PRESETS.length);
  }
});

it('opens a public form directly from the launcher menu and keeps capture items separate', async () => {
  config.showCaptureItems = true;
  config.enableScreenshot = true;
  await mount([bug, feedback, rating, { ...feature, public: false }]);
  const trigger = root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  expect(trigger.getAttribute('aria-label')).toBe('Report a bug or give feedback');
  trigger.click();
  await flush();
  const labels = Array.from(root.querySelectorAll('[role="menuitem"]'), (el) => el.textContent);
  expect(labels.slice(0, 3)).toEqual([bug.label, feedback.label, rating.label]);
  expect(labels).toContain('Screenshot');
  expect(labels).not.toContain(feature.label);
  button(rating.label).click();
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe(rating.label);
  expect(root.querySelectorAll('input[type="radio"]').length).toBeGreaterThanOrEqual(5);
  expect(submitReport).not.toHaveBeenCalled();
});

it('offers multiple localized forms even when none accepts a capture', async () => {
  config.showCaptureItems = true;
  setLocale('de');
  await mount([rating, { ...feedback, fields: { ...feedback.fields, media: 'hidden' } }]);
  root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click();
  await flush();
  expect(Array.from(root.querySelectorAll('[role="menuitem"]'), (el) => el.textContent)).toEqual(
    [rating, feedback].map((item) => localizeCategory(item, 'de').label)
  );
});
