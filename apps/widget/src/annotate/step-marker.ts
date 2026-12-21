import * as fabric from 'fabric/es';
import { haloColorFor, TEXT_FONT_FAMILY } from './text-style';

/** Radius of a step marker in scene units, about the size of a line of annotation text. */
const STEP_RADIUS = 14;
const STEP_OUTLINE = 2;

export interface StepData {
  type: 'step';
  number: number;
}

function stepNumberOf(obj: fabric.FabricObject): number | undefined {
  const data = (obj as { data?: Partial<StepData> }).data;
  return data?.type === 'step' && typeof data.number === 'number' ? data.number : undefined;
}

/** One more than the highest step on the canvas, so deleting a step never repeats a number. */
export function nextStepNumber(objects: readonly fabric.FabricObject[]): number {
  let highest = 0;
  for (const obj of objects) highest = Math.max(highest, stepNumberOf(obj) ?? 0);
  return highest + 1;
}

/** A numbered circle centered on `center`, for marking the order of steps on a screenshot. */
export function createStepMarker(
  number: number,
  color: string,
  center: { x: number; y: number }
): fabric.Group {
  const contrast = haloColorFor(color);
  const circle = new fabric.Circle({
    radius: STEP_RADIUS,
    fill: color,
    stroke: contrast,
    strokeWidth: STEP_OUTLINE,
    originX: 'center',
    originY: 'center',
    left: 0,
    top: 0,
  });
  const label = new fabric.FabricText(String(number), {
    fontFamily: TEXT_FONT_FAMILY,
    fontWeight: 700,
    fontSize: number > 99 ? 11 : number > 9 ? 14 : 16,
    fill: contrast,
    originX: 'center',
    originY: 'center',
    left: 0,
    top: 0,
  });
  const half = STEP_RADIUS + STEP_OUTLINE / 2;
  const marker = new fabric.Group([circle, label], {
    left: center.x - half,
    top: center.y - half,
  });
  (marker as fabric.Group & { data?: StepData }).data = { type: 'step', number };
  return marker;
}
