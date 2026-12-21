import { render } from 'preact';
import { AnnotationCanvas, type EditorAnnotations } from '../../src/annotate/AnnotationCanvas';
import { fitViewport } from '../../src/annotate/viewport';

interface SavedObject {
  type?: string;
  left?: number;
  data?: { type?: string; number?: number };
}

interface Saved {
  image: string;
  annotations: EditorAnnotations;
}

const BACKGROUND: [number, number, number] = [51, 102, 153];
const IMAGE = { width: 1600, height: 1000 };

/** Where a screenshot pixel is shown in a fitted view of the given size. */
function onScreen(
  pixel: [number, number],
  view: [number, number],
  sceneScale: number
): [number, number] {
  const [zoom, , , , x, y] = fitViewport(
    { width: view[0], height: view[1] },
    { width: IMAGE.width * sceneScale, height: IMAGE.height * sceneScale }
  );
  return [pixel[0] * sceneScale * zoom + x, pixel[1] * sceneScale * zoom + y];
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function pixels(src: string): Promise<ImageData> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Exported image did not load'));
    image.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D context');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function pixelAt(data: ImageData, x: number, y: number): number[] {
  const offset = (y * data.width + x) * 4;
  return Array.from(data.data.slice(offset, offset + 4));
}

/** Share of pixels that differ visibly between two images of the same size. */
function difference(a: ImageData, b: ImageData): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let differing = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.abs(a.data[i] - b.data[i]) > 24 ||
      Math.abs(a.data[i + 1] - b.data[i + 1]) > 24 ||
      Math.abs(a.data[i + 2] - b.data[i + 2]) > 24
    ) {
      differing++;
    }
  }
  return differing / (a.data.length / 4);
}

function steps(saved: Saved): number[] {
  return (saved.annotations.objects as SavedObject[])
    .filter((object) => object.data?.type === 'step')
    .map((object) => object.data?.number ?? NaN);
}

async function openEditor(screenshot: string, size: [number, number], initial?: EditorAnnotations) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  let saved: Saved | null = null;
  render(
    <AnnotationCanvas
      screenshot={screenshot}
      initial={initial}
      isMaximized={false}
      onCancel={() => {}}
      onToggleMaximize={() => {}}
      onSave={(image, annotations) => {
        saved = { image, annotations: annotations as EditorAnnotations };
      }}
    />,
    mount
  );
  const region = mount.querySelector('canvas')?.parentElement?.parentElement;
  if (!region) throw new Error('Missing annotation region');
  region.style.cssText = `width:${size[0]}px;height:${size[1]}px`;
  await wait(300);

  const canvas = root.querySelector<HTMLElement>('.upper-canvas');
  const done = Array.from(root.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === 'Done'
  );
  if (!canvas || !done) throw new Error('Missing annotation controls');
  const button = (label: string) => {
    const found = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!found) throw new Error(`Missing button ${label}`);
    return found;
  };
  const mouse = (type: string, x: number, y: number) => {
    const { left, top } = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        composed: true,
        clientX: left + x,
        clientY: top + y,
        button: 0,
        buttons: type === 'mouseup' ? 0 : 1,
      })
    );
  };
  return {
    button,
    click: async (x: number, y: number) => {
      mouse('mousedown', x, y);
      mouse('mouseup', x, y);
      await wait(50);
    },
    drag: async (from: [number, number], to: [number, number]) => {
      mouse('mousedown', ...from);
      for (let step = 1; step <= 4; step++) {
        mouse(
          'mousemove',
          from[0] + ((to[0] - from[0]) * step) / 4,
          from[1] + ((to[1] - from[1]) * step) / 4
        );
      }
      mouse('mouseup', ...to);
      await wait(50);
    },
    press: async (key: string) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await wait(50);
    },
    save: (label: string): Saved => {
      saved = null;
      done.click();
      const result = saved as Saved | null;
      if (!result) throw new Error(`${label}: nothing saved`);
      return result;
    },
    close: () => {
      render(null, mount);
      host.remove();
    },
  };
}

