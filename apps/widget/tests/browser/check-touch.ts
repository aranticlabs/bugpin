import { chromium, type Page } from 'playwright-core';

interface Check {
  entry: string;
  passed: string;
  /** Pages that need real input set `data-ready` and are driven here before they pass */
  drive?: (page: Page) => Promise<void>;
  hasTouch?: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface LiveAnnotationState {
  hostClicks: number;
  backdropClicks: number;
  cancelled: number;
  layer: string | undefined;
}

interface LiveAnnotationCheck {
  center: (label: string) => Point;
  hostButton: () => Point;
  barIsHitTested: (label: string) => boolean;
  state: () => LiveAnnotationState;
}

const liveAnnotation = (page: Page) => ({
  center: (label: string) =>
    page.evaluate(
      (name) =>
        (
          window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
        ).liveAnnotationCheck.center(name),
      label
    ),
  hostButton: () =>
    page.evaluate(() =>
      (
        window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
      ).liveAnnotationCheck.hostButton()
    ),
  barIsHitTested: (label: string) =>
    page.evaluate(
      (name) =>
        (
          window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
        ).liveAnnotationCheck.barIsHitTested(name),
      label
    ),
  state: () =>
    page.evaluate(() =>
      (
        window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
      ).liveAnnotationCheck.state()
    ),
});

function expectState(
  state: LiveAnnotationState,
  expected: Partial<LiveAnnotationState>,
  step: string
) {
  for (const [name, value] of Object.entries(expected)) {
    const actual = state[name as keyof LiveAnnotationState];
    if (actual !== value) throw new Error(`${step}: ${name} is ${actual}, expected ${value}`);
  }
}

/** A host modal opened after the switch to Interact: the host stays usable and so does the bar. */
async function driveLiveAnnotationHostModal(page: Page) {
  const check = liveAnnotation(page);
  const host = await check.hostButton();
  await page.mouse.click(host.x, host.y);
  expectState(await check.state(), { hostClicks: 1, layer: 'popover' }, 'Host modal click');

  if (await check.barIsHitTested('Cancel')) {
    throw new Error('The bar was not inert under the host modal, so the check proves nothing');
  }
  // Chromium with touch emulation reports a coarse pointer, so the bar shows Element.
  const mark = await check.center('Mark|Element');
  await page.mouse.click(mark.x, mark.y);
  await page.waitForTimeout(50);
  expectState(await check.state(), { layer: 'modal', hostClicks: 1 }, 'Mark by mouse');

  const interact = await check.center('Interact');
  await page.mouse.click(interact.x, interact.y);
  await page.waitForTimeout(50);
  expectState(await check.state(), { layer: 'popover' }, 'Interact in the widget dialog');

  const cancel = await check.center('Cancel');
  await page.touchscreen.tap(cancel.x, cancel.y);
  await page.waitForTimeout(50);
  expectState(
    await check.state(),
    { cancelled: 1, hostClicks: 1, backdropClicks: 0 },
    'Cancel by touch'
  );
}

const checks: Check[] = [
  { entry: 'annotation-touch.tsx', passed: 'Mouse drag passed after touchend and touchcancel.' },
  {
    entry: 'annotation-shapes.tsx',
    passed: 'Arrow endpoints stayed editable through export, undo and redo.',
  },
  {
    entry: 'line-handles.ts',
    passed: 'Touch picked the nearest handle on a short line.',
  },
  {
    entry: 'frosted-edges.ts',
    passed: 'The blur stayed opaque at the edges of the screenshot.',
  },
  {
    entry: 'annotation-redaction.tsx',
    passed:
      'The blur region hid fine detail, kept its size when rotated and followed a multi-selection.',
  },
  {
    entry: 'live-annotation-host-modal.tsx',
    passed:
      'The inert marking bar took mouse and touch presses under a host modal in Interact mode.',
    drive: driveLiveAnnotationHostModal,
    hasTouch: true,
  },
];

const browser = await chromium.launch();
try {
  for (const { entry, passed, drive, hasTouch } of checks) {
    const bundle = await Bun.build({
      entrypoints: [`${import.meta.dir}/${entry}`],
      target: 'browser',
    });
    if (!bundle.success) throw new Error(bundle.logs.map((log) => log.message).join('\n'));

    const page = await browser.newPage({ hasTouch });
    await page.addScriptTag({ content: await bundle.outputs[0].text() });
    if (drive) {
      await page.locator('html[data-ready], html[data-error]').waitFor();
      if ((await page.locator('html').getAttribute('data-error')) === null) {
        await drive(page);
        await page.evaluate(() => document.documentElement.setAttribute('data-result', 'passed'));
      }
    }
    await page.locator('html[data-result], html[data-error]').waitFor();
    const error = await page.locator('html').getAttribute('data-error');
    if (error !== null) throw new Error(`${entry}: ${error}`);
    console.log(passed);
    await page.close();
  }
} finally {
  await browser.close();
}
