import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
import { categoryFormText } from '@shared/category-form-text';
import { defaultCategorySettings } from '@shared/categories';
import { DEFAULT_INVITATION_TIMING } from '@shared/widget-invitations';
import type {
  PublicWidgetDialog,
  PublicWidgetProfile,
  PublicWidgetPurpose,
} from '@shared/widget-profile-config';
import type { WidgetConfig } from '../../src/config';
import type { SubmitReportInput } from '../../src/api/submit';
import { configureDiagnostics } from '../../src/lib/category-form';
import { getUserActivity, isUserActivityCaptureActive } from '../../src/capture/context';
import { invitationApi } from '../../src/lib/invitation-api';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const [bug, feature, written, rating] = defaultCategorySettings().categories.map((c) => ({
  ...c,
  public: true,
}));
const flush = () => new Promise((resolve) => setTimeout(resolve, 16));
let root: HTMLElement;
let restore: () => void;
const original = globalThis.fetch;
let config: WidgetConfig;
let reports: PublicWidgetPurpose;
let feedback: PublicWidgetPurpose;
const submitReport = mock(async (_input: SubmitReportInput) => ({ success: true, queued: true }));
const captureScreenshot = mock(async () => {
  throw new Error('capture canceled');
});
const active = isUserActivityCaptureActive;
const bundle = (en: string) => ({ project: { en }, global: null, builtin: null });
function launcher(en: string, quick = false, visible = true) {
  const { absentTexts: _texts, ...style } = defaultWidgetProfileConfig().combinedLauncher;
  return {
    ...style,
    visible,
    buttonText: bundle(en),
    tooltipText: config.tooltipText,
    showCaptureItems: quick,
  };
}
function separate(quick = false): PublicWidgetProfile {
  return {
    launcherMode: 'separate',
    reports: { ...reports, launcher: launcher('Bugs', quick) },
    feedback: { ...feedback, launcher: launcher('Ideas', quick) },
  };
}
function combined(quick = false, visible = true): PublicWidgetProfile {
  return {
    launcherMode: 'combined',
    reports,
    feedback,
    combinedLauncher: launcher('Help', quick, visible),
  };
}
beforeEach(async () => {
  restore = installDom();
  installFakeIndexedDB();
  root = document.body.appendChild(document.createElement('div'));
  const { defaultConfig } = await import('../../src/config');
  config = {
    ...defaultConfig,
    apiKey: 'profile-test',
    enableConsoleCapture: false,
    enableNetworkCapture: false,
  };
  const dialog = Object.fromEntries(
    Object.entries(config).filter(
      ([name]) =>
        name.startsWith('dialog') && !['dialogPriorities', 'dialogDefaultPriority'].includes(name)
    )
  ) as PublicWidgetDialog;
  reports = {
    categories: [bug, feature],
    defaultCategoryId: feature.id,
    dialog: { ...dialog, dialogTitle: bundle('Send a report') },
    capture: {
      captureMethod: 'visible',
      useScreenCaptureAPI: false,
      liveAnnotationSelectorAttributes: [],
      maxScreenshotSizeMb: 8,
      maxRecordingDurationSeconds: 60,
      recordingQuality: config.recordingQuality,
      features: {
        screenshot: true,
        annotation: true,
        liveAnnotation: false,
        screenRecording: false,
        recordingMicrophone: false,
      },
    },
  };
  feedback = {
    categories: [written, rating],
    defaultCategoryId: rating.id,
    dialog: { ...dialog, dialogTitle: bundle('Tell us more') },
    capture: {
      ...reports.capture,
      features: {
        screenshot: false,
        annotation: true,
        liveAnnotation: true,
        screenRecording: true,
        recordingMicrophone: true,
      },
    },
  };
  submitReport.mockClear();
  captureScreenshot.mockClear();
});
afterEach(() => {
  render(null, root);
  configureDiagnostics(config, 'feedback');
  globalThis.fetch = original;
  restore();
});
async function mount(profile: PublicWidgetProfile) {
  const { App } = await import('../../src/components/App');
  config = { ...config, profile };
  configureDiagnostics(config);
  render(
    <App
      config={config}
      deps={{ submitReport, captureScreenshot, isRecordingSupported: () => true }}
    />,
    root
  );
  await flush();
}
function button(label: string) {
  const b = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!b) throw new Error('Missing button ' + label + ' in ' + root.textContent);
  return b;
}
function event(name: string, category?: string) {
  const detail = { category, accepted: false, invalid: false };
  document.dispatchEvent(new CustomEvent('bugpin:' + name, { detail }));
  return detail;
}
it('opens an inward edge menu and switches to the shared menu only below 768 px', async () => {
  const resize = async (width: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    window.dispatchEvent(new window.Event('resize'));
    await flush();
  };
  await resize(768);
  await mount({
    launcherMode: 'separate',
    reports: { ...reports, launcher: launcher('Bugs') },
    feedback: {
      ...feedback,
      launcher: {
        ...launcher(''),
        launcherStyle: 'edge',
        edgeSide: 'left',
        edgePosition: 'upper',
        formDisplay: 'dialog',
      },
    },
    mobileLauncher: launcher('Help'),
  });
  const tab = button('Feedback');
  expect(tab.parentElement?.style.top).toBe('25%');
  expect(tab.parentElement?.style.left).toContain('safe-area-inset-left');
  tab.click();
  await flush();
  const menu = root.querySelector<HTMLElement>('[role=menu]');
  expect(menu?.style.left).toContain('100%');
  expect(menu?.textContent).toBe(written.label + rating.label);
  await resize(767);
  expect(root.querySelector('[role=menu]')).toBeNull();
  expect(root.querySelectorAll('button')).toHaveLength(1);
  expect(document.activeElement).toBe(button('Help'));
  button('Help').click();
  await flush();
  expect(root.querySelector('[role=menu]')?.textContent).toBe(
    bug.label + feature.label + written.label + rating.label
  );
  await resize(768);
  expect(button('Bugs')).toBeTruthy();
  expect(button('Feedback')).toBeTruthy();
  button('Feedback').click();
  await flush();
  button(written.label).click();
  await flush();
  expect(root.querySelector('[role=dialog]')).toBeTruthy();
  await resize(767);
  event('close');
  await flush();
  expect(document.activeElement).toBe(button('Help'));
});

