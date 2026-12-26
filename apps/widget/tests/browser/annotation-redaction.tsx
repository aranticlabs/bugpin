import { render } from 'preact';
import { AnnotationCanvas } from '../../src/annotate/AnnotationCanvas';

interface SavedObject {
  src?: string;
  left?: number;
  width?: number;
  height?: number;
  scaleX?: number;
  scaleY?: number;
  angle?: number;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const SCREENSHOT = { width: 1600, height: 1000 };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Red grows from left to right, so the content of a region shows which way it is turned. Green
 * is a fine checkerboard, which the blur averages to a mid tone, so the region is easy to find.
 */
function createScreenshot(): string {
  const canvas = document.createElement('canvas');
  canvas.width = SCREENSHOT.width;
  canvas.height = SCREENSHOT.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D context');
  const image = ctx.createImageData(SCREENSHOT.width, SCREENSHOT.height);
  for (let y = 0; y < SCREENSHOT.height; y++) {
    for (let x = 0; x < SCREENSHOT.width; x++) {
      const i = (y * SCREENSHOT.width + x) * 4;
      image.data[i] = Math.round((x / SCREENSHOT.width) * 255);
      image.data[i + 1] = ((x >> 1) + (y >> 1)) % 2 ? 255 : 0;
      image.data[i + 2] = 0;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

async function readPixels(src: string): Promise<ImageData> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Exported image did not load'));
    image.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D context');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function channel(pixels: ImageData, x: number, y: number, offset: number): number {
  return pixels.data[(Math.round(y) * pixels.width + Math.round(x)) * 4 + offset];
}

/** Bounding box of the pixels whose green differs clearly from the untouched screenshot. */
function changedBounds(before: ImageData, after: ImageData): Bounds {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let y = 0; y < after.height; y++) {
    for (let x = 0; x < after.width; x++) {
      if (Math.abs(channel(before, x, y, 1) - channel(after, x, y, 1)) > 60) {
        bounds.left = Math.min(bounds.left, x);
        bounds.top = Math.min(bounds.top, y);
        bounds.right = Math.max(bounds.right, x);
        bounds.bottom = Math.max(bounds.bottom, y);
      }
    }
  }
  if (bounds.right < 0) throw new Error('No redacted region in the export');
  return bounds;
}

/** Mean of a channel over the 9 x 9 pixels around a point, which evens out the grain. */
function smoothed(pixels: ImageData, x: number, y: number, offset: number): number {
  let sum = 0;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) sum += channel(pixels, x + dx, y + dy, offset);
  }
  return sum / 81;
}

/** Mean green difference between neighboring pixels in the middle half of the region. */
function greenDetail(pixels: ImageData, bounds: Bounds): number {
  const insetX = (bounds.right - bounds.left) / 4;
  const insetY = (bounds.bottom - bounds.top) / 4;
  let total = 0;
  let count = 0;
  for (let y = bounds.top + insetY; y < bounds.bottom - insetY; y++) {
    for (let x = bounds.left + insetX; x < bounds.right - insetX; x++) {
      total += Math.abs(channel(pixels, x + 1, y, 1) - channel(pixels, x, y, 1));
      count++;
    }
  }
  return total / count;
}

/** Range of smoothed red along the middle 60% of a row or column through the region center. */
function redRange(pixels: ImageData, bounds: Bounds, direction: 'row' | 'column'): number {
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  const half =
    direction === 'row'
      ? ((bounds.right - bounds.left) / 2) * 0.6
      : ((bounds.bottom - bounds.top) / 2) * 0.6;
  const values: number[] = [];
  for (let step = -half; step <= half; step++) {
    values.push(
      direction === 'row'
        ? smoothed(pixels, centerX + step, centerY, 0)
        : smoothed(pixels, centerX, centerY + step, 0)
    );
  }
  return Math.max(...values) - Math.min(...values);
}

/** Mean green difference between neighboring pixels in the 21 x 21 pixels around a point. */
function detailAround(pixels: ImageData, x: number, y: number): number {
  let total = 0;
  for (let dy = -10; dy <= 10; dy++) {
    for (let dx = -10; dx <= 10; dx++) {
      total += Math.abs(
        channel(pixels, x + dx + 1, y + dy, 1) - channel(pixels, x + dx, y + dy, 1)
      );
    }
  }
  return total / 441;
}

