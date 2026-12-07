import { useLayoutEffect, useRef, useState } from 'react';
import type { PageMark } from '@shared/types';
import {
  fitContain,
  markRectStyle,
  marksByDescendingArea,
  type Size,
} from '../../lib/liveAnnotation';
import { cn } from '../../lib/utils';

interface MarkedImageProps {
  src: string;
  alt: string;
  marks: PageMark[];
  /** Stored image dimensions, used until the image has loaded */
  naturalSize?: Size | null;
  activeMark: number | null;
  onActiveMarkChange: (mark: number | null) => void;
}

/**
 * Renders the image in an inner box sized to the image's own aspect ratio, so normalized mark
 * rects line up with the baked badges at any lightbox size instead of with the letterboxed area.
 */
export function MarkedImage({
  src,
  alt,
  marks,
  naturalSize,
  activeMark,
  onActiveMarkChange,
}: MarkedImageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [loaded, setLoaded] = useState<{ src: string; size: Size } | null>(null);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    setContainer({ width, height });
    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      if (rect) setContainer({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const natural = (loaded?.src === src ? loaded.size : null) ?? naturalSize ?? null;
  const fitted = natural ? fitContain(container, natural) : null;

  return (
    <div ref={containerRef} className="flex size-full min-h-0 min-w-0 items-center justify-center">
      <div
        data-testid="marked-image-frame"
        className="relative"
        style={fitted ? { width: fitted.width, height: fitted.height } : undefined}
      >
        <img
          src={src}
          alt={alt}
          className={cn('block', fitted ? 'size-full' : 'max-h-full max-w-full object-contain')}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              setLoaded({ src, size: { width: naturalWidth, height: naturalHeight } });
            }
          }}
        />
        {fitted &&
          marksByDescendingArea(marks).map((mark) => (
            <div
              key={mark.number}
              data-testid={`mark-rect-${mark.number}`}
              data-active={activeMark === mark.number || undefined}
              aria-hidden
              className={cn(
                'absolute rounded-sm border-2 border-transparent transition-colors hover:border-primary',
                activeMark === mark.number && 'border-primary bg-primary/15'
              )}
              style={markRectStyle(mark.rect)}
              onMouseEnter={() => onActiveMarkChange(mark.number)}
              onMouseLeave={() => onActiveMarkChange(null)}
            />
          ))}
      </div>
    </div>
  );
}