it('opens the edge tab menu in a drawer that carries the tab and keeps the form in place', async () => {
  await mount({
    launcherMode: 'separate',
    reports: { ...reports, launcher: launcher('Bugs') },
    feedback: { ...feedback, launcher: { ...launcher(''), launcherStyle: 'edge' } },
  });
  const tab = button('Feedback');
  tab.click();
  await flush();
  const drawer = root.querySelector<HTMLElement>('[role=dialog]');
  expect(drawer?.className).toContain('border-l');
  expect(drawer?.className).toContain('animate-[bugpin-drawer-right');
  expect(drawer?.parentElement?.className).toContain('justify-end');
  expect(tab.parentElement?.className).toContain('bugpin-drawer-shift');
  const items = Array.from(root.querySelectorAll<HTMLElement>('[role=menuitem]'));
  expect(items.map((item) => item.textContent)).toEqual([
    written.label + written.description,
    rating.label + rating.description,
  ]);
  expect(document.activeElement).toBe(items[0]);
  items[0].click();
  await flush();
  const form = root.querySelector<HTMLElement>('[role=dialog]');
  expect(form?.querySelector('#bugpin-title')?.textContent).toBe('Tell us more');
  expect(form?.className).toContain('border-l');
  expect(form?.className).not.toContain('animate-');
});

it('opens a floating launcher menu in a drawer on the button side when chosen', async () => {
  await mount({
    launcherMode: 'combined',
    reports,
    feedback,
    combinedLauncher: {
      ...launcher('Help'),
      position: 'bottom-left' as const,
      formDisplay: 'drawer' as const,
    },
  });
  button('Help').click();
  await flush();
  const drawer = root.querySelector<HTMLElement>('[role=dialog]');
  expect(drawer?.className).toContain('border-r');
  expect(drawer?.parentElement?.className).toContain('justify-start');
  expect(button('Help').parentElement?.className).toContain('opacity-0');
  const close = root.querySelector<HTMLButtonElement>('[data-drawer-close]');
  close?.click();
  await flush();
  expect(root.querySelector('[role=dialog]')).toBeNull();
  expect(document.activeElement).toBe(button('Help'));
});

it('opens the rating card from a quick-rate edge tab and lists the other items below it', async () => {
  await mount({
    launcherMode: 'separate',
    reports: { ...reports, launcher: launcher('Bugs') },
    feedback: {
      ...feedback,
      launcher: { ...launcher('', true), launcherStyle: 'edge', quickRate: true },
    },
  });
  button('Feedback').click();
  await flush();
  expect(root.querySelector('[role=menu]')).toBeNull();
  const card = root.querySelector<HTMLElement>('section[aria-label]');
  expect(card?.getAttribute('aria-label')).toBe(rating.label);
  const more = Array.from(card?.querySelectorAll('button') ?? [])
    .map((item) => item.textContent)
    .filter((label) => label === written.label || label === 'Live annotation');
  expect(more).toEqual([written.label, 'Live annotation']);
  button(written.label).click();
  await flush();
  expect(root.querySelector('section[aria-label]')).toBeNull();
  expect(root.querySelector('[role=dialog] #bugpin-title')?.textContent).toBe('Tell us more');
});