async function checkReedit() {
  const source = document.createElement('canvas');
  source.width = IMAGE.width;
  source.height = IMAGE.height;
  const context = source.getContext('2d');
  if (!context) throw new Error('No 2D context');
  context.fillStyle = `rgb(${BACKGROUND.join(',')})`;
  context.fillRect(0, 0, source.width, source.height);
  const screenshot = source.toDataURL();

  const firstView: [number, number] = [640, 440];
  const first = await openEditor(screenshot, firstView);
  await first.press('n');
  if (!first.button('Numbered step').className.includes('text-primary')) {
    throw new Error('The N key did not select the step tool');
  }
  // An empty save tells the scale the editor chose, which places everything that follows.
  const sceneScale = first.save('Empty editor').annotations.sceneScale;
  if (!sceneScale) throw new Error('No scene scale was saved');
  const stepOnePixel: [number, number] = [250, 200];
  await first.click(...onScreen(stepOnePixel, firstView, sceneScale));
  await first.click(...onScreen([500, 200], firstView, sceneScale));
  await first.press('a');
  await first.drag(
    onScreen([700, 450], firstView, sceneScale),
    onScreen([1000, 600], firstView, sceneScale)
  );
  await first.press('b');
  await first.drag(
    onScreen([1100, 700], firstView, sceneScale),
    onScreen([1400, 900], firstView, sceneScale)
  );

  const drawn = first.save('First edit');
  const objects = drawn.annotations.objects as SavedObject[];
  if (objects.length !== 4)
    throw new Error(`First edit: expected 4 objects, got ${objects.length}`);
  if (steps(drawn).join() !== '1,2') throw new Error(`First edit: steps ${steps(drawn).join()}`);
  const drawnPixels = await pixels(drawn.image);
  // Left of the digit, inside the marker, which is filled with the default red.
  const marker = pixelAt(drawnPixels, stepOnePixel[0] - 20, stepOnePixel[1]);
  if (!(marker[0] > 200 && marker[1] < 100)) {
    throw new Error(`First edit: no step marker in the export, got ${marker.join()}`);
  }

  // Undoing must not take the screenshot with it.
  first.button('Undo (Ctrl+Z)').click();
  await wait(300);
  const undone = first.save('Undone blur');
  if (undone.annotations.objects.length !== 3) {
    throw new Error(`Undo: expected 3 objects, got ${undone.annotations.objects.length}`);
  }
  const corner = pixelAt(await pixels(undone.image), 5, 5);
  if (corner.slice(0, 3).join() !== BACKGROUND.join() || corner[3] !== 255) {
    throw new Error(`Undo: the screenshot is gone from the export, corner is ${corner.join()}`);
  }
  first.button('Redo (Ctrl+Shift+Z)').click();
  await wait(300);
  first.close();

  // Reopened in a larger view, from the clean screenshot and the saved drawings.
  const secondView: [number, number] = [900, 600];
  const second = await openEditor(screenshot, secondView, drawn.annotations);
  const reopened = second.save('Reopened edit');
  if (reopened.annotations.objects.length !== 4 || steps(reopened).join() !== '1,2') {
    throw new Error(
      `Reopened edit: ${reopened.annotations.objects.length} objects, steps ${steps(reopened).join()}`
    );
  }
  if (reopened.annotations.sceneScale !== sceneScale) {
    throw new Error(`Reopened edit: scene scale ${reopened.annotations.sceneScale}`);
  }
  const share = difference(drawnPixels, await pixels(reopened.image));
  if (share > 0.005) {
    throw new Error(`Reopened edit: export differs from the first in ${share * 100}% of pixels`);
  }

  // Step 1 must still be an object that a drag moves.
  const stepOne = onScreen(stepOnePixel, secondView, sceneScale);
  await second.press('v');
  await second.drag(stepOne, [stepOne[0] + 80, stepOne[1] + 60]);
  const moved = second.save('Moved step');
  const before = (drawn.annotations.objects as SavedObject[]).find((o) => o.data?.number === 1);
  const after = (moved.annotations.objects as SavedObject[]).find((o) => o.data?.number === 1);
  if (moved.annotations.objects.length !== 4 || !before || !after) {
    throw new Error(`Moved step: ${moved.annotations.objects.length} objects`);
  }
  if (!((after.left ?? 0) > (before.left ?? 0) + 40)) {
    throw new Error(`Moved step: left went from ${before.left} to ${after.left}`);
  }

  // Numbering continues from the earlier edit.
  await second.press('n');
  await second.click(...onScreen([1300, 200], secondView, sceneScale));
  const added = second.save('Added step');
  if (steps(added).join() !== '1,2,3') throw new Error(`Added step: steps ${steps(added).join()}`);
  second.close();
}

checkReedit().then(
  () => document.documentElement.setAttribute('data-result', 'passed'),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
