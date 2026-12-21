import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import { defaultCategorySettings } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { DEFAULT_INVITATION_TIMING, type PublicInvitation } from '@shared/widget-invitations';
import type { WidgetConfig } from '../../src/config';
import type { SubmitReportInput } from '../../src/api/submit';
import { setLocale } from '../../src/i18n';
import { invitationApi } from '../../src/lib/invitation-api';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const rating: PublicInvitation = {
  id: 'checkout',
  categoryId: 'rating',
  enabled: true,
  mode: 'automatic',
  question: { en: 'How was checkout?', de: 'Wie war der Einkauf?' },
  maybeLater: true,
  neverAsk: true,
};
const written: PublicInvitation = {
  ...rating,
  id: 'dashboard',
  categoryId: 'feedback',
  mode: 'developer',
  question: { en: 'What could we improve?' },
};
const categories = defaultCategorySettings().categories.map((c) => ({ ...c, public: true }));
const submitReport = mock(async (_input: SubmitReportInput) => ({ success: true }));
let config: WidgetConfig;
let restore: () => void;
let root: HTMLElement;
const flush = () => new Promise((resolve) => setTimeout(resolve, 16));

beforeEach(async () => {
  restore = installDom();
  installFakeIndexedDB();
  const { defaultConfig } = await import('../../src/config');
  config = {
    ...defaultConfig,
    apiKey: 'project-key',
    projectId: 'shop',
    serverUrl: 'https://installation.example',
    categories,
    reporterName: 'Private name',
    invitationSettings: {
      timing: { ...DEFAULT_INVITATION_TIMING, initialDays: 0 },
      invitations: [rating, written],
    },
  };
  root = document.body.appendChild(document.createElement('div'));
  submitReport.mockClear();
});
afterEach(() => {
  render(null, root);
  setLocale('en');
  restore();
});
async function mount(online = true) {
  const { App } = await import('../../src/components/App');
  render(<App config={config} deps={online ? { submitReport } : undefined} />, root);
  await flush();
}
function button(label: string) {
  const target = Array.from(root.querySelectorAll('button')).find((el) =>
    el.textContent?.includes(label)
  );
  if (!target) throw new Error('Missing button ' + label);
  return target;
}
async function score() {
  const stars = root.querySelectorAll<HTMLInputElement>('section input[type=radio]');
  expect(stars.length).toBe(5);
  expect(stars[3].getAttribute('aria-label')).toBeTruthy();
  stars[3].click();
  await flush();
}
function input(selector: string, value: string) {
  const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!field) throw new Error('Missing field ' + selector);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('uses the localized automatic invitation, protects active input, validates email and sends only on explicit submit', async () => {
  setLocale('de');
  await mount();
  expect(root.textContent).toContain(rating.question.de!);
  await score();
  invitationApi.showFeedbackInvitation();
  await flush();
  expect(root.textContent).toContain(rating.question.de!);
  expect(root.querySelector('#bugpin-invitation-name')).toBeNull();
  input('#bugpin-invitation-email', 'invalid');
  await flush();
  button(categoryFormText.de.sendRating).click();
  await flush();
  expect(root.querySelector('[role=alert]')).toBeTruthy();
  expect(submitReport).not.toHaveBeenCalled();
  input('#bugpin-invitation-email', 'shop@example.test');
  await flush();
  input('#bugpin-invitation-description', 'Great!');
  await flush();
  const send = button(categoryFormText.de.sendRating);
  send.click();
  send.click();
  await flush();
  expect(submitReport).toHaveBeenCalledTimes(1);
  const payload = submitReport.mock.calls[0][0];
  expect(payload).toMatchObject({
    rating: 4,
    categoryId: 'rating',
    expectedDestination: 'feedback',
    invitationId: 'checkout',
    invitationQuestion: rating.question.de,
    reporterEmail: 'shop@example.test',
    description: 'Great!',
  });
  expect(payload.reporterName).toBeUndefined();
  expect(payload.metadata).toBeUndefined();
  expect(payload.submissionId).toBeTruthy();
  expect(root.querySelector('section')).toBeNull();
});