it('offers all forms directly and routes each capture shortcut only to eligible purposes', async () => {
  await mount(combined(true));
  button('Help').click();
  await flush();
  expect(root.querySelector('[role=dialog]')).toBeNull();
  expect(Array.from(root.querySelectorAll('[role=menuitem]'), (el) => el.textContent)).toEqual([
    bug.label,
    feature.label,
    written.label,
    rating.label,
    'Screenshot',
    'Live annotation',
    'Recording',
  ]);
  expect(document.activeElement).toBe(button(bug.label));
  button('Recording').click();
  expect(active()).toBe(false);
  await flush();
  expect(root.querySelector('[role=dialog]')).toBeTruthy();
  expect(root.textContent).not.toContain('How can we help?');
  event('close');
  await flush();
  expect(active()).toBe(true);
  expect(document.activeElement).toBe(button('Help'));
});

it('asks for a destination before a shared capture and respects custom menu presentation', async () => {
  feedback.capture.features.screenshot = true;
  const profile = combined(true);
  const shared = profile.combinedLauncher!;
  shared.hiddenCaptureItems = ['live', 'recording'];
  shared.menuIcons = { 'bug-report': 'heart', '@screenshot': 'flag' };
  shared.menuColors = { ...shared, lightButtonColor: '#123456' };
  await mount(profile);
  button('Help').click();
  await flush();
  const menu = root.querySelector<HTMLElement>('[role=menu]')!;
  expect(menu.style.getPropertyValue('--launcher-bg')).toBe('#123456');
  expect(menu.textContent).not.toContain('Live annotation');
  expect(menu.textContent).not.toContain('Recording');
  expect(button(bug.label).querySelector('svg')?.classList.contains('lucide-heart')).toBe(true);
  expect(button('Screenshot').querySelector('svg')?.classList.contains('lucide-flag')).toBe(true);
  button('Screenshot').click();
  await flush();
  expect(captureScreenshot).not.toHaveBeenCalled();
  expect(button('Reports').disabled).toBe(false);
  expect(button('Feedback & Ratings').disabled).toBe(false);
  button('Feedback & Ratings').click();
  await flush();
  expect(active()).toBe(false);
});

it('keeps the flat menu when shortcuts are off and opens a form in its own purpose', async () => {
  await mount(combined());
  button('Help').click();
  await flush();
  expect(root.querySelectorAll('[role=menuitem]')).toHaveLength(4);
  button(written.label).click();
  await flush();
  expect(active()).toBe(false);
  expect(root.querySelector('h1')?.textContent).toBe('Tell us more');
  event('close');
  await flush();
  expect(active()).toBe(true);
  expect(document.activeElement).toBe(button('Help'));
});
it('keeps each separate launcher limited to its forms, with keyboard dismissal', async () => {
  await mount(separate());
  button('Ideas').click();
  await flush();
  expect(root.querySelector('[role=menuitem]')?.textContent).toBe(written.label);
  expect(root.textContent).not.toContain(feature.label);
  expect(active()).toBe(false);
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  );
  await flush();
  expect(document.activeElement).toBe(button('Ideas'));
  expect(active()).toBe(true);
  button('Bugs').click();
  await flush();
  expect(root.textContent).toContain(feature.label);
  expect(root.textContent).not.toContain(rating.label);
});
it('keeps hidden forms available to programmatic opens, rejects concurrent entry and excludes Rating media', async () => {
  await mount({
    launcherMode: 'combined',
    feedback: { ...feedback, launcher: launcher('Ideas', false, false) },
  });
  expect(active()).toBe(false);
  expect(root.querySelector('button')).toBeNull();
  expect(event('open', bug.id).invalid).toBe(true);
  expect(event('open', rating.id).accepted).toBe(true);
  expect(event('open', written.id).accepted).toBe(false);
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe('Tell us more');
  expect(root.querySelector('[role=tab]')).toBeNull();
  event('capture');
  event('close');
  await flush();
  expect(active()).toBe(false);
  expect(captureScreenshot).not.toHaveBeenCalled();
});
it('waits for a purpose before generic capture and blocks capture on disabled purposes', async () => {
  await mount(separate());
  event('capture');
  await flush();
  expect(button('Feedback & Ratings').disabled).toBe(true);
  expect(captureScreenshot).not.toHaveBeenCalled();
  button('Reports').click();
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(captureScreenshot).toHaveBeenCalledTimes(1);
  expect(active()).toBe(true);
});
it('suspends diagnostics through a stale Feedback selection and follows the refreshed Reports policy', async () => {
  const { CategoryChangedError } = await import('../../src/api/submit');
  await mount(combined());
  event('open', written.id);
  await flush();
  const message = root.querySelector('textarea')!;
  message.value = 'Great service';
  message.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
  submitReport.mockRejectedValueOnce(new CategoryChangedError());
  globalThis.fetch = Object.assign(
    async () =>
      Response.json({
        success: true,
        config: { profile: combined(), features: { userActivityCapture: 'automatic' } },
      }),
    { preconnect: original.preconnect }
  );
  button('Send feedback').click();
  await flush();
  expect(root.textContent).toContain('The form changed');
  expect(active()).toBe(false);
  expect(root.textContent).not.toContain(bug.label);
  root.querySelector<HTMLButtonElement>('[role=dialog] button')!.click();
  await flush();
  expect(active()).toBe(false);
  button('Send feedback').click();
  await flush();
  expect(active()).toBe(true);
  expect(submitReport.mock.calls[1][0].metadata).toBeUndefined();
});
function offerFeedbackInvitation() {
  config.projectId = 'project';
  config.invitationSettings = {
    timing: DEFAULT_INVITATION_TIMING,
    invitations: [
      {
        id: 'survey',
        enabled: true,
        categoryId: written.id,
        question: { en: 'How did we do?' },
        mode: 'developer',
        maybeLater: true,
        neverAsk: false,
      },
    ],
  };
}