function sceneSize(object: SavedObject | undefined): [number, number] {
  return [
    (object?.width ?? 0) * (object?.scaleX ?? 1),
    (object?.height ?? 0) * (object?.scaleY ?? 1),
  ];
}

async function checkRotatedRedaction() {
  const root = document.body.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  let saved: { image: string; objects: SavedObject[] } | null = null;

  render(
    <AnnotationCanvas
      screenshot={createScreenshot()}
      isMaximized={false}
      onCancel={() => {}}
      onToggleMaximize={() => {}}
      onSave={(image, annotations) => {
        const objects =
          'objects' in annotations && Array.isArray(annotations.objects)
            ? (annotations.objects as SavedObject[])
            : [];
        saved = { image, objects };
      }}
    />,
    mount
  );
  await wait(200);
  const region = mount.querySelector('canvas')?.parentElement?.parentElement;
  if (!region) throw new Error('Missing annotation region');
  region.style.cssText = 'width:640px;height:440px';
  await wait(200);

  const canvas = root.querySelector<HTMLElement>('.upper-canvas');
  const button = (label: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const done = Array.from(root.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === 'Done'
  );
  const blurTool = button('Blur');
  const selectTool = button('Select');
  const rectangleTool = button('Rectangle');
  const lower = root.querySelector<HTMLCanvasElement>('.lower-canvas');
  const lowerCtx = lower?.getContext('2d', { willReadFrequently: true });
  if (!canvas || !done || !blurTool || !selectTool || !rectangleTool || !lower || !lowerCtx) {
    throw new Error('Missing annotation controls');
  }

  const { left, top, width: canvasWidth, height: canvasHeight } = canvas.getBoundingClientRect();
  const mouse = (type: string, x: number, y: number) =>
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
  const drag = async (from: [number, number], to: [number, number]) => {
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
  };
  const exportAll = (label: string) => {
    saved = null;
    done.click();
    const result = saved as { image: string; objects: SavedObject[] } | null;
    if (!result) throw new Error(`${label}: nothing saved`);
    return result;
  };

  const plain = await readPixels(exportAll('Plain screenshot').image);

  // A 200 x 80 region in the middle of the screenshot; its rotation handle sits 32px above the
  // frame, 72px from the center.
  const center: [number, number] = [Math.round(canvasWidth / 2), Math.round(canvasHeight / 2)];
  blurTool.click();
  await wait(50);
  await drag([center[0] - 100, center[1] - 40], [center[0] + 100, center[1] + 40]);
  const drawn = exportAll('Drawn region');
  const drawnSize = sceneSize(drawn.objects[0]);
  const drawnPixels = await readPixels(drawn.image);
  const drawnBounds = changedBounds(plain, drawnPixels);
  // The checkerboard changes by 255 every two pixels; the blur must wipe that detail out.
  const before = greenDetail(plain, drawnBounds);
  const after = greenDetail(drawnPixels, drawnBounds);
  if (!(before > 100 && after < 15)) {
    throw new Error(
      `Drawn region: fine detail survived (${before.toFixed(1)} -> ${after.toFixed(1)})`
    );
  }

  const around = (degrees: number, radius: number): [number, number] => [
    center[0] + radius * Math.sin((degrees * Math.PI) / 180),
    center[1] - radius * Math.cos((degrees * Math.PI) / 180),
  ];
  selectTool.click();
  await wait(50);
  mouse('mousedown', ...center);
  mouse('mouseup', ...center);
  await wait(50);

  await drag(around(0, 72), around(45, 110));
  const tilted = sceneSize(exportAll('Tilted region').objects[0]);
  if (Math.abs(tilted[0] - drawnSize[0]) > 1 || Math.abs(tilted[1] - drawnSize[1]) > 1) {
    throw new Error(
      `Tilted region: size changed from ${drawnSize.map(Math.round)} to ${tilted.map(Math.round)}`
    );
  }
  await drag(around(45, 72), around(88, 110));
  const turned = exportAll('Turned region');
  const object = turned.objects[0];
  if (object?.angle !== 90)
    throw new Error(`Turned region: expected angle 90, got ${object?.angle}`);
  const [width, height] = sceneSize(object);
  if (Math.abs(width - drawnSize[0]) > 1 || Math.abs(height - drawnSize[1]) > 1) {
    throw new Error(
      `Turned region: size changed from ${drawnSize.map(Math.round)} to ${[width, height].map(Math.round)}`
    );
  }

  const pixels = await readPixels(turned.image);
  const bounds = changedBounds(plain, pixels);
  const drawnAspect =
    (drawnBounds.right - drawnBounds.left) / (drawnBounds.bottom - drawnBounds.top);
  const turnedAspect = (bounds.bottom - bounds.top) / (bounds.right - bounds.left);
  if (Math.abs(turnedAspect - drawnAspect) > 0.15) {
    throw new Error(`Turned region: footprint ${turnedAspect} does not match ${drawnAspect}`);
  }
  // The gradient under the region runs left to right, so it must still do so inside it.
  const across = redRange(pixels, bounds, 'row');
  const down = redRange(pixels, bounds, 'column');
  if (!(across > 8 && down < across / 3)) {
    throw new Error(`Turned region: content is not aligned (row ${across}, column ${down})`);
  }

  // Move the region together with a rectangle, then export while both are still selected.
  rectangleTool.click();
  await wait(50);
  await drag([center[0] + 150, center[1] + 110], [center[0] + 250, center[1] + 150]);
  selectTool.click();
  await wait(50);
  await drag([center[0] - 60, center[1] - 120], [center[0] + 270, center[1] + 170]);
  const shift = 200;
  const moved: [number, number] = [center[0] - shift, center[1]];
  await drag(center, moved);

  // On screen, the region must show the gradient at its new place, as the background beside it.
  const ratio = lower.width / canvasWidth;
  const screenRed = (x: number, y: number) => {
    const { data } = lowerCtx.getImageData(
      Math.round(x * ratio) - 4,
      Math.round(y * ratio) - 4,
      9,
      9
    );
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i];
    return sum / (data.length / 4);
  };
  const inside = screenRed(...moved);
  const beside = screenRed(moved[0], moved[1] - 130);
  if (Math.abs(inside - beside) > 25) {
    throw new Error(
      `Moved selection: region shows stale content (red ${inside.toFixed(0)} inside, ${beside.toFixed(0)} beside)`
    );
  }

  const movedExport = exportAll('Moved selection');
  const movedSrc = movedExport.objects[0]?.src;
  if (!object.src || !movedSrc || movedSrc === object.src) {
    throw new Error('Moved selection: saved the old redaction pixels');
  }
  // Saved positions are in scene units, not relative to the selection.
  const expectedLeft = (object?.left ?? 0) - (shift * drawnSize[0]) / 200;
  const savedLeft = movedExport.objects[0]?.left ?? NaN;
  if (!(Math.abs(savedLeft - expectedLeft) < 2)) {
    throw new Error(`Moved selection: saved left ${savedLeft}, expected ${expectedLeft}`);
  }
  const movedPixels = await readPixels(movedExport.image);
  const exportPerScreen = (drawnBounds.right - drawnBounds.left) / 200;
  const oldCenterX = (drawnBounds.left + drawnBounds.right) / 2;
  const centerY = (drawnBounds.top + drawnBounds.bottom) / 2;
  const newCenterX = oldCenterX - shift * exportPerScreen;
  const atOld = detailAround(movedPixels, oldCenterX, centerY);
  const atNew = detailAround(movedPixels, newCenterX, centerY);
  if (!(atOld > 100 && atNew < 15)) {
    throw new Error(
      `Moved selection: export not redacted at the new place (detail ${atOld.toFixed(1)} at the old place, ${atNew.toFixed(1)} at the new one)`
    );
  }

  // The rectangle edit kept the turned patch. Only the move replaced it.
  const undo = button('Undo (Ctrl+Z)');
  const redo = button('Redo (Ctrl+Shift+Z)');
  if (!undo || !redo) throw new Error('Missing history controls');
  undo.click();
  await wait(300);
  if (exportAll('Undo move').objects[0]?.src !== object.src) {
    throw new Error('Undo move: did not recover the turned patch');
  }
  redo.click();
  await wait(300);
  if (exportAll('Redo move').objects[0]?.src !== movedSrc) {
    throw new Error('Redo move: did not recover the moved patch');
  }
}

checkRotatedRedaction().then(
  () => document.documentElement.setAttribute('data-result', 'passed'),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
