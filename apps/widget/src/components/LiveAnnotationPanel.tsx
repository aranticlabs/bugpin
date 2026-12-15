import { FunctionComponent } from 'preact';
import { useState } from 'preact/hooks';
import { MousePointerClick, Pencil, Trash2, X } from 'lucide-preact';
import { PAGE_MARK_LIMITS, type PageMark } from '@shared/page-marks';
import { Button } from './ui';
import { LiveAnnotationNote } from './LiveAnnotationNote';
import { MediaCaptureFeedback } from './MediaPanelShared';
import { MarkOverlay } from './MarkOverlay';
import type { CapturedPageMarks } from './ScreenshotManager';
import { useLocale } from '../hooks/use-locale.js';
import { useObjectUrl } from '../hooks/use-object-url.js';
import {
  pagePath,
  removeMark,
  setMarkNote,
  type CapturedPass,
} from '../lib/live-annotation-passes.js';
import { t } from '../i18n/index.js';

export interface OversizedPass {
  id: string;
  sizeMb: number;
  limitMb: number;
}

interface LiveAnnotationPanelProps {
  passes: CapturedPass[];
  onStart: () => void;
  disabled?: boolean;
  /** Marks the next pass may hold. Without any left, no pass can start. */
  marksLeft?: number;
  enableAnnotation?: boolean;
  onAnnotate?: (id: string) => void;
  onRemove?: (id: string) => void;
  /** Changes the marks of a pass. `persist` saves them to the draft (not on every keystroke). */
  onChangeMarks?: (id: string, pageMarks: CapturedPageMarks, persist: boolean) => void;
  oversizedPass?: OversizedPass | null;
  onDismissOversizedPass?: () => void;
}

function markTarget(mark: PageMark): string {
  const element = mark.element;
  if (!element) return t('liveAnnotation.pass.box');
  if (element.testAttribute)
    return `${element.testAttribute.name}="${element.testAttribute.value}"`;
  return element.selector || element.tag;
}

const PassThumbnail: FunctionComponent<{ pass: CapturedPass; path: string }> = ({ pass, path }) => {
  const objectUrl = useObjectUrl(pass.blob);
  const source = pass.blob ? objectUrl : pass.dataUrl;
  const [loaded, setLoaded] = useState<{ width: number; height: number } | null>(null);
  const width = loaded?.width ?? pass.width ?? 0;
  const height = loaded?.height ?? pass.height ?? 0;
  return (
    <div class="relative aspect-video bg-gray-800">
      <img
        class="absolute inset-0 w-full h-full object-contain"
        src={source ?? undefined}
        alt={t('liveAnnotation.pass.alt', { path })}
        onLoad={(event) => {
          const image = event.currentTarget;
          if (image.naturalWidth > 0 && image.naturalHeight > 0) {
            setLoaded({ width: image.naturalWidth, height: image.naturalHeight });
          }
        }}
      />
      <MarkOverlay
        class="absolute inset-0 w-full h-full"
        marks={pass.pageMarks.marks}
        width={width}
        height={height}
      />
      {pass.annotated && (
        <span class="absolute top-1.5 left-1.5 px-2 py-0.5 rounded text-2xs font-medium uppercase tracking-wide bg-primary text-primary-foreground">
          {t('screenshot.badge.annotated')}
        </span>
      )}
    </div>
  );
};