it('keeps the Reports launcher clear of an invitation with a hidden Feedback launcher', async () => {
  offerFeedbackInvitation();
  const profile = separate();
  profile.feedback!.launcher!.visible = false;
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.textContent === 'Bugs') return new window.DOMRect(300, 500, 60, 42);
    if (this.querySelector('section') && !this.classList.contains('fixed'))
      return new window.DOMRect(40, 330, 320, 200);
    return new window.DOMRect(360, 542, 0, 0);
  };
  await mount(profile);
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(
    button('Give feedback')
      .closest<HTMLElement>('.fixed')!
      .style.getPropertyValue('--bugpin-launcher-shift')
  ).toBe('-38px');
});

it('returns keyboard focus to the dialog after backing out of recording consent', async () => {
  await mount(separate());
  event('open', written.id);
  await flush();
  root.querySelector<HTMLButtonElement>('#tab-recording')!.click();
  await flush();
  button('Open Recorder').click();
  await flush();
  button('Back').focus();
  button('Back').click();
  await flush();
  expect(root.querySelector('[role=dialog]')!.contains(document.activeElement)).toBe(true);
});

it('opens an eligible invitation without a visible launcher and suspends collectors until close', async () => {
  offerFeedbackInvitation();
  await mount(combined(false, false));
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(active()).toBe(true);
  button('Give feedback').click();
  expect(active()).toBe(false);
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe('Tell us more');
  expect(active()).toBe(false);
  event('close');
  await flush();
  expect(active()).toBe(true);
});

for (const hosted of [true, false]) {
  it(`initializes a single ${hosted ? 'hosted' : 'npm'} runtime and bypasses the chooser for an explicit category`, async () => {
    const profile = separate();
    const wire = {
      profile,
      features: { consoleCapture: false, networkCapture: false, userActivityCapture: 'automatic' },
    };
    globalThis.fetch = Object.assign(async () => Response.json({ success: true, config: wire }), {
      preconnect: original.preconnect,
    });
    if (hosted) {
      const script = document.createElement('script');
      script.src = 'https://example.com/widget.js';
      script.dataset.apiKey = 'project';
      Object.defineProperty(document, 'currentScript', { value: script });
    }
    const entry = `../../src/index.ts?profile-${hosted}`;
    const { default: BugPin }: typeof import('../../src/index') = await import(entry);
    if (!hosted)
      await BugPin.init({
        apiKey: 'project',
        portalUrl: 'https://portal.example.com',
        hidePoweredBy: true,
      });
    await flush();
    expect(document.querySelectorAll('#bugpin-widget')).toHaveLength(1);
    root = document.getElementById('bugpin-widget')!.shadowRoot!.getElementById('bugpin-root')!;
    expect(root.querySelectorAll('button')).toHaveLength(2);
    BugPin.open({ category: written.id });
    expect(active()).toBe(false);
    await flush();
    expect(root.querySelector('h1')?.textContent).toBe('Tell us more');
    expect(root.textContent).toContain('Powered by');
    expect(!!root.querySelector('#bugpin-email-hint')).toBe(!hosted);
    BugPin.close();
    await flush();
    expect(active()).toBe(true);
    BugPin.open();
    await flush();
    expect(root.querySelector('#category-title')?.textContent).toBe('How can we help?');
  });
}

