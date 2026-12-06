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

export function ImageLightbox({
  image,
  onClose,
}: {
  image: LightboxImage | null;
  onClose: () => void;
}) {
  const group = image?.pageMarks?.marks.length ? image.pageMarks : null;
  const [active, setActive] = useState<{ url: string; mark: number } | null>(null);
  const activeMark = active && active.url === image?.url ? active.mark : null;
  const setActiveMark = (mark: number | null) =>
    setActive(mark !== null && image ? { url: image.url, mark } : null);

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
          onActiveMarkChange={setActiveMark}
        />
      )}
      aside={
        <LiveAnnotationPanel
          group={group}
          activeMark={activeMark}
          onActiveMarkChange={setActiveMark}
        />
      }
    />
  );
}
