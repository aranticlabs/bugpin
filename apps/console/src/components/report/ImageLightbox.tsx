import { useState } from 'react';
import { ImageLightbox as SharedImageLightbox } from '@shared-ui/components/ImageLightbox';
import type { StoredPageMarkGroup } from '@shared/types';
import type { Size } from '../../lib/liveAnnotation';
import { LiveAnnotationPanel } from './LiveAnnotationPanel';
import { MarkedImage } from './MarkedImage';

const labels = {
  close: 'Close',
  download: 'Download',
  openInNewTab: 'Open in new tab',
  alt: 'Full size screenshot',
};

export interface LightboxImage {
  url: string;
  filename: string;
  /** The Live annotation pass captured in this screenshot, if any */
  pageMarks?: StoredPageMarkGroup | null;
  naturalSize?: Size | null;
}

interface Highlight {
  hover: number | null;
  focus: number | null;
}

const NO_HIGHLIGHT: Highlight = { hover: null, focus: null };

export function ImageLightbox({
  image,
  onClose,
}: {
  image: LightboxImage | null;
  onClose: () => void;
}) {
  const group = image?.pageMarks?.marks.length ? image.pageMarks : null;
  // Hover and keyboard focus are tracked apart, so leaving a row with the pointer keeps the
  // highlight of the row that still has focus.
  const [highlight, setHighlight] = useState<Highlight>(NO_HIGHLIGHT);
  // Closing with Escape fires no mouse leave or blur, so the highlight starts over whenever the
  // lightbox closes or shows another image.
  const url = image?.url ?? null;
  const [shownUrl, setShownUrl] = useState(url);
  if (url !== shownUrl) {
    setShownUrl(url);
    setHighlight(NO_HIGHLIGHT);
  }
  const activeMark = highlight.hover ?? highlight.focus;
  const update = (change: Partial<Highlight>) =>
    setHighlight((previous) => ({ ...previous, ...change }));
  const setHoverMark = (hover: number | null) => update({ hover });
  const setFocusMark = (focus: number | null) => update({ focus });

  if (!image || !group) {
    return <SharedImageLightbox image={image} onClose={onClose} labels={labels} />;
  }
  return (
    <SharedImageLightbox
      image={image}
      onClose={onClose}
      labels={labels}
      renderImage={({ src, alt }) => (
        <MarkedImage
          src={src}
          alt={alt}
          marks={group.marks}
          naturalSize={image.naturalSize}
          activeMark={activeMark}
          onHoverMarkChange={setHoverMark}
        />
      )}
      aside={
        <LiveAnnotationPanel
          group={group}
          activeMark={activeMark}
          onHoverMarkChange={setHoverMark}
          onFocusMarkChange={setFocusMark}
        />
      }
    />
  );
}