it('keeps Feedback drafts, private media and interrupted recordings in their own purpose', async () => {
  const { draftStorage } = await import('../../src/storage/draft-storage');
  const { recordingStore } = await import('../../src/storage/recording-store');
  const { App } = await import('../../src/components/App');
  const key = JSON.stringify([config.apiKey, 'feedback']);
  await draftStorage.save(
    key,
    {
      categoryId: written.id,
      expectedDestination: 'feedback',
      title: '',
      description: 'Private',
      reporterEmail: '',
      reporterName: '',
      priority: 'medium',
    },
    'details',
    [
      {
        id: 'screen',
        annotated: false,
        timestamp: new Date(),
        dataUrl: 'data:image/png;base64,QQ==',
        mimeType: 'image/png',
        imagePixelRatio: 2,
        pageMarks: {
          marks: [
            {
              number: 1,
              note: 'Here',
              rect: { x: 1, y: 2, width: 4, height: 3 },
              element: { tag: 'p', selector: '#secret' },
            },
          ],
        },
      },
    ]
  );
  config = { ...config, profile: separate() };
  const recover = mock(async (storage: string) => {
    expect(active()).toBe(false);
    expect(storage).toBe(key);
    if (recover.mock.calls.length > 1) return null;
    return {
      sessionId: 'clip',
      blob: new Blob(['clip']),
      mimeType: 'video/webm',
      durationMs: 2500,
      hasAudio: false,
      startedAt: new Date().toISOString(),
    };
  });
  configureDiagnostics(config);
  render(
    <App
      config={config}
      deps={{
        recordingStore: { ...recordingStore, recover, remove: mock(async () => {}) },
        isRecordingSupported: () => true,
      }}
    />,
    root
  );
  await flush();
  event('open', bug.id);
  await flush();
  expect(root.querySelector('textarea')?.value).toBe('');
  expect(recover).not.toHaveBeenCalled();
  event('close');
  await flush();
  event('open', written.id);
  await flush();
  const draft = await draftStorage.load(key);
  expect(draft?.media).toHaveLength(2);
  expect(draft?.media[0].pageMarks?.marks[0].note).toBe('Here');
  expect(draft?.media[0].pageMarks?.marks[0].element).toBeUndefined();
  expect(draft?.media[0].imagePixelRatio).toBeUndefined();
  expect(draft?.media[1].blob?.size).toBe(4);
  expect(draft?.formData.description).toBe('Private');
  expect(active()).toBe(false);
});

it('cancels a Feedback recording before consent and restores Reports collectors', async () => {
  await mount(separate(true));
  button('Ideas').click();
  await flush();
  expect(active()).toBe(false);
  button('Recording').click();
  await flush();
  expect(active()).toBe(false);
  expect(root.querySelector('[role=dialog]')).toBeTruthy();
  event('close');
  await flush();
  expect(active()).toBe(true);
  expect(document.activeElement).toBe(button('Ideas'));
});

it('keeps collectors off after a refresh disables Reports', async () => {
  const { CategoryChangedError } = await import('../../src/api/submit');
  await mount(separate());
  event('open', written.id);
  await flush();
  const message = root.querySelector('textarea')!;
  message.value = 'Great service';
  message.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
  submitReport.mockRejectedValueOnce(new CategoryChangedError());
  const profile: PublicWidgetProfile = {
    launcherMode: 'separate',
    feedback: { ...feedback, launcher: launcher('Only feedback') },
  };
  globalThis.fetch = Object.assign(
    async () =>
      Response.json({
        success: true,
        config: { profile, features: { userActivityCapture: 'automatic' } },
      }),
    { preconnect: original.preconnect }
  );
  button('Send feedback').click();
  await flush();
  expect(active()).toBe(false);
  root.querySelector<HTMLButtonElement>('[role=dialog] button')!.click();
  await flush();
  button('Send feedback').click();
  await flush();
  expect(active()).toBe(false);
  expect(event('open', bug.id).invalid).toBe(true);
});

