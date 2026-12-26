import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import { checkRecordingExpiry } from './recording-expiry';

interface Check {
  entry: string;
  passed: string;
  /** Pages that need real input set `data-ready` and are driven here before they pass */
  drive?: (page: Page) => Promise<void>;
  hasTouch?: boolean;
  /** Emulates a phone, whose visual viewport can pan and zoom inside the layout viewport */
  isMobile?: boolean;
  /** Pages that check where the widget lays out its UI need its compiled Tailwind styles */
  styled?: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface LiveAnnotationState {
  hostClicks: number;
  backdropClicks: number;
  hostTouchEnds: number;
  canceled: number;
  layer: string | undefined;
  pins: number;
  note: string | null;
  noteHeight: number;
  noteFocused: boolean;
  hostModal: boolean;
  hostFocused: boolean;
}

interface CheckBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface LiveAnnotationCheck {
  center: (label: string) => Point;
  hostButton: () => Point;
  hostLabel: () => Point;
  testElement: (testId: string) => Point;
  compareWithBrowser: () => { mismatches: string[]; seen: string[] };
  hostLabelBox: () => CheckBox | null;
  highlight: () => CheckBox | null;
  barIsHitTested: (label: string) => boolean;
  state: () => LiveAnnotationState;
  captured: () => { testAttribute?: string; note?: string }[] | null;
  restart: () => Promise<void>;
}

type LiveAnnotationWindow = { liveAnnotationCheck: LiveAnnotationCheck };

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
  restart: () =>
    page.evaluate(() =>
      (
        window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
      ).liveAnnotationCheck.restart()
    ),
  hostLabel: () =>
    page.evaluate(() =>
      (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.hostLabel()
    ),
  testElement: (testId: string) =>
    page.evaluate(
      (id) => (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.testElement(id),
      testId
    ),
  compareWithBrowser: () =>
    page.evaluate(() =>
      (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.compareWithBrowser()
    ),
  hostLabelBox: () =>
    page.evaluate(() =>
      (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.hostLabelBox()
    ),
  highlight: () =>
    page.evaluate(() =>
      (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.highlight()
    ),
  captured: () =>
    page.evaluate(() => (window as unknown as LiveAnnotationWindow).liveAnnotationCheck.captured()),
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

  // Cancel unmounts the pass before the browser sends the click of the press, and that click
  // must not reach the host modal's backdrop under the bar.
  // A slow press, held past the wait for a trailing click, still belongs to the bar.
  const cancel = await check.center('Cancel');
  await page.mouse.move(cancel.x, cancel.y);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.waitForTimeout(100);
  expectState(
    await check.state(),
    { canceled: 1, hostClicks: 1, backdropClicks: 0, layer: undefined },
    'Cancel by a held mouse press'
  );

  await check.restart();
  expectState(await check.state(), { layer: 'popover' }, 'Restart in Interact');
  const tapped = await check.center('Cancel');
  await page.touchscreen.tap(tapped.x, tapped.y);
  await page.waitForTimeout(100);
  expectState(
    await check.state(),
    { canceled: 2, hostClicks: 1, backdropClicks: 0, hostTouchEnds: 0, layer: undefined },
    'Cancel by touch'
  );

  // The swallowed click ends the guard, so the next press on the backdrop is the host's again.
  await page.mouse.click(tapped.x, tapped.y);
  expectState(await check.state(), { backdropClicks: 1 }, 'Backdrop click after Cancel');
}

/**
 * Mark mode under a host modal, reached from Interact by the inert bar's Mark control. A press on
 * an element inside the host dialog marks it, its note takes typing, Enter and Escape, and Done
 * leaves the host dialog open, modal and focused as before. The host never sees a press.
 */
async function driveLiveAnnotationMarkUnderHostModal(page: Page, touch: boolean) {
  const check = liveAnnotation(page);
  const step = (name: string) => `${touch ? 'Touch' : 'Mouse'}: ${name}`;
  const press = async (point: Point) => {
    if (touch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(100);
  };
  const before = await check.state();
  expectState(
    before,
    { layer: 'popover', hostModal: true, hostFocused: true },
    step('Interact before Mark')
  );

  // In Interact mode the layer is not modal, so the browser's hit testing is the ground truth.
  const { mismatches, seen } = await check.compareWithBrowser();
  if (mismatches.length) {
    throw new Error(`${step('Lookup by position')}: ${mismatches.slice(0, 10).join('; ')}`);
  }
  for (const testId of [
    'host-label',
    'option-2',
    'option-badge',
    'field-b-input',
    'field-b',
    'icon',
    'zero',
    'sticky',
    'faded',
    'wrapper-input',
  ]) {
    if (!seen.includes(testId)) {
      throw new Error(`${step('Lookup by position')}: the grid never reached ${testId}`);
    }
  }

  await press(await check.center('Mark|Element'));
  expectState(await check.state(), { layer: 'modal', hostClicks: 0 }, step('Mark from Interact'));

  const label = await check.hostLabel();
  if (!touch) {
    await page.mouse.move(label.x, label.y);
    await page.waitForTimeout(50);
    const highlight = JSON.stringify(await check.highlight());
    const expected = JSON.stringify(await check.hostLabelBox());
    if (highlight !== expected) {
      throw new Error(`${step('Hover')}: highlight ${highlight}, expected ${expected}`);
    }
  }

  await press(label);
  expectState(
    await check.state(),
    { pins: 1, note: '', noteFocused: true, hostClicks: 0, hostModal: true },
    step('Element mark in the host dialog')
  );
  await page.keyboard.type('Total is wrong');
  const singleLineHeight = (await check.state()).noteHeight;
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Tax is missing');
  const multiline = await check.state();
  expectState(
    multiline,
    { note: 'Total is wrong\nTax is missing', noteFocused: true },
    step('Shift+Enter adds a line')
  );
  if (multiline.noteHeight <= singleLineHeight) throw new Error(step('Note did not grow'));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(50);
  expectState(
    await check.state(),
    { pins: 1, note: null, hostModal: true },
    step('Enter saves the note')
  );

  // Escape on a mark placed right now removes it, and never closes the host dialog.
  await press(label);
  await page.keyboard.type('Draft');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(50);
  expectState(
    await check.state(),
    { pins: 1, note: null, hostModal: true, layer: 'modal' },
    step('Escape on the note')
  );

  // The open dropdown hangs over the field below it, which comes later in the document.
  await press(await check.testElement('option-2'));
  await page.keyboard.type('Wrong option');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(50);
  expectState(await check.state(), { pins: 2, note: null }, step('Mark a dropdown option'));

  await press(await check.center('Done'));
  const marks = JSON.stringify(await check.captured());
  const expected = JSON.stringify([
    { testAttribute: 'data-testid=host-label', note: 'Total is wrong\nTax is missing' },
    { testAttribute: 'data-testid=option-2', note: 'Wrong option' },
  ]);
  if (marks !== expected)
    throw new Error(`${step('Done')}: captured ${marks}, expected ${expected}`);
  expectState(
    await check.state(),
    {
      layer: undefined,
      hostModal: true,
      hostFocused: before.hostFocused,
      hostClicks: 0,
      backdropClicks: 0,
      hostTouchEnds: 0,
    },
    step('Host dialog after Done')
  );
}

interface TouchCheckMark {
  selector?: string;
  testAttribute?: string;
  rect: { left: number; top: number; width: number; height: number };
}

interface LiveAnnotationTouchCheck {
  center: (label: string) => Point;
  target: () => Point;
  hasTouchTools: () => boolean;
  pins: () => number;
  editing: () => boolean;
  captured: () => TouchCheckMark[] | null;
}

type TouchCheckWindow = { liveAnnotationTouchCheck: LiveAnnotationTouchCheck };

const liveAnnotationTouch = (page: Page) => ({
  center: (label: string) =>
    page.evaluate(
      (name) => (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.center(name),
      label
    ),
  target: () =>
    page.evaluate(() => (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.target()),
  hasTouchTools: () =>
    page.evaluate(() =>
      (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.hasTouchTools()
    ),
  pins: () =>
    page.evaluate(() => (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.pins()),
  editing: () =>
    page.evaluate(() => (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.editing()),
  captured: () =>
    page.evaluate(() =>
      (window as unknown as TouchCheckWindow).liveAnnotationTouchCheck.captured()
    ),
});

/** A finger drag. Playwright's touchscreen only taps, so the touch points go through CDP. */
async function touchDrag(page: Page, from: Point, to: Point) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: point(from.x, from.y),
  });
  const steps = 8;
  for (let step = 1; step <= steps; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: point(
        from.x + ((to.x - from.x) * step) / steps,
        from.y + ((to.y - from.y) * step) / steps
      ),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Element mode places an element mark on a tap, and Box mode draws a rectangle on a drag. */
async function driveLiveAnnotationTouch(page: Page) {
  const check = liveAnnotationTouch(page);
  if (!(await check.hasTouchTools())) {
    throw new Error('The pass did not show the Element and Box tools for a coarse pointer');
  }
  const tap = async (point: Point) => {
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForTimeout(100);
  };
  const saveNote = async (step: string) => {
    if (!(await check.editing())) {
      throw new Error(`${step}: no note input opened for the new mark`);
    }
    await page.keyboard.type(step);
    await tap(await check.center('Save note'));
  };

  // Element is the default touch tool.
  await tap(await check.target());
  await saveNote('Element tap');
  const afterTap = await check.pins();
  if (afterTap !== 1) throw new Error(`Element tap: ${afterTap} marks, expected 1`);

  await tap(await check.center('Box'));
  await touchDrag(page, { x: 300, y: 300 }, { x: 420, y: 380 });
  await page.waitForTimeout(100);
  await saveNote('Box drag');
  const afterDrag = await check.pins();
  if (afterDrag !== 2) throw new Error(`Box drag: ${afterDrag} marks, expected 2`);

  await tap(await check.center('Done'));
  await page.waitForTimeout(100);
  const marks = await check.captured();
  const [element, box] = marks ?? [];
  if (marks?.length !== 2 || !element || !box) {
    throw new Error(`Done: captured ${JSON.stringify(marks)}`);
  }
  if (element.testAttribute !== 'data-testid=buy' || element.rect.width !== 160) {
    throw new Error(`Element tap did not mark the element: ${JSON.stringify(element)}`);
  }
  const { left, top, width, height } = box.rect;
  if (box.selector !== undefined || left !== 300 || top !== 300 || width !== 120 || height !== 80) {
    throw new Error(`Box drag did not draw the dragged rectangle: ${JSON.stringify(box)}`);
  }
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ViewportState {
  clientWidth: number;
  clientHeight: number;
  scrollX: number;
  scrollY: number;
  offsetLeft: number;
  offsetTop: number;
  scale: number;
  width: number;
  height: number;
}

interface CapturedPass {
  viewport: ViewportState;
  area: Box;
  rects: Box[];
  marks: { rect: { x: number; y: number; width: number; height: number } }[];
  colors: [number, number, number][];
}

type ViewportCheckWindow = {
  liveAnnotationViewportCheck: Record<string, (argument?: unknown) => unknown>;
};

/** Calls a helper of live-annotation-visual-viewport.tsx in the page. */
function viewportCheck<T>(page: Page, name: string, argument?: unknown): Promise<T> {
  return page.evaluate(
    ([helper, value]) =>
      (window as unknown as ViewportCheckWindow).liveAnnotationViewportCheck[helper](value),
    [name, argument] as const
  ) as Promise<T>;
}

/**
 * Touch points through CDP, one array of fingers per step. The steps are a frame apart: sent at
 * once, a pan would look like a fast swipe and fling the page on.
 */
async function touchSteps(page: Page, steps: Point[][]) {
  const cdp = await page.context().newCDPSession(page);
  const points = (fingers: Point[]) =>
    fingers.map(({ x, y }, id) => ({ x, y, id, radiusX: 1, radiusY: 1, force: 1 }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(steps[0]) });
  for (const fingers of steps.slice(1)) {
    await page.waitForTimeout(16);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(fingers) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(400);
}

/** A one-finger pan by `by`. The finger rests before it lifts, so the page does not fling on. */
function pan(page: Page, from: Point, by: Point) {
  const steps = 20;
  return touchSteps(
    page,
    Array.from({ length: steps + 6 }, (_, step) => {
      const done = Math.min(step, steps) / steps;
      return [{ x: from.x + by.x * done, y: from.y + by.y * done }];
    })
  );
}

/** A two-finger pinch around `center`, spreading each finger by `spread`. */
function pinch(page: Page, center: Point, spread: number) {
  const steps = 10;
  return touchSteps(
    page,
    Array.from({ length: steps + 1 }, (_, step) => {
      const offset = 30 + (spread * step) / steps;
      return [
        { x: center.x - offset, y: center.y - offset },
        { x: center.x + offset, y: center.y + offset },
      ];
    })
  );
}

/**
 * A point at a fraction of the visual viewport, as touch input takes it. CDP touch points are CSS
 * pixels from the visual viewport's origin, so the screen is the visual viewport's size.
 */
async function screenPoint(page: Page, x: number, y: number): Promise<Point> {
  const { width, height } = await viewportCheck<ViewportState>(page, 'viewport');
  return { x: width * x, y: height * y };
}

/**
 * Pans until the element to mark is near the middle of the screen, in steps that keep the finger
 * on the screen. Pans can overshoot, so it measures again after each one.
 */
async function panToTarget(page: Page) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const middle = await screenPoint(page, 0.5, 0.5);
    const target = await viewportCheck<Point>(page, 'target');
    const step = (distance: number) => Math.max(-middle.x, Math.min(middle.x, distance)) * 0.8;
    const by = { x: step(middle.x - target.x), y: step(middle.y - target.y) };
    if (Math.hypot(by.x, by.y) < 20) return;
    await pan(page, { x: middle.x - by.x / 2, y: middle.y - by.y / 2 }, by);
  }
}

async function zoomToTarget(page: Page) {
  // Spread the fingers in screen pixels. CDP takes visual viewport CSS pixels, so
  // account for the changing scale at each move. At 1.7x the 412px screen leaves
  // about 40px on either side of the centered 160px target for the final pan.
  const startRadius = 50;
  const cdp = await page.context().newCDPSession(page);
  try {
    for (let radius = startRadius; radius <= 150; radius += 4) {
      const { width, height, scale } = await viewportCheck<ViewportState>(page, 'viewport');
      if (scale >= 1.7) break;
      await cdp.send('Input.dispatchTouchEvent', {
        type: radius === startRadius ? 'touchStart' : 'touchMove',
        touchPoints: [-radius, radius].map((distance, id) => ({
          x: width / 2 + distance / scale,
          y: height / 2 + distance / scale,
          id,
        })),
      });
      await page.waitForTimeout(50);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
  await settle(page);
  const { scale } = await viewportCheck<ViewportState>(page, 'viewport');
  if (scale < 1.5) throw new Error(`The pinch zoomed to ${scale} only`);
  await panToTarget(page);
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/** Waits until the visual viewport stops moving, as a pan or pinch may still be settling. */
async function settle(page: Page) {
  let last = '';
  for (let attempt = 0; attempt < 20; attempt++) {
    const now = JSON.stringify(await viewportCheck(page, 'viewport'));
    if (now === last) return;
    last = now;
    await page.waitForTimeout(150);
  }
  throw new Error('The visual viewport did not settle');
}

/** Where a normalized mark lies in viewport CSS pixels, given the captured area. */
function denormalize(
  { x, y, width, height }: CapturedPass['marks'][number]['rect'],
  area: Box
): Box {
  return {
    left: area.left + x * area.width,
    top: area.top + y * area.height,
    width: width * area.width,
    height: height * area.height,
  };
}

function expectBox(actual: Box, expected: Box, step: string) {
  const sides = ['left', 'top', 'width', 'height'] as const;
  if (sides.some((side) => !near(actual[side], expected[side]))) {
    throw new Error(`${step}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  }
}

/**
 * Places an Element mark and a Box mark while the visual viewport is panned or zoomed, presses
 * Done, and checks each mark against the page and the image. `moveViewport` pans or pinches first.
 */
async function markOnMovedViewport(
  page: Page,
  scenario: string,
  wide: boolean,
  moveViewport: (page: Page) => Promise<void>
) {
  const call = <T>(name: string, argument?: unknown) => viewportCheck<T>(page, name, argument);
  const fail = (problem: string) => {
    throw new Error(`${scenario}: ${problem}`);
  };
  const tap = async (point: Point) => {
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForTimeout(150);
  };
  const saveNote = async (step: string) => {
    if (!(await call<boolean>('editing'))) fail(`${step}: no note input opened`);
    if (!(await call<boolean>('noteOnScreen'))) fail(`${step}: the note input is off the screen`);
    await page.keyboard.type(step);
    await tap(await call<Point>('center', 'Save note'));
    if (await call<boolean>('editing')) fail(`${step}: Save note was not reached`);
  };

  await call('setWide', wide);
  await moveViewport(page);
  await settle(page);
  const moved = await call<ViewportState>('viewport');
  console.log(`  ${scenario}: visual viewport ${JSON.stringify(moved)}`);
  if (!moved.offsetLeft && !moved.offsetTop) fail('the visual viewport did not move');
  if (!(await call<boolean>('barOnScreen'))) fail('the bar is off the screen');
  if (!(await call<boolean>('targetOnScreen')))
    fail('the middle of the element to mark is off the screen');
  const target = await call<Box>('targetRect');
  if (
    target.left < moved.offsetLeft ||
    target.top < moved.offsetTop ||
    target.left + target.width > moved.offsetLeft + moved.width ||
    target.top + target.height > moved.offsetTop + moved.height
  ) {
    fail(`the visual viewport clips the element to mark: ${JSON.stringify(target)}`);
  }

  await tap(await call<Point>('center', 'Element'));
  await tap(await call<Point>('target'));
  await saveNote('Element tap');

  await tap(await call<Point>('center', 'Box'));
  const from = await screenPoint(page, 0.1, 0.75);
  const to = await screenPoint(page, 0.4, 0.85);
  const drawn = {
    from: await call<Point>('fromInput', from),
    to: await call<Point>('fromInput', to),
  };
  await touchSteps(
    page,
    Array.from({ length: 9 }, (_, step) => [
      { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 },
    ])
  );
  await saveNote('Box drag');
  const pins = await call<number>('pins');
  if (pins !== 2) fail(`${pins} marks, expected 2`);

  // Once a mark exists the scroll lock cancels touchmove, which also stops pans and pinches of
  // the visual viewport. One that got through must leave the pins on their marks.
  for (const mode of ['Element', 'Interact']) {
    await tap(await call<Point>('center', mode));
    const locked = await call<ViewportState>('viewport');
    await pan(page, await screenPoint(page, 0.8, 0.6), await screenPoint(page, -0.3, -0.2));
    await pinch(page, await screenPoint(page, 0.5, 0.6), 30);
    await settle(page);
    const after = await call<ViewportState>('viewport');
    const keys = ['offsetLeft', 'offsetTop', 'scale', 'scrollX', 'scrollY'] as const;
    const moved = keys.some((key) => !near(after[key], locked[key]));
    console.log(
      `  ${scenario}: a pan and a pinch in ${mode} with marks placed ${moved ? `moved the page to ${JSON.stringify(after)}` : 'did not move the page'}`
    );
    if (!(await call<boolean>('pinOnTarget'))) fail(`the pin left its element in ${mode}`);
    if (!(await call<boolean>('barOnScreen'))) fail(`the bar left the screen in ${mode}`);
  }
  await tap(await call<Point>('center', 'Element'));

  await tap(await call<Point>('center', 'Done'));
  for (let attempt = 0; attempt < 50 && !(await call('captured')); attempt++) {
    const failure = await call<string | null>('failure');
    if (failure) fail(`the capture failed: ${failure}`);
    await page.waitForTimeout(100);
  }
  const captured = await call<CapturedPass | null>('captured');
  if (!captured) return fail('Done did not capture');
  const marks = captured.marks.map((mark) => mark.rect);
  console.log(
    `  ${scenario}: area ${JSON.stringify(captured.area)}, marks ${JSON.stringify(marks)}`
  );
  const { area, viewport } = captured;
  if (
    viewport.offsetLeft < area.left - 1 ||
    viewport.offsetTop < area.top - 1 ||
    viewport.offsetLeft + viewport.width > area.left + area.width + 1 ||
    viewport.offsetTop + viewport.height > area.top + area.height + 1
  ) {
    fail('the image misses part of what the reporter saw');
  }
  expectBox(captured.rects[0], await call<Box>('targetRect'), `${scenario}, Element tap`);
  const [element, box] = captured.marks;
  expectBox(denormalize(element.rect, area), captured.rects[0], `${scenario}, Element mark`);
  expectBox(
    denormalize(box.rect, area),
    {
      left: drawn.from.x,
      top: drawn.from.y,
      width: drawn.to.x - drawn.from.x,
      height: drawn.to.y - drawn.from.y,
    },
    `${scenario}, Box mark`
  );
  const [red, green, blue] = captured.colors[0];
  if (red < 200 || green > 60 || blue > 60) {
    fail(`the image shows rgb(${red}, ${green}, ${blue}) under the Element mark`);
  }
}

/** On a desktop page with root CSS zoom, the bar stays centered on the viewport and on the screen. */
async function barCenteredUnderRootZoom(page: Page) {
  await viewportCheck(page, 'setWide', false);
  await viewportCheck(page, 'setRootZoom', 1.5);
  await page.waitForTimeout(100);
  const { left, right, width } = await viewportCheck<Record<'left' | 'right' | 'width', number>>(
    page,
    'barSpan'
  );
  console.log(`  Root CSS zoom: bar ${left}..${right} of ${width}`);
  if (left < 0 || right > width) throw new Error('Root CSS zoom: the bar leaves the screen');
  if (Math.abs((left + right) / 2 - width / 2) > 2) {
    throw new Error('Root CSS zoom: the bar is not centered');
  }
}

interface MenusCapture {
  clickMenuOpen: boolean;
  hoverMenuOpen: boolean;
  marksOnItems: boolean[];
}

/** Calls a method of `window.liveAnnotationMenusCheck` in the page. */
function menusCheck<T>(page: Page, method: string, arg?: string): Promise<T> {
  return page.evaluate(
    ([name, value]) => {
      const check = (window as unknown as Record<string, Record<string, (arg?: string) => T>>)
        .liveAnnotationMenusCheck;
      return check[name as string](value);
    },
    [method, arg] as const
  );
}

/**
 * A click menu stays open when Done is clicked, and a hover menu stays open when Done runs by
 * Enter with the pointer still on it. Each capture shows its menu with the mark on the item.
 */
async function driveLiveAnnotationMenus(page: Page) {
  const click = async (point: Point) => {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(50);
  };
  const markItem = async (id: string, step: string) => {
    await click(await menusCheck<Point>(page, 'center', id));
    if (!(await menusCheck<boolean>(page, 'editing'))) {
      throw new Error(`${step}: no note input opened for the marked item`);
    }
    await page.keyboard.type(step);
    // Enter saves the note; the pointer stays on the item.
    await page.keyboard.press('Enter');
    await page.waitForTimeout(50);
  };
  const expectCaptured = async (menu: 'clickMenuOpen' | 'hoverMenuOpen', step: string) => {
    const captured = await menusCheck<MenusCapture | null>(page, 'captured');
    if (!captured) throw new Error(`${step}: Done did not capture the pass`);
    if (!captured[menu]) throw new Error(`${step}: the menu was closed at the capture`);
    if (captured.marksOnItems.length !== 1 || !captured.marksOnItems[0]) {
      throw new Error(`${step}: the mark is not on the menu item: ${JSON.stringify(captured)}`);
    }
  };

  // The click menu opens in Interact mode, and its item is marked in Mark mode.
  await page.keyboard.press('i');
  await click(await menusCheck<Point>(page, 'center', 'click-trigger'));
  if (!(await menusCheck<boolean>(page, 'clickMenuOpen'))) {
    throw new Error('Interact: the click menu did not open');
  }
  await page.keyboard.press('i');
  await page.waitForTimeout(50);
  if ((await menusCheck<string>(page, 'mode')) !== 'mark')
    throw new Error('I did not switch to Mark');
  await markItem('click-item', 'Click menu');
  const expectOpen = async (step: string) => {
    if (!(await menusCheck<boolean>(page, 'clickMenuOpen'))) {
      throw new Error(`${step}: the click menu closed`);
    }
  };
  for (const label of ['Interact', 'Mark', 'Undo']) {
    await click(await menusCheck<Point>(page, 'control', label));
    await expectOpen(label);
  }
  await markItem('click-item', 'Click menu after Undo');
  for (const label of ['Clear all marks', 'Keep marks']) {
    await click(await menusCheck<Point>(page, 'control', label));
    await expectOpen(label);
  }
  // In Interact mode nothing else keeps presses from the page, so a press that starts on the
  // bar and is released over the page shows that its mouseup and click stay from the host too.
  await click(await menusCheck<Point>(page, 'control', 'Interact'));
  await expectOpen('Interact before releases on the page');
  const onPage = { x: 20, y: 500 };
  const pressAndRelease = async (start: Point, end: Point) => {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(50);
  };
  // Released off Undo, the press does nothing, so the capture below still has its mark.
  await pressAndRelease(await menusCheck<Point>(page, 'control', 'Undo'), onPage);
  await expectOpen('Undo released on the page');
  // The bar follows the pointer by pointer capture, even where the pointer leaves the bar.
  await pressAndRelease(await menusCheck<Point>(page, 'dragHandle'), onPage);
  const left = await menusCheck<string>(page, 'barLeft');
  await page.mouse.move(onPage.x + 100, onPage.y + 50, { steps: 4 });
  if (!left || left !== (await menusCheck<string>(page, 'barLeft'))) {
    throw new Error(`Drag: the bar did not follow the drag and stop at release (${left})`);
  }
  await expectOpen('Drag released on the page');
  await click(await menusCheck<Point>(page, 'control', 'Done'));
  await expectCaptured('clickMenuOpen', 'Done by click on the click menu');

  await menusCheck<void>(page, 'restart');
  await page.mouse.move(0, 0);
  if (await menusCheck<boolean>(page, 'hoverMenuOpen')) {
    throw new Error('The hover menu was open without the pointer, so the check proves nothing');
  }
  for (const id of ['hover-trigger', 'hover-item']) {
    const point = await menusCheck<Point>(page, 'center', id);
    await page.mouse.move(point.x, point.y, { steps: 4 });
  }
  if (!(await menusCheck<boolean>(page, 'hoverMenuOpen'))) {
    throw new Error('Mark: the hover menu did not open under the pointer');
  }
  await markItem('hover-item', 'Hover menu');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(50);
  await expectCaptured('hoverMenuOpen', 'Done by Enter on the hover menu');
}

async function driveLauncher(page: Page) {
  const trigger = page.locator('[aria-haspopup="menu"]');
  const menu = page.getByRole('menu');
  const items = page.getByRole('menuitem');
  const selected = () => page.locator('html').getAttribute('data-selected');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 180, height: 190 });
  for (const corner of ['bottom-right', 'top-left', 'top-right', 'bottom-left']) {
    await page.evaluate((position) => {
      (window as unknown as { mountLauncher: (corner: string) => void }).mountLauncher(position);
    }, corner);
    await trigger.tap();
    const buttonBox = await trigger.boundingBox();
    const panel = await menu.boundingBox();
    if (!buttonBox || !panel) throw new Error(`Missing launcher or panel at ${corner}`);
    const gap = corner.startsWith('top')
      ? panel.y - buttonBox.y - buttonBox.height
      : buttonBox.y - panel.y - panel.height;
    const edge = corner.endsWith('left')
      ? panel.x - buttonBox.x
      : panel.x + panel.width - buttonBox.x - buttonBox.width;
    if (
      gap !== 12 ||
      edge !== 0 ||
      panel.y < 0 ||
      panel.x < 0 ||
      panel.y + panel.height > 190 ||
      panel.x + panel.width > 180
    ) {
      throw new Error(`Incorrect ${corner} panel geometry ${JSON.stringify({ buttonBox, panel })}`);
    }
    const fits = await menu.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        el.scrollHeight > el.clientHeight &&
        Array.from(el.children).every((item) => item.clientHeight >= 44)
    );
    if (!fits) throw new Error(`Clipped labels or small touch targets at ${corner}`);
    await trigger.tap();
    if (await menu.count()) throw new Error('Second tap did not dismiss the panel');
  }
  await page.setViewportSize({ width: 400, height: 500 });
  await trigger.tap();
  await items.nth(1).tap();
  if ((await selected()) !== 'screenshot' || (await menu.count()))
    throw new Error('Tap did not select Screenshot');
  await trigger.press('Enter');
  await page.keyboard.press('Space');
  if ((await selected()) !== 'report') throw new Error('Space did not select Report');
  await trigger.press('Space');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  if ((await selected()) !== 'recording') throw new Error('Enter did not select Recording');
  await trigger.press('ArrowDown');
  if (!(await items.first().evaluate((el) => el.matches(':focus'))))
    throw new Error('ArrowDown did not focus Report');
  await page.keyboard.press('Tab');
  await menu.waitFor({ state: 'detached' });
  if (!(await page.getByText('Next').evaluate((el) => el.matches(':focus')))) {
    throw new Error('Tab did not exit the launcher');
  }

  await page.evaluate(() => (window as unknown as { mountCapture: () => void }).mountCapture());
  const consent = page.getByRole('dialog', { name: 'Browser permission required' });
  const startScreenshot = async () => {
    await trigger.tap();
    await page.getByRole('menuitem', { name: 'Screenshot' }).tap();
    await consent.waitFor();
    if (await page.getByRole('tablist').count()) throw new Error('Consent mounted the report');
  };
  const expectLauncher = async () => {
    await trigger.waitFor();
    if (!(await trigger.evaluate((el) => el.matches(':focus'))) || (await menu.count())) {
      throw new Error('Cancellation did not return focus to the closed launcher');
    }
  };
  await startScreenshot();
  await consent.getByRole('button', { name: 'Back' }).tap();
  await expectLauncher();
  await startScreenshot();
  await consent.getByRole('button', { name: 'Take Screenshot' }).tap();
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expectLauncher();
  await startScreenshot();
  await consent.getByRole('button', { name: 'Take Screenshot' }).tap();
  await page.getByRole('button', { name: 'Capture', exact: true }).tap();
  const chooser = page.getByRole('dialog', { name: 'Choose a category' });
  await chooser.waitFor();
  if (await chooser.getByText('Product Rating').count())
    throw new Error('Hidden media offered after capture');
  const first = chooser.getByRole('button').first();
  if (!(await first.evaluate((el) => el.matches(':focus'))))
    throw new Error('First category did not receive focus');
  await chooser.getByText('Feature Request').tap();
  await page.getByRole('tab', { name: /Screenshots.*1/, selected: true }).waitFor();
}

const checks: Check[] = [
  {
    entry: 'launcher-menu.tsx',
    passed:
      'Launcher actions fit every corner, support keyboard and touch, and open Screenshots after capture.',
    drive: driveLauncher,
    hasTouch: true,
    styled: true,
  },
  { entry: 'annotation-touch.tsx', passed: 'Mouse drag passed after touchend and touchcancel.' },
  {
    entry: 'annotation-shapes.tsx',
    passed: 'Arrow endpoints stayed editable through export, undo and redo.',
  },
  {
    entry: 'annotation-reedit.tsx',
    passed: 'Step markers, undo and a reopened edit kept the screenshot and the drawings editable.',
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
    entry: 'inert-bar-presses.tsx',
    passed:
      'A host press skipped bar geometry and a nested shadow modal kept the overflow control usable.',
    hasTouch: true,
    drive: async (page) => {
      await page.mouse.click(30, 30);
      if (await page.locator('html').getAttribute('data-measured')) {
        throw new Error('A host press read the bar button rectangle');
      }
      if (!(await page.locator('dialog:modal').count())) throw new Error('Host modal did not open');
      await page.touchscreen.tap(240, 170);
      if (!(await page.locator('html[data-measured][data-activated]').count())) {
        throw new Error('The inert overflow button missed a tap under the shadow modal');
      }
    },
  },
  {
    entry: 'live-annotation-host-modal.tsx',
    passed:
      'The inert marking bar took mouse and touch presses under a host modal in Interact mode.',
    drive: driveLiveAnnotationHostModal,
    hasTouch: true,
  },
  {
    entry: 'live-annotation-host-modal.tsx',
    passed: 'A mouse hover and click in Mark mode marked an element inside a host modal.',
    drive: (page) => driveLiveAnnotationMarkUnderHostModal(page, false),
  },
  {
    entry: 'live-annotation-host-modal.tsx',
    passed: 'A touch tap in Element mode marked an element inside a host modal.',
    drive: (page) => driveLiveAnnotationMarkUnderHostModal(page, true),
    hasTouch: true,
  },
  {
    entry: 'live-annotation-touch.tsx',
    passed: 'A touch tap in Element mode marked the element and a drag in Box mode drew a box.',
    drive: driveLiveAnnotationTouch,
    hasTouch: true,
    styled: true,
  },
  {
    entry: 'live-annotation-visual-viewport.tsx',
    passed: 'The marking bar stayed centered on a desktop page with root CSS zoom.',
    drive: barCenteredUnderRootZoom,
    styled: true,
  },
  {
    entry: 'live-annotation-visual-viewport.tsx',
    passed: 'Marks on a panned page wider than the screen landed on their elements in the image.',
    drive: (page) => markOnMovedViewport(page, 'Panned wide page', true, panToTarget),
    isMobile: true,
    styled: true,
  },
  {
    entry: 'live-annotation-visual-viewport.tsx',
    passed: 'Marks on a pinch-zoomed page landed on their elements in the image.',
    drive: (page) => markOnMovedViewport(page, 'Pinch-zoomed page', false, zoomToTarget),
    isMobile: true,
    styled: true,
  },
  {
    entry: 'live-annotation-visual-viewport.tsx',
    passed: 'Marks on a panned and pinch-zoomed wide page landed on their elements in the image.',
    drive: (page) =>
      markOnMovedViewport(page, 'Panned and pinch-zoomed wide page', true, async (moved) => {
        await panToTarget(moved);
        await zoomToTarget(moved);
      }),
    isMobile: true,
    styled: true,
  },
  {
    entry: 'live-annotation-menus.tsx',
    passed:
      'A click menu stayed open through bar presses and Done, and a hover menu at Done by Enter.',
    drive: driveLiveAnnotationMenus,
  },
];

/** Bundles an entry with the widget's Vite config, which compiles its Tailwind styles. */
async function bundleWithStyles(entry: string): Promise<string> {
  const output = await build({
    configFile: `${import.meta.dir}/../../vite.config.ts`,
    logLevel: 'warn',
    build: {
      lib: { entry, name: 'Check', formats: ['iife'], fileName: () => 'check.js' },
      write: false,
      emptyOutDir: false,
      minify: false,
    },
  });
  const [result] = Array.isArray(output) ? output : [output];
  if (!('output' in result)) throw new Error(`Vite did not bundle ${entry}`);
  return result.output[0].code;
}

async function bundle(entry: string, styled: boolean): Promise<string> {
  if (styled) return bundleWithStyles(entry);
  const result = await Bun.build({ entrypoints: [entry], target: 'browser' });
  if (!result.success) throw new Error(result.logs.map((log) => log.message).join('\n'));
  return result.outputs[0].text();
}

const browser = await chromium.launch();
try {
  for (const { entry, passed, drive, hasTouch, isMobile, styled = false } of checks) {
    const script = await bundle(`${import.meta.dir}/${entry}`, styled);

    const page = await browser.newPage(
      isMobile
        ? {
            hasTouch: true,
            isMobile,
            viewport: { width: 412, height: 915 },
            deviceScaleFactor: 2.625,
          }
        : { hasTouch }
    );
    // A phone page declares its viewport, which only applies in standards mode.
    if (isMobile) await page.setContent('<!doctype html><html><head></head><body></body></html>');
    await page.addScriptTag({ content: script });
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
  await checkRecordingExpiry(
    browser,
    await bundle(`${import.meta.dir}/../../src/storage/recording-store.ts`, false)
  );
} finally {
  await browser.close();
}