const PassCard: FunctionComponent<{
  pass: CapturedPass;
  index: number;
  enableAnnotation: boolean;
  disabled: boolean;
  oversized: OversizedPass | null;
  onAnnotate: (id: string) => void;
  onRemove: (id: string) => void;
  onChangeMarks: (id: string, pageMarks: CapturedPageMarks, persist: boolean) => void;
  onDismissOversized: () => void;
}> = ({
  pass,
  index,
  enableAnnotation,
  disabled,
  oversized,
  onAnnotate,
  onRemove,
  onChangeMarks,
  onDismissOversized,
}) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [draft, setDraft] = useState<{ number: number; text: string } | null>(null);
  const path = pagePath(pass.pageMarks.page.url);
  const deleteMark = (number: number) => {
    const next = removeMark(pass.pageMarks, number);
    if (next) onChangeMarks(pass.id, next, true);
    else setConfirmingDelete(true);
  };

  return (
    <article
      data-live-annotation-pass={pass.id}
      aria-label={t('liveAnnotation.pass.label', { number: index + 1 })}
      class="shrink-0 flex flex-col sm:flex-row rounded overflow-hidden bg-background border border-solid border-border"
    >
      <div class="shrink-0 sm:w-64 flex flex-col border-b sm:border-b-0 sm:border-r border-solid border-border">
        <PassThumbnail pass={pass} path={path} />
        <div class="flex items-center gap-1 px-2 py-1.5 bg-muted border-t border-solid border-border">
          <span
            class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={pass.pageMarks.page.url}
            data-live-annotation-path=""
          >
            {path}
          </span>
          {enableAnnotation && (
            <Button
              variant="ghost"
              size="icon"
              class="w-7 h-7 bg-background hover:bg-foreground/10 text-foreground"
              disabled={disabled}
              onClick={() => onAnnotate(pass.id)}
              title={t('screenshot.action.annotate')}
              aria-label={t('screenshot.action.annotate')}
            >
              <Pencil class="w-4 h-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            class="w-7 h-7 bg-background hover:bg-destructive/10 hover:text-destructive text-foreground"
            disabled={disabled}
            onClick={() => setConfirmingDelete(true)}
            title={t('liveAnnotation.pass.delete')}
            aria-label={t('liveAnnotation.pass.delete')}
          >
            <Trash2 class="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div class="min-w-0 flex-1 flex flex-col gap-2 p-3">
        {confirmingDelete && (
          <div
            role="alertdialog"
            aria-label={t('liveAnnotation.pass.deleteConfirm')}
            class="flex flex-wrap items-center gap-2 px-3 py-2 rounded bg-destructive/10 border border-solid border-destructive/30 text-sm"
          >
            <span class="min-w-0 flex-1 text-destructive">
              {t('liveAnnotation.pass.deleteConfirm')}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => setConfirmingDelete(false)}
            >
              {t('dialog.buttons.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={disabled}
              onClick={() => onRemove(pass.id)}
            >
              {t('liveAnnotation.pass.deleteButton')}
            </Button>
          </div>
        )}
        <MediaCaptureFeedback
          error={null}
          warning={
            oversized
              ? {
                  message: t('screenshot.error.captureTooLarge', {
                    size: oversized.sizeMb,
                    limit: oversized.limitMb,
                  }),
                  hint: t('liveAnnotation.pass.tooLargeHint'),
                }
              : null
          }
          onDismiss={onDismissOversized}
        />
        <ol class="m-0 p-0 list-none flex flex-col gap-2">
          {pass.pageMarks.marks.map((mark) => (
            <li key={mark.number} data-live-annotation-mark={mark.number} class="flex gap-2">
              <span
                class="shrink-0 flex items-center justify-center w-6 h-6 mt-2 rounded-sm bg-primary text-primary-foreground text-xs font-semibold"
                aria-hidden="true"
              >
                {mark.number}
              </span>
              <div class="min-w-0 flex-1 flex flex-col gap-1">
                <LiveAnnotationNote
                  number={mark.number}
                  value={draft?.number === mark.number ? draft.text : (mark.note ?? '')}
                  disabled={disabled}
                  onInput={(event) =>
                    setDraft({ number: mark.number, text: event.currentTarget.value })
                  }
                  onChange={(event) => {
                    const next = setMarkNote(
                      pass.pageMarks,
                      mark.number,
                      event.currentTarget.value
                    );
                    setDraft(null);
                    if (next !== pass.pageMarks) onChangeMarks(pass.id, next, true);
                  }}
                  onBlur={() => setDraft(null)}
                />
                <span class="truncate text-xs text-muted-foreground" title={markTarget(mark)}>
                  {markTarget(mark)}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                class="shrink-0 mt-0.5 hover:bg-destructive/10 hover:text-destructive"
                disabled={disabled}
                onClick={() => deleteMark(mark.number)}
                title={t('liveAnnotation.pass.deleteMark', { number: mark.number })}
                aria-label={t('liveAnnotation.pass.deleteMark', { number: mark.number })}
              >
                <X class="w-4 h-4" />
              </Button>
            </li>
          ))}
        </ol>
      </div>
    </article>
  );
};

const noop = () => undefined;

/** The Live annotation tab: the start button and one card per captured pass. */
export const LiveAnnotationPanel: FunctionComponent<LiveAnnotationPanelProps> = ({
  passes,
  onStart,
  disabled = false,
  marksLeft = PAGE_MARK_LIMITS.maxMarksPerPass,
  enableAnnotation = false,
  onAnnotate = noop,
  onRemove = noop,
  onChangeMarks = noop,
  oversizedPass = null,
  onDismissOversizedPass = noop,
}) => {
  useLocale();
  const limitReached = marksLeft <= 0;
  return (
    <div class="flex-auto min-h-0 overflow-y-auto p-6 flex flex-col gap-4">
      <Button
        class="self-start gap-2"
        disabled={disabled || limitReached}
        onClick={onStart}
        aria-describedby={limitReached ? 'bugpin-live-annotation-limit' : undefined}
      >
        <MousePointerClick class="w-4 h-4" aria-hidden="true" />
        {t('liveAnnotation.start')}
      </Button>
      {limitReached ? (
        <p id="bugpin-live-annotation-limit" class="text-sm text-muted-foreground">
          {t('liveAnnotation.limitReached', { max: PAGE_MARK_LIMITS.maxMarksPerReport })}
        </p>
      ) : (
        <p class="text-sm text-muted-foreground">{t('liveAnnotation.description')}</p>
      )}
      {passes.map((pass, index) => (
        <PassCard
          key={pass.id}
          pass={pass}
          index={index}
          enableAnnotation={enableAnnotation}
          disabled={disabled}
          oversized={oversizedPass?.id === pass.id ? oversizedPass : null}
          onAnnotate={onAnnotate}
          onRemove={onRemove}
          onChangeMarks={onChangeMarks}
          onDismissOversized={onDismissOversizedPass}
        />
      ))}
    </div>
  );
};