it('revalidates profiled retries and strips technical context before storage and upload', async () => {
  const { bufferReport, getPendingReports, syncPendingReports, clearBuffer, nextRecovery } =
    await import('../../src/storage/report-buffer');
  await clearBuffer();
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  const report = {
    apiKey: config.apiKey,
    serverUrl: config.serverUrl,
    profiled: true,
    categoryId: written.id,
    expectedDestination: 'feedback' as const,
    submissionId: 'feedback',
    description: 'My note',
    metadata: { url: 'secret' },
    media: [
      {
        dataUrl: 'data:image/png;base64,QQ==',
        mimeType: 'image/png',
        imagePixelRatio: 2,
        pageMarks: {
          marks: [
            {
              number: 1,
              note: 'Here',
              rect: { x: 1, y: 2, width: 4, height: 3 },
              element: { tag: 'p', selector: '#secret' },
            },
          ],
        },
      },
    ],
  };
  await bufferReport(report);
  const [queued] = await getPendingReports();
  expect(queued.metadata).toBeUndefined();
  expect(queued.media?.[0].imagePixelRatio).toBeUndefined();
  expect(JSON.stringify(queued)).not.toContain('secret');
  await bufferReport({ ...report, submissionId: 'wrong', categoryId: bug.id });
  Object.defineProperty(navigator, 'onLine', { value: true });
  const sends: FormData[] = [];
  let reads = 0;
  globalThis.fetch = Object.assign(
    async (_url: RequestInfo | URL, options?: RequestInit) => {
      if (options?.body) sends.push(options.body as FormData);
      else reads++;
      return Response.json({ success: true, config: { profile: combined() } });
    },
    { preconnect: original.preconnect }
  );
  try {
    expect(await syncPendingReports()).toEqual({ synced: 1, failed: 1 });
    expect(sends).toHaveLength(1);
    expect(reads).toBe(1);
    expect(sends[0].get('data')).not.toContain('secret');
    expect(sends[0].get('data')).toContain('Here');
    expect(sends[0].get('media')).toBeTruthy();
    expect(
      await nextRecovery(config.apiKey, config.serverUrl, undefined, 'reports')
    ).toBeUndefined();
    expect(
      (await nextRecovery(config.apiKey, config.serverUrl, undefined, 'feedback'))?.submissionId
    ).toBe('wrong');
  } finally {
    await clearBuffer();
  }
});

it('limits Reports copy by preset and keeps the heading of a second bug form', async () => {
  const other = { ...bug, id: 'another-bug', label: 'Another bug' };
  reports.categories.push(other);
  Object.assign(reports.dialog, {
    dialogSubmitButtonText: bundle('Report it'),
    dialogTitlePlaceholder: bundle('What broke?'),
    dialogDescriptionPlaceholder: bundle('Steps?'),
  });
  await mount(combined());
  for (const form of [feature, bug, other]) {
    event('open', form.id);
    await flush();
    expect(root.querySelector('h1')?.textContent).toBe(form === bug ? 'Send a report' : form.label);
    expect(document.activeElement).toBe(root.querySelector('#bugpin-title-input'));
    expect(root.querySelector<HTMLInputElement>('#bugpin-title-input')?.placeholder).toBe(
      form === feature ? categoryFormText.en.request : 'What broke?'
    );
    expect(root.querySelector('textarea')?.placeholder).toBe(
      form === feature ? categoryFormText.en.requestDetails : 'Steps?'
    );
    button(form === feature ? categoryFormText.en.sendRequest : 'Report it');
    event('close');
    await flush();
  }
});

it('uses only explicit Feedback copy and retains the rest of each form’s defaults', async () => {
  feedback.dialog.dialogTitle = config.dialogTitle;
  feedback.dialog.dialogSubmitButtonText = bundle('Tell our team');
  await mount(separate());
  for (const form of [rating, written]) {
    event('open', form.id);
    await flush();
    expect(root.querySelector('h1')?.textContent).toBe(form.label);
    expect(root.querySelector('textarea')?.placeholder).toBe(
      form === rating ? categoryFormText.en.rate : categoryFormText.en.giveFeedback
    );
    button('Tell our team');
    event('close');
    await flush();
  }
});

it('does not refocus Change category on failed submission', async () => {
  await mount(combined());
  event('open', feature.id);
  await flush();
  const field = root.querySelector<HTMLInputElement>('#bugpin-title-input')!;
  field.value = 'Save search';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
  submitReport.mockRejectedValueOnce(new Error('Unavailable'));
  button(categoryFormText.en.sendRequest).click();
  await flush();
  expect(submitReport).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(field);
});

