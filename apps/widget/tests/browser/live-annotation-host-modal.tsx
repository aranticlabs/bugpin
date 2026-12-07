import { render } from 'preact';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

/**
 * A Live annotation pass in Interact mode, with a host modal dialog opened after the switch to
 * Interact. The runner presses with real mouse and touch input, which the browser hit-tests, so
 * the inert pass bar is only reached by its position (check-touch.ts drives the steps).
 */
async function setUp() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  let canceled = 0;

  // Cancel unmounts the pass, as App.tsx does, so nothing of it is left to catch late events.
  const mountPass = () =>
    render(
      <LiveAnnotationPass
        apiKey="check"
        preferredAttributes={[]}
        initial={null}
        oversizedCapture={null}
        onCapture={async () => false}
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
  dialog.style.cssText = 'margin:0;inset:0 auto auto 0;width:200px;height:120px;padding:0';
  const hostButton = document.createElement('button');
  hostButton.textContent = 'Host';
  hostButton.style.cssText = 'width:100%;height:100%';
  let hostClicks = 0;
  let backdropClicks = 0;
  hostButton.addEventListener('click', () => hostClicks++);
  let hostTouchEnds = 0;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) backdropClicks++;
  });
  dialog.addEventListener('touchend', () => hostTouchEnds++);
  dialog.append(hostButton);
  document.body.append(dialog);
  dialog.showModal();
  await wait(50);

  const center = (element: Element): Point => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const layer = () =>
    root.querySelector('[data-live-annotation-layer]')?.getAttribute('data-live-annotation-layer');

  Object.assign(window, {
    liveAnnotationCheck: {
      center: (label: string) => center(control(label)),
      hostButton: () => center(hostButton),
      /** Whether the browser's own hit-testing would reach the bar control (it must not) */
      barIsHitTested: (label: string) => {
        const { x, y } = center(control(label));
        return document.elementFromPoint(x, y) === host;
      },
      state: () => ({ hostClicks, backdropClicks, hostTouchEnds, canceled, layer: layer() }),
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
