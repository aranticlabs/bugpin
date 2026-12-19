import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { defaultCategorySettings } from '@shared/categories';
import { DEFAULT_PROMPT_TIMING, type Prompt } from '@shared/prompts';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { widgetRoutes } from '../src/routes/widget/submit';
import { promptsService } from '../src/services/prompts.service';
import { openPortalDatabase } from './portal/helpers';

const prompt: Prompt = {
  id: 'checkout',
  categoryId: 'rating',
  name: 'Private campaign name',
  enabled: true,
  mode: 'automatic',
  question: { en: 'How was checkout?' },
  maybeLater: true,
  neverAsk: true,
};
const original = { promptId: 'checkout', promptQuestion: 'Wie war der Einkauf?' };
const response = { ...original, categoryId: 'rating', rating: 5, expectedDestination: 'feedback' };
let close: () => void;
let apiKey: string;
let projectId: string;
const categories = defaultCategorySettings();
categories.categories = categories.categories.map((c) => ({ ...c, public: true }));

beforeEach(async () => {
  close = await openPortalDatabase();
  const project = await projectsRepo.create({ name: 'Shop', settings: { categories } });
  apiKey = project.apiKey;
  projectId = project.id;
});
afterEach(() => close());

async function config() {
  const result = await widgetRoutes.request('/config/' + apiKey);
  expect(result.status).toBe(200);
  return ((await result.json()) as { config: Record<string, unknown> }).config;
}
function submit(body: unknown) {
  return widgetRoutes.request('/submit', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

it('skips loading prompt settings when the project only offers the default bug form', async () => {
  projectsRepo.mutateSettings(projectId, (settings) => ({
    ...settings,
    categories: defaultCategorySettings(),
  }));
  const read = spyOn(promptsService, 'global');
  try {
    const defaults = await config();
    expect(defaults).not.toHaveProperty('prompts');
    expect(defaults).not.toHaveProperty('projectId');
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }
});

it('omits empty settings, limits public prompt data and retains historical details on queue delivery', async () => {
  expect(await config()).not.toHaveProperty('prompts');
  const settings = { prompts: [prompt], timing: DEFAULT_PROMPT_TIMING };
  expect((await promptsService.save(settings)).success).toBe(true);
  const offered = await config();
  expect(offered).toMatchObject({
    projectId,
    prompts: { prompts: [{ id: prompt.id, maybeLater: true, neverAsk: true }] },
  });
  expect(JSON.stringify(offered)).not.toContain(prompt.name);
  await promptsService.save({ prompts: [{ ...prompt, enabled: false }] }, projectId);
  expect(await config()).not.toHaveProperty('prompts');
  const payload = { ...response, submissionId: 'delivery-1' };
  const delivery = await submit(payload);
  const result = (await delivery.json()) as { reportId: string };
  expect(delivery.status, JSON.stringify(result)).toBe(201);
  expect(await reportsRepo.findById(result.reportId)).toMatchObject({
    ...original,
    rating: 5,
    categoryId: 'rating',
  });
  expect(await (await submit(payload)).json()).toMatchObject({ reportId: result.reportId });
  await promptsService.save({
    ...settings,
    prompts: [{ ...prompt, question: { en: 'New question' } }],
  });
  expect(
    (await submit({ ...original, categoryId: 'feedback', description: 'Nice checkout' })).status
  ).toBe(201);
});

it('applies current field, destination, visibility and rating constraints to queued feedback', async () => {
  for (const body of [
    { ...response, rating: 6 },
    { ...response, rating: undefined },
    { ...response, expectedDestination: 'reports' },
    { ...response, promptQuestion: 'a'.repeat(301) },
    { ...response, promptId: 'bad id' },
    { ...original, categoryId: 'feedback' },
  ]) {
    expect((await submit(body)).status).toBe(400);
  }
  projectsRepo.mutateSettings(projectId, (settings) => ({
    ...settings,
    categories: defaultCategorySettings(),
  }));
  expect((await submit(response)).status).toBe(400);
});

it('keeps legacy bug reports voluntary and rejects invitation details outside a public feedback or rating form', async () => {
  const legacy = { title: 'Broken checkout' };
  const accepted = await submit(legacy);
  expect(accepted.status).toBe(201);
  const { reportId } = (await accepted.json()) as { reportId: string };
  const report = await reportsRepo.findById(reportId);
  expect(report?.categoryId).toBe('bug-report');
  expect(report?.promptId).toBeUndefined();
  expect(report?.promptQuestion).toBeUndefined();
  for (const categoryId of [undefined, 'bug-report', 'feature-request']) {
    const invalid = await submit({ ...legacy, ...original, categoryId });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: 'INVALID_PROMPT' });
  }
});

it('retains the invitation and strips page context when rating diagnostics are disabled', async () => {
  const result = await submit({
    ...response,
    metadata: {
      url: 'https://shop.example/private',
      browser: { name: 'Example', version: '1', userAgent: 'test' },
      device: { type: 'desktop', os: 'Linux' },
      viewport: { width: 320, height: 540, devicePixelRatio: 1 },
      timestamp: new Date().toISOString(),
    },
  });
  expect(result.status).toBe(201);
  const { reportId } = (await result.json()) as { reportId: string };
  const item = await reportsRepo.findById(reportId);
  expect(item).toMatchObject({ ...original, rating: 5 });
  expect(item?.metadata.url).toBeUndefined();
  expect(item?.metadata.browser).toBeUndefined();
});