for (const rate of [true, false]) {
  it(`keeps Reports diagnostics after an automatic invitation is ${rate ? 'rated and left' : 'ignored'}`, async () => {
    config.projectId = 'shop';
    config.invitationSettings = {
      timing: { ...DEFAULT_INVITATION_TIMING, initialDays: 0 },
      invitations: [
        {
          id: 'automatic',
          enabled: true,
          categoryId: rating.id,
          question: { en: 'Rate us' },
          mode: 'automatic',
          maybeLater: true,
          neverAsk: false,
        },
      ],
    };
    await mount(combined());
    expect(root.textContent).toContain('Rate us');
    expect(active()).toBe(true);
    document.body.appendChild(document.createElement('button')).click();
    expect(getUserActivity().length).toBeGreaterThan(0);
    if (rate) {
      root.querySelector<HTMLInputElement>('section input[type=radio]')!.click();
      await flush();
      expect(active()).toBe(false);
      expect(getUserActivity()).toHaveLength(0);
    }
    event('open', bug.id);
    expect(active()).toBe(true);
    await flush();
    expect(root.querySelector('h1')?.textContent).toBe('Send a report');
    expect(active()).toBe(true);
    expect(getUserActivity().length > 0).toBe(!rate);
  });
}

it('resumes collection when moving straight from the Feedback launcher menu into Reports', async () => {
  await mount(separate(true));
  button('Ideas').click();
  await flush();
  expect(active()).toBe(false);
  button('Bugs').click();
  await flush();
  expect(active()).toBe(true);
  expect(root.querySelector('[role=menu]')?.textContent).toContain(bug.label);
});

it('moves both tabs within a short viewport when neither side has enough room', async () => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 320 });
  HTMLElement.prototype.getBoundingClientRect = function () {
    return this.textContent === 'Bugs'
      ? new window.DOMRect(768, 106, 44, 108)
      : new window.DOMRect(768, 100, 44, 120);
  };
  const profile = separate();
  profile.reports!.launcher!.launcherStyle = 'edge';
  profile.feedback!.launcher!.launcherStyle = 'edge';
  await mount(profile);
  const shift = (label: string) =>
    button(label).parentElement!.style.getPropertyValue('--bugpin-launcher-shift');
  expect(shift('Bugs')).toBe('-22px');
  expect(shift('Ideas')).toBe('100px');
});

it('repositions overlapping separate launchers and resets placement on resize', async () => {
  let left = 300;
  HTMLElement.prototype.getBoundingClientRect = function () {
    const x = this.textContent === 'Bugs' ? 300 : left;
    return new window.DOMRect(x, 500, 60, 42);
  };
  await mount(separate());
  const style = button('Ideas').parentElement!.style;
  expect(style.getPropertyValue('--bugpin-launcher-shift')).toBe('-50px');
  left = 110;
  window.dispatchEvent(new Event('resize'));
  expect(style.getPropertyValue('--bugpin-launcher-shift')).toBe('');
});

it('expires legacy media and restores a matching general legacy draft on explicit open', async () => {
  const { draftStorage } = await import('../../src/storage/draft-storage');
  const key = 'bugpin-draft-media-saved-at-' + config.apiKey;
  await draftStorage.save(
    config.apiKey,
    {
      title: '',
      description: 'Our old feedback',
      priority: 'medium',
      reporterName: '',
      reporterEmail: '',
      categoryId: written.id,
      expectedDestination: 'feedback',
    },
    'details',
    [
      {
        id: 'stale',
        timestamp: new Date(),
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,QQ==',
        annotated: false,
      },
    ]
  );
  localStorage.setItem(key, new Date(0).toISOString());
  await mount(separate());
  expect(localStorage.getItem(key)).toBeNull();
  event('open', bug.id);
  await flush();
  expect(root.querySelector('textarea')?.value).toBe('');
  event('close');
  await flush();
  event('open', written.id);
  await flush();
  expect(root.querySelector('textarea')?.value).toBe('Our old feedback');
  expect(active()).toBe(false);
});

