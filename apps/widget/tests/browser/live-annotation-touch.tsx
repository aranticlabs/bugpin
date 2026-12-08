import { render } from 'preact';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';
import type { LiveMark } from '../../src/capture/live-annotation';
import { adoptStylesheet } from '../../src/lib/adopt-stylesheet';
import styles from '../../src/styles/main.css?inline';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

interface CapturedMark {
  selector?: string;
  testAttribute?: string;
  rect: { left: number; top: number; width: number; height: number };
}

/**
 * A Live annotation pass on a touch screen: `(pointer: coarse)` shows the Element and Box tools
 * instead of Mark. The runner taps a page element in Element mode and drags a rectangle in Box
 * mode with real touch input (check-touch.ts drives the steps).
 */
async function setUp() {
  if (!window.matchMedia('(pointer: coarse)').matches) {
    throw new Error('The page does not report a coarse pointer, so the check proves nothing');
  }
  const target = document.createElement('button');
  target.setAttribute('data-testid', 'buy');
  target.textContent = 'Buy now';
  target.style.cssText = 'position:fixed;left:40px;top:40px;width:160px;height:60px';
  document.body.append(target);

  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  adoptStylesheet(root, styles);
  const mount = document.createElement('div');
  root.append(mount);
  let captured: CapturedMark[] | null = null;

  render(
    <LiveAnnotationPass
      apiKey="touch-check"
      preferredAttributes={['data-testid']}
      initial={null}
      oversizedCapture={null}
      onCapture={async (marks: LiveMark[]) => {
        captured = marks.map(({ rect, element }) => ({
          selector: element?.selector,
          testAttribute: element?.testAttribute
            ? `${element.testAttribute.name}=${element.testAttribute.value}`
            : undefined,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        }));
        render(null, mount);
        return true;
      }}
      onCancel={() => render(null, mount)}
      onDismissOversizedCapture={() => {}}
    />,
    mount
  );
  await wait(100);

  const control = (label: string) => {
    const found = Array.from(root.querySelectorAll('button')).find(
      (button) =>
        button.textContent?.trim() === label || button.getAttribute('aria-label') === label
    );
    if (!found) throw new Error(`Missing pass control "${label}"`);
    return found;
  };
  const center = (element: Element): Point => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  Object.assign(window, {
    liveAnnotationTouchCheck: {
      center: (label: string) => center(control(label)),
      target: () => center(target),
      /** Whether the pass shows the touch tools, which it does only for a coarse pointer */
      hasTouchTools: () => {
        const labels = Array.from(root.querySelectorAll('button')).map((button) =>
          button.textContent?.trim()
        );
        return labels.includes('Element') && labels.includes('Box') && !labels.includes('Mark');
      },
      pins: () => root.querySelectorAll('[data-live-annotation-pin]').length,
      editing: () => root.querySelector('[data-live-annotation-note]') !== null,
      captured: () => captured,
    },
  });
}

setUp().then(
  () => document.documentElement.setAttribute('data-ready', ''),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
