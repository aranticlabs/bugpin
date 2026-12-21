import * as fabric from 'fabric/es';
import { AnnotationLine } from '../../src/annotate/line-shapes';
import { applySelectionStyle } from '../../src/annotate/selection-style';

function checkOverlappingHandles() {
  applySelectionStyle({ accent: '#02658d' });
  const element = document.createElement('canvas');
  document.body.append(element);
  const canvas = new fabric.Canvas(element, { width: 400, height: 300 });
  // 10px long, so both 32px touch areas cover both endpoints.
  const line = new AnnotationLine([100, 100, 110, 100], { strokeWidth: 4 });
  canvas.add(line);
  canvas.setActiveObject(line);
  line.setCoords();

  const [start, end] = line.getEndpoints();
  const atStart = line.findControl(new fabric.Point(start.x - 2, start.y), true)?.key;
  const atEnd = line.findControl(new fabric.Point(end.x + 2, end.y), true)?.key;
  const away = line.findControl(new fabric.Point(200, 200), true);
  // Fabric starts the drag with the control recorded here, not the returned one.
  line.findControl(new fabric.Point(start.x - 2, start.y), true);
  const recorded = line.__corner;
  if (atStart !== 'start' || atEnd !== 'end' || away || recorded !== 'start') {
    throw new Error(
      `Touch picked ${atStart} (recorded ${recorded}) at the start, ${atEnd} at the end and ${away?.key} away from both`
    );
  }
}

try {
  checkOverlappingHandles();
  document.documentElement.setAttribute('data-result', 'passed');
} catch (error) {
  document.documentElement.setAttribute('data-error', String(error));
}
