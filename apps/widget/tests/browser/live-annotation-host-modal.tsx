import { render } from 'preact';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';
import type { LiveMark } from '../../src/capture/live-annotation';
import { hostModalElementAtPoint } from '../../src/lib/live-annotation-dom';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

interface CapturedMark {
  testAttribute?: string;
  note?: string;
}

/**
 * A Live annotation pass in Interact mode, with a host modal dialog opened after the switch to
 * Interact. The runner presses with real mouse and touch input, which the browser hit-tests, so
 * the inert pass bar is only reached by its position (check-touch.ts drives the steps). Back in
 * Mark mode the layer is a modal dialog of its own, and marks go to the host dialog's elements.
 */
async function setUp() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  let canceled = 0;
  let captured: CapturedMark[] | null = null;

  // Cancel unmounts the pass, as App.tsx does, so nothing of it is left to catch late events.
  const mountPass = () =>
    render(
      <LiveAnnotationPass
        apiKey="check"
        preferredAttributes={['data-testid']}
        initial={null}
        oversizedCapture={null}
        onCapture={async (marks: LiveMark[]) => {
          captured = marks.map(({ element, note }) => ({
            testAttribute: element?.testAttribute
              ? `${element.testAttribute.name}=${element.testAttribute.value}`
              : undefined,
            note,
          }));
          render(null, mount);
          return true;
        }}
        onCancel={() => {
          canceled++;
          render(null, mount);
        }}
        onDismissOversizedCapture={() => {}}
      />,
      mount
    );
  mountPass();
  await wait(100);

  /** A bar control by label. `a|b` takes either, as touch screens show Element for Mark. */
  const control = (label: string) => {
    const labels = label.split('|');
    const found = Array.from(root.querySelectorAll('button')).find((button) =>
      labels.some(
        (name) => button.textContent?.trim() === name || button.getAttribute('aria-label') === name
      )
    );
    if (!found) throw new Error(`Missing bar control "${label}"`);
    return found;
  };
  control('Interact').click();
  await wait(50);

  const dialog = document.createElement('dialog');
  dialog.style.cssText = 'margin:0;inset:0 auto auto 0;width:240px;height:400px;padding:0';
  const hostButton = document.createElement('button');
  hostButton.style.cssText = 'display:block;width:100%;height:120px';
  // A label inside the button, so a mark must go deeper than the dialog's own children.
  const hostLabel = document.createElement('span');
  hostLabel.setAttribute('data-testid', 'host-label');
  hostLabel.textContent = 'Host';
  hostLabel.style.cssText = 'display:inline-block;width:80px;height:40px';
  hostButton.append(hostLabel);
  let hostClicks = 0;
  let backdropClicks = 0;
  hostButton.addEventListener('click', () => hostClicks++);
  let hostTouchEnds = 0;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) backdropClicks++;
  });
  dialog.addEventListener('touchend', () => hostTouchEnds++);
  // A form under the button: field A's open dropdown hangs over field B, which comes later in
  // the document, and field B holds a box with a negative z-index behind its flow content. In a
  // relative wrapper, earlier positioned and stacking boxes sit over a later static input.
  const form = document.createElement('div');
  form.innerHTML = `
    <div data-testid="field-a" style="height:40px">
      <button data-testid="combo" style="display:block;width:100%;height:40px">Choose</button>
      <ul data-testid="dropdown" style="position:absolute;z-index:50;margin:0;padding:0;list-style:none;width:160px;background:#fff">
        <li data-testid="option-1" style="height:30px">One</li>
        <li data-testid="option-2" style="height:30px">Two</li>
        <li data-testid="option-3" style="height:30px">Three <span data-testid="option-badge" style="position:relative">new</span></li>
      </ul>
    </div>
    <div data-testid="field-b" style="height:120px">
      <input data-testid="field-b-input" style="display:block;box-sizing:border-box;width:100%;height:60px">
      <span data-testid="behind" style="display:block;position:relative;z-index:-1;height:40px">Behind</span>
    </div>
    <div data-testid="wrapper" style="position:relative;height:80px">
      <span data-testid="icon" style="position:absolute;left:0;top:0;width:40px;height:40px">i</span>
      <span data-testid="zero" style="position:absolute;z-index:0;left:40px;top:0;width:40px;height:40px">0</span>
      <div data-testid="sticky" style="position:sticky;top:0;width:40px;height:40px;margin:0 0 -40px 80px">S</div>
      <div data-testid="faded" style="opacity:0.9;width:40px;height:40px;margin:0 0 -40px 120px">F</div>
      <input data-testid="wrapper-input" style="display:block;box-sizing:border-box;width:100%;height:40px">
    </div>`;
  dialog.append(hostButton, form);
  document.body.append(dialog);
  dialog.showModal();
  await wait(50);

  const center = (element: Element): Point => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const layer = () =>
    root.querySelector('[data-live-annotation-layer]')?.getAttribute('data-live-annotation-layer');
  const box = (element: Element | null) => {
    if (!element) return null;
    const { left, top, width, height } = element.getBoundingClientRect();
    return { left, top, width, height };
  };
  const noteInput = () =>
    root.querySelector<HTMLTextAreaElement>('[data-live-annotation-note] textarea');

  Object.assign(window, {
    liveAnnotationCheck: {
      center: (label: string) => center(control(label)),
      hostButton: () => center(hostButton),
      /** Whether the browser's own hit-testing would reach the bar control (it must not) */
      barIsHitTested: (label: string) => {
        const { x, y } = center(control(label));
        return document.elementFromPoint(x, y) === host;
      },
      hostLabel: () => center(hostLabel),
      testElement: (testId: string) => {
        const element = dialog.querySelector(`[data-testid="${testId}"]`);
        if (!element) throw new Error(`Missing host element "${testId}"`);
        return center(element);
      },
      /**
       * The lookup by position against the browser's own hit testing, on a grid over the host
       * dialog. Only valid while the pass layer is not modal, so the browser still hit-tests the
       * host dialog and gives the ground truth.
       */
      compareWithBrowser: () => {
        const name = (element: Element | null | undefined) =>
          element?.getAttribute('data-testid') ?? element?.localName ?? 'none';
        const mismatches: string[] = [];
        const seen = new Set<string>();
        const { width, height } = dialog.getBoundingClientRect();
        for (let y = 5; y < height; y += 10) {
          for (let x = 5; x < width; x += 10) {
            const expected = name(document.elementFromPoint(x, y));
            const actual = name(hostModalElementAtPoint(x, y));
            seen.add(expected);
            if (actual !== expected) mismatches.push(`(${x},${y}) ${actual}, browser ${expected}`);
          }
        }
        return { mismatches, seen: Array.from(seen) };
      },
      hostLabelBox: () => box(hostLabel),
      /** The box the layer gave its hover highlight; the page has no widget styles to place it. */
      highlight: () => {
        const style = root.querySelector<HTMLElement>('[data-live-annotation-highlight]')?.style;
        if (!style) return null;
        const [left, top, width, height] = [style.left, style.top, style.width, style.height].map(
          (value) => parseFloat(value)
        );
        return { left, top, width, height };
      },
      state: () => ({
        hostClicks,
        backdropClicks,
        hostTouchEnds,
        canceled,
        layer: layer(),
        pins: root.querySelectorAll('[data-live-annotation-pin]').length,
        note: noteInput()?.value ?? null,
        noteHeight: noteInput()?.offsetHeight ?? 0,
        noteFocused: !!noteInput() && root.activeElement === noteInput(),
        hostModal: dialog.open && dialog.matches(':modal'),
        hostFocused: document.activeElement === hostButton,
      }),
      captured: () => captured,
      /** Starts a new pass under the open host modal and switches it to Interact */
      restart: async () => {
        mountPass();
        await wait(100);
        control('Interact').click();
        await wait(50);
      },
    },
  });
}

setUp().then(
  () => document.documentElement.setAttribute('data-ready', ''),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
