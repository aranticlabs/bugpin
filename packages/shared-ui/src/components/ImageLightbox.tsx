import type { ReactNode } from 'react';
import { Download, ExternalLink, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';

const LIGHTBOX_LINK_CLASS =
  'flex items-center gap-2 rounded-sm text-white transition-colors hover:text-white/70 focus-visible:focus-ring';

export interface ImageLightboxLabels {
  close: string;
  download: string;
  openInNewTab: string;
  /** Alternative text and accessible description of the full size image */
  alt: string;
}

export interface VideoLightboxLabels {
  close: string;
  /** Accessible description of the video */
  description: string;
}

const LIGHTBOX_CONTENT_CLASS =
  'h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] items-center justify-center border-none bg-transparent p-0 shadow-none sm:rounded-none';

function CloseButton({ label }: { label: string }) {
  return (
    <DialogClose
      className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white backdrop-blur-xs transition-colors hover:bg-black/80 hover:text-white/70 focus-visible:focus-ring"
      aria-label={label}
    >
      <X className="size-8" aria-hidden />
    </DialogClose>
  );
}

export interface ImageLightboxImageProps {
  src: string;
  alt: string;
}

function DefaultImage({ src, alt }: ImageLightboxImageProps) {
  return <img src={src} alt={alt} className="max-h-full max-w-full object-contain" />;
}

/**
 * `renderImage` replaces the image element, for example to draw overlays on it, and `aside`
 * adds a panel next to the image (below it on narrow screens). Both are optional and generic.
 */
export function ImageLightbox({
  image,
  onClose,
  labels,
  renderImage = DefaultImage,
  aside,
}: {
  image: { url: string; filename: string } | null;
  onClose: () => void;
  labels: ImageLightboxLabels;
  renderImage?: (props: ImageLightboxImageProps) => ReactNode;
  aside?: ReactNode;
}) {
  const hasAside = Boolean(aside);
  return (
    <Dialog open={image !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          LIGHTBOX_CONTENT_CLASS,
          hasAside && 'w-full items-stretch justify-start gap-4 lg:flex-row'
        )}
      >
        {image && (
          <>
            <DialogTitle className="sr-only">{image.filename}</DialogTitle>
            <DialogDescription className="sr-only">{labels.alt}</DialogDescription>
            <div
              className={cn(
                'relative flex min-h-0 items-center justify-center',
                hasAside ? 'h-[60dvh] shrink-0 lg:h-full lg:min-w-0 lg:flex-1' : 'size-full'
              )}
            >
              {renderImage({ src: image.url, alt: labels.alt })}
              <CloseButton label={labels.close} />
              <div className="absolute bottom-2 right-2 flex items-center gap-4 rounded-md bg-black/60 px-3 py-2 backdrop-blur-xs transition-colors hover:bg-black/80">
                <a href={image.url} download={image.filename} className={LIGHTBOX_LINK_CLASS}>
                  <Download className="size-5" aria-hidden />
                  {labels.download}
                </a>
                <a
                  href={image.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LIGHTBOX_LINK_CLASS}
                >
                  <ExternalLink className="size-5" aria-hidden />
                  {labels.openInNewTab}
                </a>
              </div>
            </div>
            {aside}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function VideoLightbox({
  video,
  onClose,
  labels,
}: {
  video: { url: string; filename: string } | null;
  onClose: () => void;
  labels: VideoLightboxLabels;
}) {
  return (
    <Dialog open={video !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className={LIGHTBOX_CONTENT_CLASS}>
        {video && (
          <>
            <DialogTitle className="sr-only">{video.filename}</DialogTitle>
            <DialogDescription className="sr-only">{labels.description}</DialogDescription>
            <video src={video.url} controls autoPlay className="max-h-full max-w-full" />
            <CloseButton label={labels.close} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
