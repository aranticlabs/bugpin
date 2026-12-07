import { FunctionComponent, JSX } from 'preact';
import type { PageMark } from '@shared/page-marks';
import { layoutMarks } from '../capture/compose-marks';

interface MarkOverlayProps {
  marks: readonly PageMark[];
  /** Pixel size of the image the marks belong to */
  width: number;
  height: number;
  class?: string;
  style?: JSX.CSSProperties;
}

/**
 * The outlines and numbered badges of a Live annotation pass, drawn with the same layout as the
 * baked image. It is laid out like an `object-contain` image of the same size, never takes
 * pointer input, and is not part of any exported image.
 */
export const MarkOverlay: FunctionComponent<MarkOverlayProps> = ({
  marks,
  width,
  height,
  class: className,
  style,
}) => {
  if (!(width > 0 && height > 0)) return null;
  const layout = layoutMarks(marks, width, height);
  return (
    <svg
      data-mark-overlay=""
      class={className}
      style={{ pointerEvents: 'none', ...style }}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      {layout.map(({ number, outline }) => (
        <rect
          key={`outline-${number}`}
          x={outline.left}
          y={outline.top}
          width={outline.width}
          height={outline.height}
          fill="none"
          stroke={outline.color}
          stroke-width={outline.strokeWidth}
          stroke-dasharray={outline.dash.length > 0 ? outline.dash.join(' ') : undefined}
        />
      ))}
      {layout.map(({ number, badge }) => {
        const inset = badge.borderWidth / 2;
        return (
          <g key={`badge-${number}`} data-mark-badge={number}>
            <rect
              x={badge.left}
              y={badge.top}
              width={badge.width}
              height={badge.height}
              fill={badge.fill}
            />
            <rect
              x={badge.left + inset}
              y={badge.top + inset}
              width={badge.width - badge.borderWidth}
              height={badge.height - badge.borderWidth}
              fill="none"
              stroke={badge.border}
              stroke-width={badge.borderWidth}
            />
            <text
              x={badge.left + badge.width / 2}
              y={badge.top + badge.height / 2}
              fill={badge.textColor}
              style={{ font: badge.font }}
              text-anchor="middle"
              dominant-baseline="central"
            >
              {number}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
