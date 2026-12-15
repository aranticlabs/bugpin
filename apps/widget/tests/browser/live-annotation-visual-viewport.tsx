import { render } from 'preact';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';
import { captureLiveAnnotation, type LiveMark } from '../../src/capture/live-annotation';
import { captureScreenshotWithArea } from '../../src/capture/screenshot';
import { adoptStylesheet } from '../../src/lib/adopt-stylesheet';
import type { Box } from '../../src/lib/page-geometry';
import type { PageMark } from '@shared/page-marks';
import styles from '../../src/styles/main.css?inline';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

interface ViewportState {
  clientWidth: number;
  clientHeight: number;
  innerWidth: number;
  innerHeight: number;
  scrollX: number;
  scrollY: number;
  offsetLeft: number;
  offsetTop: number;
  pageLeft: number;
  pageTop: number;
  scale: number;
  width: number;
  height: number;
}

interface CapturedPass {
  viewport: ViewportState;
  area: Box;
  /** Each mark's rect in viewport CSS pixels when the pass captured it */
  rects: Box[];
  marks: PageMark[];
  /** The image color under the middle of each mark */
  colors: [number, number, number][];
}

function viewportState(): ViewportState {
  const root = document.documentElement;
  const visual = window.visualViewport;
  return {
    clientWidth: root.clientWidth,
    clientHeight: root.clientHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    offsetLeft: visual?.offsetLeft ?? 0,
    offsetTop: visual?.offsetTop ?? 0,
    pageLeft: visual?.pageLeft ?? 0,
    pageTop: visual?.pageTop ?? 0,
    scale: visual?.scale ?? 1,
    width: visual?.width ?? 0,
    height: visual?.height ?? 0,
  };
}

async function colorsUnder(
  dataUrl: string,
  marks: PageMark[]
): Promise<[number, number, number][]> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D context');
  context.drawImage(image, 0, 0);
  return marks.map(({ rect }) => {
    const x = Math.floor((rect.x + rect.width / 2) * canvas.width);
    const y = Math.floor((rect.y + rect.height / 2) * canvas.height);
    const [r, g, b] = context.getImageData(x, y, 1, 1).data;
    return [r, g, b];
  });
}

/**
 * A Live annotation pass on a phone, where the visual viewport is panned or pinch-zoomed inside the
 * layout viewport. Pointer events and element boxes use the layout viewport, while the reporter
 * sees the visual viewport. The pass captures with the real DOM capture, and the runner checks
 * that each mark lands on its element in the image (check-touch.ts drives the steps).
 */
