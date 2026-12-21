import * as fabric from 'fabric/es';

/** Same stack as the widget UI, so text annotations read as part of it. */
export const TEXT_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif";
const TEXT_FONT_SIZE = 20;
const HALO_WIDTH = 4;

/** White behind dark colors and near-black behind light ones, by perceived brightness. */
export function haloColorFor(color: string): string {
  const [r, g, b] = new fabric.Color(color).getSource();
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#ffffff';
}

/**
 * Text drawn over a halo in the contrasting color, painted before the fill, so it stays
 * readable on busy screenshots.
 */
export function textAnnotationOptions(
  color: string,
  fontSize: number = TEXT_FONT_SIZE
): Partial<fabric.ITextProps> {
  return {
    fontFamily: TEXT_FONT_FAMILY,
    fontWeight: 600,
    fontSize,
    fill: color,
    stroke: haloColorFor(color),
    strokeWidth: HALO_WIDTH,
    strokeLineJoin: 'round',
    paintFirst: 'stroke',
  };
}