it('queues the question and score offline and starts the submission pause immediately', async () => {
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  const { getPendingReports, clearBuffer } = await import('../../src/storage/report-buffer');
  await clearBuffer();
  try {
    invitationApi.showRatingInvitation({ question: 'How was delivery?' });
    await mount(false);
    await score();
    button(categoryFormText.en.sendRating).click();
    await flush();
    const reports = await getPendingReports();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      invitationId: 'checkout',
      invitationQuestion: 'How was delivery?',
      rating: 4,
    });
    expect(reports[0].metadata).toBeUndefined();
    invitationApi.showRatingInvitation();
    await flush();
    expect(root.querySelector('section')).toBeNull();
    const prefs = JSON.parse(
      localStorage.getItem('bugpin-invitations-https://installation.example/shop')!
    );
    expect(prefs.pauses[0].until).toBeGreaterThan(Date.now() + 179 * 86400000);
  } finally {
    await clearBuffer();
  }
});

it('opens written feedback from an eligible developer call and enforces the full required message', async () => {
  await mount();
  invitationApi.showFeedbackInvitation({ id: 'dashboard', question: 'Share your experience?' });
  await flush();
  expect(root.textContent).toContain('Share your experience?');
  button('Give feedback').click();
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe(categories[2].label);
  button(categoryFormText.en.sendFeedback).click();
  await flush();
  expect(root.textContent).toContain(categoryFormText.en.required);
  expect(submitReport).not.toHaveBeenCalled();
  input('textarea', 'A detailed message');
  await flush();
  button(categoryFormText.en.sendFeedback).click();
  await flush();
  expect(submitReport.mock.calls[0][0]).toMatchObject({
    invitationId: 'dashboard',
    invitationQuestion: 'Share your experience?',
    categoryId: 'feedback',
    description: 'A detailed message',
  });
});

it('hands required media to the full dialog with the selected score', async () => {
  config.categories = categories.map((c) =>
    c.id === 'rating' ? { ...c, fields: { ...c.fields, media: 'required' } } : c
  );
  await mount();
  await score();
  expect(root.querySelector('h1')?.textContent).toBe(categories[3].label);
  expect(root.querySelector<HTMLInputElement>('input:checked')?.value).toBe('4');
  button(categoryFormText.en.sendRating).click();
  await flush();
  expect(root.textContent).toContain(categoryFormText.en.mediaRequired);
  expect(submitReport).not.toHaveBeenCalled();
});

it('allows Escape without sending a score and keeps manual entry available', async () => {
  await mount();
  await score();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await flush();
  expect(root.querySelector('section')).toBeNull();
  const detail = { category: 'feedback', accepted: false };
  document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
  expect(detail.accepted).toBe(true);
  invitationApi.showRatingInvitation();
  await flush();
  expect(root.textContent).not.toContain(rating.question.en);
  expect(submitReport).not.toHaveBeenCalled();
});

it('blocks direct opens, capture and duplicate sends while an inline request is in flight', async () => {
  const { App } = await import('../../src/components/App');
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const send = mock(async () => {
    await pending;
    return { success: true };
  });
  const captureScreenshot = mock(async () => 'data:image/png;base64,AA==');
  render(
    <App
      config={{ ...config, enableScreenshot: true }}
      deps={{ submitReport: send, captureScreenshot }}
    />,
    root
  );
  await flush();
  await score();
  const submit = button(categoryFormText.en.sendRating);
  submit.click();
  submit.click();
  const detail = { category: 'feedback', accepted: false };
  document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
  document.dispatchEvent(new CustomEvent('bugpin:capture'));
  await flush();
  expect(detail.accepted).toBe(false);
  expect(captureScreenshot).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await flush();
  expect(root.querySelector('section')).toBeTruthy();
  finish();
  await flush();
  expect(root.querySelector('section')).toBeNull();
});

it('keeps developer requests out of an active manual form and uses no invitation when disabled', async () => {
  config.invitationSettings = undefined;
  await mount();
  const detail = { category: 'feedback', accepted: false };
  document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
  expect(detail.accepted).toBe(true);
  invitationApi.showRatingInvitation();
  await flush();
  expect(root.querySelector('h1')?.textContent).toBe(categories[2].label);
  expect(root.textContent).not.toContain(rating.question.en);
  await invitationApi.resetIdentity();
});