it('does not infer a purpose for unscoped recordings or rejected submissions', async () => {
  const { recordingStore } = await import('../../src/storage/recording-store');
  const { nextRecovery, saveRecovery, removeBufferedReport } =
    await import('../../src/storage/report-buffer');
  const { apiKey, serverUrl } = config;
  const sessionId = await recordingStore.begin({ apiKey, mimeType: 'video/webm', hasAudio: false });
  if (!sessionId) throw new Error('Missing recording session');
  const id = 'unscoped';
  try {
    await recordingStore.addChunk(sessionId, 0, new Blob(['legacy recording']), 1500);
    recordingStore.release(sessionId);
    await saveRecovery({
      id,
      submissionId: id,
      apiKey,
      serverUrl,
      createdAt: new Date().toISOString(),
      retryCount: 0,
      recoverUntil: Date.now() + 60_000,
    });
    reports.capture.features.screenRecording = true;
    await mount(combined());
    for (const form of [bug, written]) {
      expect(await nextRecovery(apiKey, serverUrl, undefined, form.destination)).toBeUndefined();
      event('open', form.id);
      await flush();
      expect(root.querySelector('#bugpin-description')).toBeTruthy();
      expect(root.textContent).not.toContain('Recovered');
      event('close');
      await flush();
    }
    expect((await recordingStore.recover(apiKey))?.sessionId).toBe(sessionId);
    expect((await nextRecovery(apiKey, serverUrl))?.id).toBe(id);
  } finally {
    await recordingStore.remove(apiKey, sessionId);
    await removeBufferedReport(id);
  }
});

it('allows the host to show branding and disable the portal when the server hides branding', async () => {
  globalThis.fetch = Object.assign(
    async () =>
      Response.json({
        success: true,
        config: {
          profile: combined(),
          hidePoweredBy: true,
          portalUrl: 'https://portal.example.com',
        },
      }),
    { preconnect: original.preconnect }
  );
  const entry = '../../src/index.ts?profile-branding';
  const { default: BugPin }: typeof import('../../src/index') = await import(entry);
  await BugPin.init({ apiKey: 'project', hidePoweredBy: false, portalUrl: null });
  await flush();
  root = document.getElementById('bugpin-widget')!.shadowRoot!.getElementById('bugpin-root')!;
  BugPin.open({ category: bug.id });
  await flush();
  expect(root.textContent).toContain('Powered by');
  expect(root.querySelector('#bugpin-email-hint')).toBeNull();
});

it('sends a manual rating from the combined menu without invitation or diagnostic data', async () => {
  offerFeedbackInvitation();
  await mount(combined(true));
  button('Help').click();
  await flush();
  button(rating.label).click();
  expect(active()).toBe(false);
  expect(event('open', bug.id).accepted).toBe(false);
  await flush();
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(root.querySelector('[role=menu], [role=dialog]')).toBeNull();
  const panel = root.querySelector('section')!;
  expect(panel.getAttribute('aria-label')).toBe(rating.label);
  const stars = panel.querySelectorAll<HTMLInputElement>('input[type=radio]');
  expect(stars).toHaveLength(5);
  expect(document.activeElement).toBe(stars[0]);
  expect(panel.querySelectorAll('button')).toHaveLength(1);
  stars[3].click();
  await flush();
  expect(submitReport).not.toHaveBeenCalled();
  const send = button(categoryFormText.en.sendRating);
  send.click();
  send.click();
  await flush();
  expect(submitReport).toHaveBeenCalledTimes(1);
  const input = submitReport.mock.calls[0][0];
  expect(input).toMatchObject({
    categoryId: rating.id,
    expectedDestination: 'feedback',
    rating: 4,
  });
  expect(input.invitationId).toBeUndefined();
  expect(input.invitationQuestion).toBeUndefined();
  expect(input.metadata).toBeUndefined();
  expect(root.querySelector('section')).toBeNull();
  expect(document.activeElement).toBe(button('Help'));
  expect(active()).toBe(true);
});

it('opens a lone rating beside its own launcher and restores focus and diagnostics on close', async () => {
  feedback.categories = [rating];
  await mount(separate());
  button('Ideas').click();
  await flush();
  expect(root.querySelector('section')?.closest('.fixed')?.contains(button('Ideas'))).toBe(true);
  button('Bugs').click();
  event('capture');
  await flush();
  expect(root.querySelector('[role=menu], [role=dialog]')).toBeNull();
  expect(active()).toBe(false);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await flush();
  expect(root.querySelector('section')).toBeNull();
  expect(document.activeElement).toBe(button('Ideas'));
  expect(active()).toBe(true);
  button('Ideas').click();
  await flush();
  event('close');
  await flush();
  expect(root.querySelector('section')).toBeNull();
  expect(active()).toBe(true);
});

it('opens the full rating form when a rating needs additional fields', async () => {
  feedback.categories = [{ ...rating, fields: { ...rating.fields, title: 'required' } }];
  await mount(separate());
  button('Ideas').click();
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe('Tell us more');
  expect(root.querySelector('[role=dialog] input[type=radio]')).toBeTruthy();
  expect(root.querySelector('section input[type=radio]')).toBeNull();
});
