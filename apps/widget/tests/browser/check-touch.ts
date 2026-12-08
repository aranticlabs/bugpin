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
  hostTouchEnds: number;
  canceled: number;
  layer: string | undefined;
}

interface LiveAnnotationCheck {
  center: (label: string) => Point;
  hostButton: () => Point;
  barIsHitTested: (label: string) => boolean;
  state: () => LiveAnnotationState;
  restart: () => Promise<void>;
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
  restart: () =>
    page.evaluate(() =>
      (
        window as unknown as { liveAnnotationCheck: LiveAnnotationCheck }
      ).liveAnnotationCheck.restart()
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
  {
    entry: 'live-annotation-touch.tsx',
    passed: 'A touch tap in Element mode marked the element and a drag in Box mode drew a box.',
    drive: driveLiveAnnotationTouch,
    hasTouch: true,
  },
  {
    entry: 'live-annotation-menus.tsx',
    passed:
      'A click menu stayed open through bar presses and Done, and a hover menu at Done by Enter.',
    drive: driveLiveAnnotationMenus,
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
