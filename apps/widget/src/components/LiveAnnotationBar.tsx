import { FunctionComponent } from 'preact';
import { useEffect, type MutableRef } from 'preact/hooks';
import {
  Check,
  GripVertical,
  Hand,
  Info,
  MousePointerClick,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-preact';
import { visualViewportBox } from '../lib/page-geometry';
import { cn } from '../lib/utils';
import { Alert, Button, Card, Separator, Tooltip } from './ui';
import {
  ACTIVE_TOOL_CLASS,
  CAPTURE_BAR_CLASS,
  CAPTURE_BAR_SHADOW_CLASS,
  CaptureBarButton,
  useCaptureBar,
  useCaptureBarThemeClass,
  type CaptureBarPosition,
} from './CaptureBar';
import { useLocale } from '../hooks/use-locale.js';
import { useVisualViewport } from '../hooks/use-visual-viewport';
import type {
  LiveAnnotationConfirm,
  LiveAnnotationHint,
} from '../hooks/use-live-annotation-pass.js';
import { t } from '../i18n/index.js';
import type {
  LiveAnnotationMode,
  LiveAnnotationTouchTool,
} from '../storage/live-annotation-session.js';

const MODE_SHORTCUT = 'I';
const DONE_SHORTCUT = 'Enter';

interface LiveAnnotationBarProps {
  /** Receives the bar element, so presses on it can be found by position while it is inert */
  elementRef?: MutableRef<HTMLElement | null>;
  isTouch: boolean;
  mode: LiveAnnotationMode;
  touchTool: LiveAnnotationTouchTool;
  markCount: number;
  noteIncomplete: boolean;
  maxMarks: number;
  suspended: boolean;
  suspendedPath: string;
  hint: LiveAnnotationHint | null;
  isLeavingPage: boolean;
  /** An open confirmation row for Clear or Cancel */
  confirm: LiveAnnotationConfirm | null;
  oversizedCapture: { sizeMb: number; limitMb: number } | null;
  position: CaptureBarPosition | null;
  onPositionChange: (position: CaptureBarPosition) => void;
  onModeChange: (mode: LiveAnnotationMode) => void;
  onTouchToolChange: (tool: LiveAnnotationTouchTool) => void;
  onUndo: () => void;
  onClear: () => void;
  onDone: () => void;
  onCancel: () => void;
  /** Confirms the open row: removes every mark, or discards the pass */
  onConfirm: () => void;
  onCaptureFirst: () => void;
  /** Declines the leave-page row: the pass stays on this page */
  onStay: () => void;
  /** Closes the Clear or Cancel row and keeps the marks */
  onCloseRow: () => void;
  onRetry: () => void;
  onDismissOversizedCapture: () => void;
}

interface SegmentProps {
  label: string;
  pressed: boolean;
  shortcut?: string;
  side: 'top' | 'bottom';
  onSelect: () => void;
}

const Segment: FunctionComponent<SegmentProps> = ({
  label,
  pressed,
  shortcut,
  side,
  onSelect,
  children,
}) => (
  <Tooltip content={shortcut ? `${label} (${shortcut})` : label} side={side}>
    <Button
      variant="ghost"
      class={cn('h-8 gap-1.5 px-2.5 text-sm', pressed && ACTIVE_TOOL_CLASS)}
      aria-pressed={pressed}
      onClick={onSelect}
    >
      {children}
      <span>{label}</span>
    </Button>
  </Tooltip>
);

const BarMessage: FunctionComponent<{ tone?: 'info' | 'warning' }> = ({
  tone = 'info',
  children,
}) => (
  <Alert
    role={tone === 'warning' ? 'alert' : 'status'}
    class={cn(
      'flex w-0 min-w-full items-start gap-2 px-3 py-2 text-xs',
      tone === 'warning' && 'border-warning/30 bg-warning/10 text-warning'
    )}
  >
    {tone === 'warning' ? (
      <TriangleAlert class="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    ) : (
      <Info class="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    )}
    <div class="min-w-0 flex-1 leading-relaxed">{children}</div>
  </Alert>
);

interface BarRowProps {
  row: string;
  text: string;
  safeLabel: string;
  actionLabel: string;
  destructive?: boolean;
  onSafe: () => void;
  onAction: () => void;
}

/** A question in the bar with a safe choice first, as for leaving the page or losing marks. */
const BarRow: FunctionComponent<BarRowProps> = ({
  row,
  text,
  safeLabel,
  actionLabel,
  destructive,
  onSafe,
  onAction,
}) => (
  <div
    data-live-annotation-row={row}
    class="flex w-0 min-w-full flex-wrap items-center justify-between gap-2 px-1.5 py-1"
  >
    <span class="text-sm font-medium">{text}</span>
    <div class="flex gap-1.5">
      <Button variant="ghost" class="h-8 px-2.5 text-sm" data-live-annotation-safe onClick={onSafe}>
        {safeLabel}
      </Button>
      <Button
        variant={destructive ? 'destructive' : 'default'}
        class="h-8 px-2.5 text-sm"
        onClick={onAction}
      >
        {actionLabel}
      </Button>
    </div>
  </div>
);

export const LiveAnnotationBar: FunctionComponent<LiveAnnotationBarProps> = ({
  isTouch,
  mode,
  touchTool,
  markCount,
  noteIncomplete,
  maxMarks,
  suspended,
  suspendedPath,
  hint,
  isLeavingPage,
  confirm,
  oversizedCapture,
  position,
  onPositionChange,
  onModeChange,
  onTouchToolChange,
  onUndo,
  onClear,
  onDone,
  onCancel,
  onConfirm,
  onCaptureFirst,
  onStay,
  onCloseRow,
  onRetry,
  onDismissOversizedCapture,
  elementRef,
}) => {
  useLocale();
  const view = useVisualViewport();
  const { barRef, style, positionClass, tooltipSide, handlePointerDown, barHandlers } =
    useCaptureBar(
      position,
      onPositionChange,
      // A frame resize, such as for a phone keyboard, clamps the bar once its new scale is drawn.
      [
        suspended,
        hint,
        isLeavingPage,
        confirm,
        Boolean(oversizedCapture),
        mode,
        touchTool,
        view.width,
        view.height,
        view.scale,
      ],
      false,
      // The bar sits on the screen frame of LiveAnnotationLayer.
      visualViewportBox
    );
  const themeClass = useCaptureBarThemeClass(position);
  const isMarking = mode === 'mark';
  // The safe choice takes focus, so Enter or Space right after Clear or Cancel keeps the marks.
  useEffect(() => {
    if (confirm) barRef.current?.querySelector<HTMLElement>('[data-live-annotation-safe]')?.focus();
  }, [confirm]);
  const selectMark = (tool?: LiveAnnotationTouchTool) => {
    if (tool) onTouchToolChange(tool);
    onModeChange('mark');
  };

  return (
    <Card
      cardRef={(element) => {
        barRef.current = element;
        if (elementRef) elementRef.current = element;
      }}
      data-bugpin-exclude
      data-live-annotation-ui
      data-live-annotation-bar
      role="toolbar"
      aria-label={t('liveAnnotation.bar.label')}
      class={cn(
        CAPTURE_BAR_CLASS,
        // On the screen frame: 100vw is the layout viewport, which a page wider than a phone widens.
        'pointer-events-auto max-w-[calc(100%-16px)]',
        themeClass,
        CAPTURE_BAR_SHADOW_CLASS,
        positionClass
      )}
      style={style}
      {...barHandlers}
    >
      <div class="flex flex-wrap items-center justify-center gap-1.5">
        <div
          data-live-annotation-bar-drag-handle
          class="flex items-center self-stretch px-0.5 text-muted-foreground cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={handlePointerDown}
        >
          <GripVertical class="w-4 h-4" aria-hidden="true" />
        </div>

        <div class="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5">
          <Segment
            label={t('liveAnnotation.bar.interact')}
            pressed={!isMarking}
            shortcut={MODE_SHORTCUT}
            side={tooltipSide}
            onSelect={() => onModeChange('interact')}
          >
            <Hand class="w-4 h-4" aria-hidden="true" />
          </Segment>
          {isTouch ? (
            <>
              <Segment
                label={t('liveAnnotation.bar.element')}
                pressed={isMarking && touchTool === 'element'}
                side={tooltipSide}
                onSelect={() => selectMark('element')}
              />
              <Segment
                label={t('liveAnnotation.bar.box')}
                pressed={isMarking && touchTool === 'box'}
                side={tooltipSide}
                onSelect={() => selectMark('box')}
              />
            </>
          ) : (
            <Segment
              label={t('liveAnnotation.bar.mark')}
              pressed={isMarking}
              shortcut={MODE_SHORTCUT}
              side={tooltipSide}
              onSelect={() => selectMark()}
            >
              <MousePointerClick class="w-4 h-4" aria-hidden="true" />
            </Segment>
          )}
        </div>

        <span data-live-annotation-count class="px-1.5 text-sm text-muted-foreground">
          {t('liveAnnotation.bar.markCount', { count: markCount })}
        </span>

        <CaptureBarButton
          label={t('liveAnnotation.bar.undo')}
          side={tooltipSide}
          variant="ghost"
          disabled={markCount === 0 || suspended}
          onClick={onUndo}
        >
          <Undo2 class="w-4 h-4" />
        </CaptureBarButton>
        <CaptureBarButton
          label={t('liveAnnotation.bar.clear')}
          side={tooltipSide}
          variant="ghost"
          disabled={markCount === 0 || suspended}
          onClick={onClear}
        >
          <Trash2 class="w-4 h-4" />
        </CaptureBarButton>

        <Separator orientation="vertical" class="h-5" />

        <Tooltip
          content={
            // Enter waits behind the oversized message, so the tooltip does not offer it then.
            oversizedCapture
              ? t('liveAnnotation.bar.done')
              : `${t('liveAnnotation.bar.done')} (${DONE_SHORTCUT})`
          }
          side={tooltipSide}
        >
          <Button
            class="h-9 gap-1.5 px-3 text-sm"
            disabled={markCount === 0 || suspended || noteIncomplete}
            onClick={onDone}
          >
            <Check class="w-4 h-4" aria-hidden="true" />
            <span>{t('liveAnnotation.bar.done')}</span>
          </Button>
        </Tooltip>
        <CaptureBarButton
          label={t('liveAnnotation.bar.cancel')}
          side={tooltipSide}
          variant="ghost"
          onClick={onCancel}
        >
          <X class="w-4 h-4" />
        </CaptureBarButton>
      </div>

      {suspended && (
        <BarMessage>
          <p class="text-xs text-inherit">
            {t('liveAnnotation.bar.suspended', { path: suspendedPath })}
          </p>
        </BarMessage>
      )}

      {isLeavingPage && !suspended && (
        <BarRow
          row="leave"
          text={t('liveAnnotation.bar.leavePage')}
          safeLabel={t('liveAnnotation.bar.stay')}
          actionLabel={t('liveAnnotation.bar.captureFirst')}
          onSafe={onStay}
          onAction={onCaptureFirst}
        />
      )}

      {confirm && (
        <BarRow
          row={confirm}
          text={t(
            confirm === 'clear'
              ? 'liveAnnotation.bar.clearConfirm'
              : 'liveAnnotation.bar.discardConfirm',
            { count: markCount }
          )}
          safeLabel={t('liveAnnotation.bar.keepMarks')}
          actionLabel={t(
            confirm === 'clear' ? 'liveAnnotation.bar.removeAll' : 'liveAnnotation.bar.discard'
          )}
          destructive
          onSafe={onCloseRow}
          onAction={onConfirm}
        />
      )}

      {hint && !suspended && (
        <BarMessage>
          <p data-live-annotation-hint={hint} class="text-xs text-inherit">
            {hint === 'markLimit'
              ? t('liveAnnotation.bar.markLimit', { max: maxMarks })
              : t(
                  hint === 'scrollLocked'
                    ? 'liveAnnotation.bar.scrollLocked'
                    : hint === 'interact'
                      ? isTouch
                        ? 'liveAnnotation.bar.interactHintTouch'
                        : 'liveAnnotation.bar.interactHint'
                      : isTouch
                        ? 'liveAnnotation.bar.markHintTouch'
                        : 'liveAnnotation.bar.markHint'
                )}
          </p>
        </BarMessage>
      )}

      {oversizedCapture && (
        <BarMessage tone="warning">
          <p class="text-xs font-medium text-inherit">
            {t('liveAnnotation.bar.tooLarge', {
              size: oversizedCapture.sizeMb,
              limit: oversizedCapture.limitMb,
            })}
          </p>
          <div class="mt-1.5 flex gap-1.5">
            <Button
              class="h-7 px-2.5 text-xs"
              disabled={markCount === 0 || suspended || noteIncomplete}
              onClick={onRetry}
            >
              {t('liveAnnotation.bar.tryAgain')}
            </Button>
            <Button
              variant="ghost"
              class="h-7 px-2.5 text-xs text-inherit"
              onClick={onDismissOversizedCapture}
            >
              {t('aria.close')}
            </Button>
          </div>
        </BarMessage>
      )}
    </Card>
  );
};