async function setUp() {
  const meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1';
  document.head.append(meta);
  document.body.style.margin = '0';

  const page = document.createElement('div');
  page.style.cssText = 'position:relative;width:1200px;height:3000px;background:#fff';
  const target = document.createElement('button');
  target.setAttribute('data-testid', 'buy');
  target.textContent = 'Buy now';
  target.style.cssText =
    // The text has the background's color, so the color check cannot land on a glyph.
    'position:absolute;left:600px;top:900px;width:160px;height:60px;border:0;background:#f00;color:#f00';
  page.append(target);
  document.body.append(page);

  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  adoptStylesheet(root, styles);
  const mount = document.createElement('div');
  root.append(mount);
  let captured: CapturedPass | null = null;
  let failure: string | null = null;

  const capture = async (marks: LiveMark[], passUrl: string) => {
    let area: Box | null = null;
    try {
      const { dataUrl, pageMarks } = await captureLiveAnnotation(marks, passUrl, {
        capture: async (options) => {
          const result = await captureScreenshotWithArea(options);
          area = result.area;
          return result;
        },
      });
      if (!area) throw new Error('The capture reported no area');
      captured = {
        viewport: viewportState(),
        area,
        rects: marks.map((mark) => mark.rect),
        marks: pageMarks.marks,
        colors: await colorsUnder(dataUrl, pageMarks.marks),
      };
    } catch (error) {
      failure = String(error);
    }
    render(null, mount);
    return true;
  };

  render(
    <LiveAnnotationPass
      apiKey="visual-viewport-check"
      preferredAttributes={['data-testid']}
      initial={null}
      oversizedCapture={null}
      onCapture={capture}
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
  const bar = () => {
    const found = root.querySelector<HTMLElement>('[data-live-annotation-bar]');
    if (!found) throw new Error('Missing pass bar');
    return found;
  };
  /**
   * A viewport point as CDP touch input takes it: in CSS pixels from the visual viewport's origin.
   * A real screen reports device-independent pixels, which the browser divides by the zoom.
   */
  const toInput = ({ x, y }: Point): Point => {
    const { offsetLeft, offsetTop } = viewportState();
    return { x: x - offsetLeft, y: y - offsetTop };
  };
  const centerOf = (element: Element): Point => {
    const rect = element.getBoundingClientRect();
    return toInput({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };
  /** Whether an element lies entirely inside the visual viewport, so the reporter sees all of it */
  const onScreen = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const { offsetLeft, offsetTop, width, height } = viewportState();
    return (
      rect.left >= offsetLeft - 1 &&
      rect.top >= offsetTop - 1 &&
      rect.right <= offsetLeft + width + 1 &&
      rect.bottom <= offsetTop + height + 1
    );
  };
  /** Whether the pass UI is drawn at its own size on the screen, whatever the zoom */
  const keepsScreenSize = (element: HTMLElement) =>
    Math.abs(element.getBoundingClientRect().width * viewportState().scale - element.offsetWidth) <
    1;

  Object.assign(window, {
    liveAnnotationViewportCheck: {
      viewport: viewportState,
      /** Makes the page fit the screen's width, or wider than it */
      setWide: (wide: boolean) => {
        page.style.width = wide ? '1200px' : '100%';
        target.style.left = wide ? '600px' : '180px';
        target.style.top = wide ? '900px' : '300px';
      },
      /** Zooms the page with CSS `zoom` on its root, which the widget's host inherits */
      setRootZoom: (zoom: number) => {
        document.documentElement.style.zoom = String(zoom);
      },
      /** The bar's left and right edges and the visual viewport's width, in viewport pixels */
      barSpan: () => {
        const { left, right } = bar().getBoundingClientRect();
        return { left, right, width: viewportState().width };
      },
      center: (label: string) => centerOf(control(label)),
      target: () => centerOf(target),
      /** Whether the middle of the element to mark is on the screen, where a finger can tap it */
      targetOnScreen: () => {
        const { x, y } = centerOf(target);
        const { width, height } = viewportState();
        return x >= 0 && y >= 0 && x <= width && y <= height;
      },
      targetRect: () => {
        const { left, top, width, height } = target.getBoundingClientRect();
        return { left, top, width, height };
      },
      /** A touch input point as a viewport point */
      fromInput: ({ x, y }: Point): Point => {
        const { offsetLeft, offsetTop } = viewportState();
        return { x: x + offsetLeft, y: y + offsetTop };
      },
      barOnScreen: () => onScreen(bar()) && keepsScreenSize(bar()),
      noteOnScreen: () => {
        const note = root.querySelector<HTMLElement>('[data-live-annotation-note]');
        if (!note) return null;
        const field = note.querySelector('textarea')?.getBoundingClientRect();
        const actions = Array.from(note.querySelectorAll('button'));
        return (
          onScreen(note) &&
          keepsScreenSize(note) &&
          !!field &&
          actions.length === 2 &&
          actions.every(
            (button) => onScreen(button) && button.getBoundingClientRect().top >= field.bottom
          )
        );
      },
      pins: () => root.querySelectorAll('[data-live-annotation-pin]').length,
      /** Whether the first pin sits on the corner of the element to mark, as the layer puts it */
      pinOnTarget: () => {
        const pin = root.querySelector('[data-live-annotation-pin]')?.getBoundingClientRect();
        const box = target.getBoundingClientRect();
        return (
          !!pin &&
          Math.abs(pin.left - (box.left - 12)) < 1 &&
          Math.abs(pin.top - (box.top - 12)) < 1
        );
      },
      editing: () => root.querySelector('[data-live-annotation-note]') !== null,
      captured: () => captured,
      failure: () => failure,
    },
  });
}

setUp().then(
  () => document.documentElement.setAttribute('data-ready', ''),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
