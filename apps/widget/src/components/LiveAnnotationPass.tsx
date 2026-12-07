import { FunctionComponent } from 'preact';
import { useCallback, useState } from 'preact/hooks';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import type { LiveMark } from '../capture/live-annotation';
import { useLiveAnnotationPass } from '../hooks/use-live-annotation-pass';
import type { PersistedLiveAnnotationPass } from '../storage/live-annotation-session';
import type { CaptureBarPosition } from './CaptureBar';
import { LiveAnnotationBar } from './LiveAnnotationBar';
import { LiveAnnotationLayer } from './LiveAnnotationLayer';

export interface LiveAnnotationCaptureOptions {
  /** Capture at 1x after the full-size capture exceeded the screenshot size limit */
  reduce: boolean;
  /** "Capture first" in the link guard: the URL to follow once the capture is saved */
  followHref?: string;
}

interface LiveAnnotationPassProps {
  apiKey: string;
  preferredAttributes: readonly string[];
  /** Most marks this pass may hold. Defaults to the per-pass limit. */
  maxMarks?: number;
  initial: PersistedLiveAnnotationPass | null;
  oversizedCapture: { sizeMb: number; limitMb: number } | null;
  /** Captures the pass. Resolves true when the pass is finished and false to keep it open. */
  onCapture: (
    marks: LiveMark[],
    passUrl: string,
    options: LiveAnnotationCaptureOptions
  ) => Promise<boolean>;
  onCancel: () => void;
  onDismissOversizedCapture: () => void;
}

function isCoarsePointer(): boolean {
  try {
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    return false;
  }
}

/** A Live annotation pass: the marking bar and the mark layer on top of the live page. */
export const LiveAnnotationPass: FunctionComponent<LiveAnnotationPassProps> = ({
  apiKey,
  preferredAttributes,
  maxMarks = PAGE_MARK_LIMITS.maxMarksPerPass,
  initial,
  oversizedCapture,
  onCapture,
  onCancel,
  onDismissOversizedCapture,
}) => {
  const [capturing, setCapturing] = useState(false);
  const [isTouch] = useState(isCoarsePointer);
  const [barPosition, setBarPosition] = useState<CaptureBarPosition | null>(null);
  const cap = Math.max(0, Math.min(maxMarks, PAGE_MARK_LIMITS.maxMarksPerPass));
  const pass = useLiveAnnotationPass({
    apiKey,
    maxMarks: cap,
    initial,
    paused: capturing,
    onCancel,
  });
  const { finish, passUrl } = pass;

  const capture = useCallback(
    async (options: LiveAnnotationCaptureOptions) => {
      const marks = finish();
      if (marks.length === 0) return;
      // Unmounting the pass UI keeps the bar, pins and highlights out of the screenshot.
      setCapturing(true);
      const finished = await onCapture(marks, passUrl(), options);
      if (!finished) setCapturing(false);
    },
    [finish, onCapture, passUrl]
  );

  if (capturing) return null;

  return (
    <LiveAnnotationLayer
      marks={pass.marks}
      marksHidden={pass.suspended}
      mode={pass.mode}
      touchTool={pass.touchTool}
      isTouch={isTouch}
      preferredAttributes={preferredAttributes}
      editing={pass.editing}
      onPlaceMark={pass.placeMark}
      onEditMark={pass.editMark}
      onDraftChange={pass.setDraft}
      onCommitNote={pass.commitEditing}
      onCancelNote={pass.cancelEditing}
      onDeleteMark={pass.removeMark}
    >
      <LiveAnnotationBar
        isTouch={isTouch}
        mode={pass.mode}
        touchTool={pass.touchTool}
        markCount={pass.marks.length}
        maxMarks={cap}
        suspended={pass.suspended}
        suspendedPath={pass.suspendedPath}
        hint={pass.hint}
        isLeavingPage={pass.pendingLink !== null}
        oversizedCapture={oversizedCapture}
        position={barPosition}
        onPositionChange={setBarPosition}
        onModeChange={pass.setMode}
        onTouchToolChange={pass.setTouchTool}
        onUndo={pass.undo}
        onClear={pass.clear}
        onDone={() => void capture({ reduce: false })}
        onCancel={onCancel}
        onCaptureFirst={() =>
          void capture({ reduce: false, followHref: pass.pendingLink ?? undefined })
        }
        onStay={pass.stayOnPage}
        onRetrySmaller={() => void capture({ reduce: true })}
        onDismissOversizedCapture={onDismissOversizedCapture}
      />
    </LiveAnnotationLayer>
  );
};
