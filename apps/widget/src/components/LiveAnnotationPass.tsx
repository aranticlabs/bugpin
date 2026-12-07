import { FunctionComponent } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import type { LiveMark } from '../capture/live-annotation';
import { adoptStylesheet } from '../lib/adopt-stylesheet';
import { hostShadowRoots } from '../lib/live-annotation-dom';
import { useHostModal } from '../hooks/use-host-modal';
import { useInertBarPresses } from '../hooks/use-inert-bar-presses';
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

// Widget UI is excluded, so it inherits a normal cursor.
const CROSSHAIR_CSS = '*{cursor:crosshair!important}[data-bugpin-exclude]{cursor:auto!important}';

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
  const barRef = useRef<HTMLElement | null>(null);
  const placingRef = useRef(false);
  const isPlacing = useCallback(() => placingRef.current, []);
  const setPlacing = useCallback((placing: boolean) => {
    placingRef.current = placing;
  }, []);
  const cap = Math.max(0, Math.min(maxMarks, PAGE_MARK_LIMITS.maxMarksPerPass));
  const pass = useLiveAnnotationPass({
    apiKey,
    maxMarks: cap,
    initial,
    paused: capturing,
    isPlacing,
    onCancel,
  });
  const { finish, passUrl } = pass;
  // Mark mode needs the pass UI above a host modal dialog, so it opens a modal dialog of its own.
  // Interact mode never does: the page behaves normally, so the host's modal stays usable, and
  // the bar is then reached by position (useInertBarPresses). A suspended pass places no marks
  // and leaves the page usable for going back. In Mark mode the host modal is tracked, so a
  // dialog the host opens or closes during the pass switches the layer as well.
  const picking = pass.mode === 'mark' && !pass.suspended;
  const hostModalOpen = useHostModal(picking && !capturing);
  const layerIsModal = picking && hostModalOpen;
  useInertBarPresses(barRef, layerIsModal, !capturing);

  // A crosshair over the page shows that a click places a mark. It is a stylesheet of its own,
  // so no host element changes, and it is gone in Interact mode and before the capture.
  const crosshair = picking && !isTouch && !capturing;
  useEffect(() => {
    if (!crosshair) return;
    const removers = [document, ...hostShadowRoots()].map((root) =>
      adoptStylesheet(root, CROSSHAIR_CSS)
    );
    return () => removers.forEach((remove) => remove());
  }, [crosshair]);

  const capturingRef = useRef(false);
  const suspendedRef = useRef(pass.suspended);
  suspendedRef.current = pass.suspended;
  /** The options of the last capture, so "Retry at 1x" keeps a link to follow */
  const lastCaptureRef = useRef<LiveAnnotationCaptureOptions>({ reduce: false });
  const capture = useCallback(
    async (options: LiveAnnotationCaptureOptions) => {
      // A suspended pass is on another page than its marks.
      if (capturingRef.current || suspendedRef.current) return;
      const marks = finish();
      if (marks.length === 0) return;
      lastCaptureRef.current = options;
      // Unmounting the pass UI keeps the bar, pins and highlights out of the screenshot.
      capturingRef.current = true;
      setCapturing(true);
      let finished = false;
      try {
        finished = await onCapture(marks, passUrl(), options);
      } catch (error) {
        console.error('[BugPin] Failed to capture the Live annotation pass:', error);
      } finally {
        // A failed capture brings the pass back with every mark.
        if (!finished) {
          capturingRef.current = false;
          setCapturing(false);
        }
      }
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
      modal={layerIsModal}
      onPlacingChange={setPlacing}
      onPlaceMark={pass.placeMark}
      onEditMark={pass.editMark}
      onDraftChange={pass.setDraft}
      onCommitNote={pass.commitEditing}
      onCancelNote={pass.cancelEditing}
      onDeleteMark={pass.removeMark}
    >
      <LiveAnnotationBar
        elementRef={barRef}
        isTouch={isTouch}
        mode={pass.mode}
        touchTool={pass.touchTool}
        markCount={pass.marks.length}
        maxMarks={cap}
        suspended={pass.suspended}
        suspendedPath={pass.suspendedPath}
        hint={pass.hint}
        isLeavingPage={pass.pendingLink !== null}
        confirm={pass.confirm}
        oversizedCapture={oversizedCapture}
        position={barPosition}
        onPositionChange={setBarPosition}
        onModeChange={pass.setMode}
        onTouchToolChange={pass.setTouchTool}
        onUndo={pass.undo}
        onClear={pass.requestClear}
        onDone={() => void capture({ reduce: false })}
        onCancel={pass.requestCancel}
        onConfirm={pass.confirmRow}
        onCaptureFirst={() =>
          void capture({ reduce: false, followHref: pass.pendingLink ?? undefined })
        }
        onStay={() => {
          // A retry after Stay must not follow the link the reporter declined.
          lastCaptureRef.current = { ...lastCaptureRef.current, followHref: undefined };
          pass.closeRow();
        }}
        onRetrySmaller={() => void capture({ ...lastCaptureRef.current, reduce: true })}
        onDismissOversizedCapture={onDismissOversizedCapture}
      />
    </LiveAnnotationLayer>
  );
};
