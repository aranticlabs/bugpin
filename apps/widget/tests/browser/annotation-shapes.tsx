import { render } from 'preact';
import { AnnotationCanvas } from '../../src/annotate/AnnotationCanvas';

interface SavedObject {
  type?: string;
  left?: number;
  angle?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function loadImageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('Exported image did not load'));
    image.src = src;
  });
}

/** Direction of the saved line as dx / dy, which does not depend on the scene scale. */
function slope(object: SavedObject | undefined): number {
  if (!object || object.x1 === undefined || object.x2 === undefined) return NaN;
  return (object.x2 - object.x1) / ((object.y2 ?? 0) - (object.y1 ?? 0));
}

function expectClose(actual: number, expected: number, label: string): void {
  if (!(Math.abs(actual - expected) < 0.02)) {
    throw new Error(`${label}: expected slope ${expected}, got ${actual}`);
  }
}

async function checkArrowEditing() {
  const root = document.body.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  root.append(mount);
  const screenshot = document.createElement('canvas');
  screenshot.width = 1600;
  screenshot.height = 1000;
  let saved: { image: string; objects: SavedObject[] } | null = null;

  render(
    <AnnotationCanvas
      screenshot={screenshot.toDataURL()}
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
  const arrowTool = button('Arrow');
  const rectangleTool = button('Rectangle');
  const selectTool = button('Select');
  const undo = button('Undo (Ctrl+Z)');
  const redo = button('Redo (Ctrl+Shift+Z)');
  if (!canvas || !done || !arrowTool || !rectangleTool || !selectTool || !undo || !redo) {
    throw new Error('Missing annotation controls');
  }

  const { left, top } = canvas.getBoundingClientRect();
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
  const exportArrow = async (label: string) => {
    const result = exportAll(label);
    if (result.objects.length !== 1) throw new Error(`${label}: expected one object`);
    if (result.objects[0].type !== 'AnnotationArrow') {
      throw new Error(`${label}: saved type ${result.objects[0].type}`);
    }
    return result;
  };

  arrowTool.click();
  await wait(50);
  await drag([200, 150], [400, 250]);
  const drawn = await exportArrow('Drawn arrow');
  expectClose(slope(drawn.objects[0]), 2, 'Drawn arrow');
  const size = await loadImageSize(drawn.image);
  if (size.width !== 1600 || size.height !== 1000) {
    throw new Error(`Export size ${size.width}x${size.height}, expected 1600x1000`);
  }

  // Select the arrow on its stroke, then drag the end handle that sits on the tip.
  selectTool.click();
  await wait(50);
  mouse('mousedown', 300, 200);
  mouse('mouseup', 300, 200);
  await wait(50);
  await drag([400, 250], [420, 310]);
  const edited = await exportArrow('Edited arrow');
  expectClose(slope(edited.objects[0]), 220 / 160, 'Edited arrow');

  undo.click();
  await wait(200);
  expectClose(slope((await exportArrow('Undone edit')).objects[0]), 2, 'Undone edit');

  redo.click();
  await wait(200);
  expectClose(slope((await exportArrow('Redone edit')).objects[0]), 220 / 160, 'Redone edit');

  // The restored arrow must still offer its endpoint handles: move the start point.
  mouse('mousedown', 310, 230);
  mouse('mouseup', 310, 230);
  await wait(50);
  await drag([200, 150], [200, 250]);
  expectClose(slope((await exportArrow('Restored arrow')).objects[0]), 220 / 60, 'Restored arrow');

  // A shape must be hit right after it is drawn: dragging inside it moves it instead of
  // starting another rectangle.
  rectangleTool.click();
  await wait(50);
  await drag([60, 40], [160, 120]);
  const drawnRect = exportAll('Drawn rectangle').objects.find((o) => o.type === 'Rect');
  await drag([110, 80], [140, 100]);
  const after = exportAll('Moved rectangle').objects;
  const movedRect = after.find((o) => o.type === 'Rect');
  if (after.length !== 2 || !drawnRect || !movedRect) {
    throw new Error(
      `Moved rectangle: expected arrow and one rectangle, got ${after.length} objects`
    );
  }
  if (!((movedRect.left ?? 0) > (drawnRect.left ?? 0))) {
    throw new Error('Moved rectangle: the drag did not move the new rectangle');
  }

  // The rectangle now spans 90..190 x 60..140 on screen. Its rotation handle sits 34px above
  // the frame, 74px from the center; drag it around the center.
  const center: [number, number] = [140, 100];
  const around = (degrees: number, radius: number): [number, number] => [
    center[0] + radius * Math.sin((degrees * Math.PI) / 180),
    center[1] - radius * Math.cos((degrees * Math.PI) / 180),
  ];
  const rectAngle = (label: string) =>
    exportAll(label).objects.find((o) => o.type === 'Rect')?.angle ?? NaN;
  selectTool.click();
  await wait(50);
  mouse('mousedown', 140, 100);
  mouse('mouseup', 140, 100);
  await wait(50);
  await drag(around(0, 74), around(45, 90));
  const free = rectAngle('Free rotation');
  if (!(free > 40 && free < 50)) throw new Error(`Free rotation: expected about 45, got ${free}`);
  await drag(around(45, 74), around(87, 90));
  const snapped = rectAngle('Snapped rotation');
  if (snapped !== 90) throw new Error(`Snapped rotation: expected 90, got ${snapped}`);
}

checkArrowEditing().then(
  () => document.documentElement.setAttribute('data-result', 'passed'),
  (error: unknown) => document.documentElement.setAttribute('data-error', String(error))
);
