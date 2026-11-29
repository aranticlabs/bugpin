import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { toSvg } from 'html-to-image';
import { installDom } from '../helpers/dom';
import { withCaptureClone } from '../../src/capture/capture-clone';
import { recordFrames } from '../../src/capture/frames';

// DOM globals used by html-to-image that installDom does not provide.
const EXTRA_DOM_GLOBALS = [
  'XMLSerializer',
  'DOMParser',
  'Element',
  'HTMLCanvasElement',
  'HTMLIFrameElement',
  'HTMLImageElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLVideoElement',
  'SVGElement',
  'SVGImageElement',
] as const;

const globals = globalThis as Record<string, unknown>;
const savedGlobals = new Map(
  EXTRA_DOM_GLOBALS.map((name) => [name, { present: name in globals, value: globals[name] }])
);
let restoreDom: () => void;

beforeEach(() => {
  restoreDom = installDom();
  const windowGlobals = window as unknown as Record<string, unknown>;
  for (const name of EXTRA_DOM_GLOBALS) {
    globals[name] = windowGlobals[name];
  }
  // jsdom does not implement SVGImageElement.
  globals.SVGImageElement ??= class SVGImageElement {};
});

afterEach(() => {
  restoreDom();
  for (const [name, saved] of savedGlobals) {
    if (saved.present) {
      globals[name] = saved.value;
    } else {
      delete globals[name];
    }
  }
});

interface FrameSetup {
  frameStyle?: string;
  bodyStyle?: string;
  rootStyle?: string;
  scrollY?: number;
}

/** A page with one same-origin iframe whose body holds `content`. */
function addFrame(content: string, setup: FrameSetup = {}): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.setAttribute('style', setup.frameStyle ?? 'display: inline');
  document.body.appendChild(frame);
  const inner = frame.contentDocument!;
  inner.body.innerHTML = content;
  inner.body.setAttribute('style', setup.bodyStyle ?? '');
  inner.documentElement.setAttribute('style', setup.rootStyle ?? '');
  Object.defineProperty(frame, 'clientWidth', { value: 300, configurable: true });
  Object.defineProperty(frame, 'clientHeight', { value: 150, configurable: true });
  Object.defineProperty(frame.contentWindow!, 'scrollY', {
    value: setup.scrollY ?? 0,
    configurable: true,
  });
  return frame;
}

/** The clone html-to-image would build: a bare body with both copies already merged. */
function cloneWithReplacement(content: string): HTMLElement {
  const root = document.createElement('html');
  const body = document.createElement('body');
  const replacement = document.createElement('body');
  replacement.setAttribute('style', 'display: inline; width: 300px; transform: none');
  replacement.innerHTML = content;
  body.appendChild(replacement);
  root.appendChild(body);
  return root;
}

function rebuilt(setup: FrameSetup = {}): HTMLElement {
  const frame = addFrame('<p>Inside</p>', setup);
  const recorder = recordFrames(document.documentElement, ['margin-top', 'color']);
  recorder.observe(() => true)(frame);
  const clone = cloneWithReplacement('<p>Inside</p>');
  recorder.apply(clone);
  return clone;
}

describe('recordFrames', () => {
  it('clones each node of a framed document only once', () => {
    const frame = addFrame('<p>Inside</p>');
    const include = recordFrames(document.documentElement, []).observe(() => true);
    const inner = frame.contentDocument!.querySelector('p')!;

    expect([include(inner), include(inner)]).toEqual([true, false]);
    // Nodes of the page itself are left to html-to-image.
    expect([include(frame), include(frame)]).toEqual([true, true]);
  });

  it('builds a frame box around the body of the iframe', () => {
    const clone = rebuilt({ bodyStyle: 'margin-top: 10px; color: red' });

    const frame = clone.querySelector<HTMLElement>('bugpin-frame')!;
    const body = frame.querySelector<HTMLElement>('bugpin-frame-page > bugpin-frame-body')!;
    expect([frame.style.display, frame.style.overflow, frame.style.width]).toEqual([
      'inline-block',
      'hidden',
      '300px',
    ]);
    // Fixed elements of the framed document stay inside the frame.
    expect(frame.style.transform).toBe('translateZ(0)');
    expect([body.style.marginTop, body.style.color, body.textContent]).toEqual([
      '10px',
      'rgb(255, 0, 0)',
      'Inside',
    ]);
    expect(clone.querySelectorAll('body')).toHaveLength(1);
  });

  it('keeps the copied display of a frame that is not inline', () => {
    const clone = rebuilt({ frameStyle: 'display: block' });

    expect(clone.querySelector<HTMLElement>('bugpin-frame')!.style.display).toBe('inline');
  });

  it('shows the document scrolled like the iframe', () => {
    const clone = rebuilt({ scrollY: 120 });

    const page = clone.querySelector<HTMLElement>('bugpin-frame-page')!;
    expect(page.style.top).toBe('-120px');
  });

  it('paints the body background across the frame when the root has none', () => {
    const clone = rebuilt({ bodyStyle: 'background-color: rgb(255, 255, 0)' });

    const frame = clone.querySelector<HTMLElement>('bugpin-frame')!;
    expect(frame.style.backgroundColor).toBe('rgb(255, 255, 0)');
  });

  it('keeps the transform a frame already has', () => {
    const frame = addFrame('<p>Inside</p>');
    const recorder = recordFrames(document.documentElement, []);
    recorder.observe(() => true)(frame);
    const clone = cloneWithReplacement('<p>Inside</p>');
    clone.querySelector<HTMLElement>('body > body')!.style.transform = 'rotate(2deg)';

    recorder.apply(clone);

    expect(clone.querySelector<HTMLElement>('bugpin-frame')!.style.transform).toBe('rotate(2deg)');
  });

  it('keeps every part of the background of the framed document', () => {
    const clone = rebuilt({
      rootStyle: 'background-color: rgb(0, 0, 255); background-size: 10px 20px',
    });

    const frame = clone.querySelector<HTMLElement>('bugpin-frame')!;
    expect([frame.style.backgroundColor, frame.style.backgroundSize]).toEqual([
      'rgb(0, 0, 255)',
      '10px 20px',
    ]);
  });

  it('leaves the clone unchanged when the frames cannot be matched', () => {
    addFrame('<p>Inside</p>');
    const clone = cloneWithReplacement('<p>Inside</p>');

    recordFrames(document.documentElement, []).apply(clone);

    expect(clone.querySelector('bugpin-frame')).toBeNull();
  });

  it('shows the framed content once in an html-to-image capture', async () => {
    addFrame('<p>Inside the frame</p>', { frameStyle: 'display: block' });
    const root = document.documentElement;
    const recorder = recordFrames(root, []);
    let prepared: HTMLElement | null = null;

    await withCaptureClone(
      root,
      (_svg, cloneRoot) => {
        recorder.apply(cloneRoot);
        prepared = cloneRoot as HTMLElement;
      },
      (style) =>
        toSvg(root, {
          skipFonts: true,
          width: 300,
          height: 300,
          style,
          filter: recorder.observe(() => true),
        })
    );

    const clone = prepared as unknown as HTMLElement;
    const shown = clone.querySelector('bugpin-frame')!;
    expect(shown.querySelectorAll('p')).toHaveLength(1);
    expect(shown.textContent).toContain('Inside the frame');
  });
});
