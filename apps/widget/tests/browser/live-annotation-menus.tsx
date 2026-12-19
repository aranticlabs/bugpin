import { render } from 'preact';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';
import type { LiveMark } from '../../src/capture/live-annotation';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

interface Capture {
  clickMenuOpen: boolean;
  hoverMenuOpen: boolean;
  /** Whether each mark lies on the menu item it marked */
  marksOnItems: boolean[];
}

const STYLE = `
  .menu { position: fixed; left: 20px; top: 20px; width: 160px; }
  .menu > button { display: block; width: 160px; height: 32px; }
  .items { display: none; }
  .items > button { display: block; width: 160px; height: 32px; }
  #click-menu.open .items { display: block; }
  #hover-menu { left: 220px; }
  #hover-menu:hover .items { display: block; }
`;

/**
 * Two host menus during a Live annotation pass: one that closes on an outside `pointerdown`,
 * `mousedown`, `mouseup` or `click`, and one that is open only through CSS `:hover`. The
 * runner opens each one, marks an item and runs Done, by a click for the click menu and by Enter
 * for the hover menu, so the pointer never leaves it (check-touch.ts drives the steps).
 */
async function setUp() {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="menu" id="click-menu"><button id="click-trigger">Click menu</button>
       <div class="items"><button id="click-item">Click item</button></div></div>
     <div class="menu" id="hover-menu"><button id="hover-trigger">Hover menu</button>
       <div class="items"><button id="hover-item">Hover item</button></div></div>`
  );
  const element = (id: string) => document.getElementById(id) as HTMLElement;
  const clickMenu = element('click-menu');
  element('click-trigger').addEventListener('click', () => clickMenu.classList.toggle('open'));
  const closeOnOutsidePress = (event: Event) => {
    if (!clickMenu.contains(event.target as Node)) clickMenu.classList.remove('open');
  };
  // Host libraries listen in either phase, so the menu closes on any of them.
  document.addEventListener('pointerdown', closeOnOutsidePress, true);
  document.addEventListener('mousedown', closeOnOutsidePress);
  window.addEventListener('mouseup', closeOnOutsidePress);
  document.addEventListener('click', closeOnOutsidePress);

  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  let captured: Capture | null = null;

  // The hidden container, not the item, has display: none, so the item's boxes tell.
  const hoverMenuOpen = () => element('hover-item').getClientRects().length > 0;
  const isOn = (mark: LiveMark, id: string) => {
    const rect = element(id).getBoundingClientRect();
    return (
      mark.rect.left === rect.left &&
      mark.rect.top === rect.top &&
      mark.rect.width === rect.width &&
      mark.rect.height === rect.height
    );
  };
  const mountPass = () =>
    render(
      <LiveAnnotationPass
        apiKey="menus-check"
        preferredAttributes={[]}
        initial={null}
        oversizedCapture={null}
        onCapture={async (marks: LiveMark[]) => {
          // The pass UI is gone here, as for the real screenshot.
          captured = {
            clickMenuOpen: clickMenu.classList.contains('open'),
            hoverMenuOpen: hoverMenuOpen(),
            marksOnItems: marks.map((mark) => isOn(mark, 'click-item') || isOn(mark, 'hover-item')),
          };
          render(null, mount);
          return true;
        }}
        onCancel={() => render(null, mount)}
        onDismissOversizedCapture={() => {}}
      />,
      mount
    );
  mountPass();
  await wait(100);

  const center = (target: Element): Point => {
    const rect = target.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const control = (label: string) => {
    const found = Array.from(root.querySelectorAll('button')).find(
      (button) =>
        button.textContent?.trim() === label || button.getAttribute('aria-label') === label
    );
    if (!found) throw new Error(`Missing pass control "${label}"`);
    return found;
  };

  Object.assign(window, {
    liveAnnotationMenusCheck: {
      center: (id: string) => center(element(id)),
      control: (label: string) => center(control(label)),
      dragHandle: () =>
        center(root.querySelector('[data-live-annotation-bar-drag-handle]') as Element),
      barLeft: () => (root.querySelector('[data-live-annotation-bar]') as HTMLElement).style.left,
      mode: () => (control('Mark').getAttribute('aria-pressed') === 'true' ? 'mark' : 'interact'),
      editing: () => root.querySelector('[data-live-annotation-note]') !== null,
      clickMenuOpen: () => clickMenu.classList.contains('open'),
      hoverMenuOpen,
      captured: () => captured,
      restart: async () => {
        captured = null;
        mountPass();
        await wait(100);
      },
    },
  });
}

setUp().then(
  () => document.documentElement.setAttribute('data-ready', ''),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
