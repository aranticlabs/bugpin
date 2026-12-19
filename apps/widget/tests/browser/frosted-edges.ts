import * as fabric from 'fabric/es';
import { frostRegion } from '../../src/annotate/frosted-region';

/** A region in the screenshot's corner must stay opaque up to its edges. */
function checkOpaqueAtScreenshotEdges() {
  const screenshot = document.createElement('canvas');
  screenshot.width = 400;
  screenshot.height = 400;
  const ctx = screenshot.getContext('2d');
  if (!ctx) throw new Error('No 2D context');
  ctx.fillStyle = '#336699';
  ctx.fillRect(0, 0, 400, 400);

  const corner = { left: 0, top: 0, originX: 'left', originY: 'top' } as const;
  const background = new fabric.FabricImage(screenshot, corner);
  const placeholder = document.createElement('canvas');
  placeholder.width = 100;
  placeholder.height = 100;
  const region = new fabric.FabricImage(placeholder, corner);
  if (!frostRegion(region, background, 12, 1)) throw new Error('No frosted patch');

  const patch = region.getElement() as HTMLCanvasElement;
  const pixels = patch.getContext('2d')?.getImageData(0, 0, patch.width, patch.height);
  if (!pixels) throw new Error('Unreadable patch');
  const alphaAt = (x: number, y: number) => pixels.data[(y * pixels.width + x) * 4 + 3];
  const samples = [alphaAt(0, 0), alphaAt(0, 50), alphaAt(50, 0), alphaAt(99, 99), alphaAt(50, 50)];
  if (samples.some((alpha) => alpha !== 255)) {
    throw new Error(`Patch is not opaque at the edges: alpha ${samples.join(', ')}`);
  }
}

try {
  checkOpaqueAtScreenshotEdges();
  document.documentElement.setAttribute('data-result', 'passed');
} catch (error) {
  document.documentElement.setAttribute('data-error', String(error));
}
