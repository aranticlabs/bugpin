import { FunctionComponent, JSX } from 'preact';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { WidgetConfig } from '../config.js';
import { WidgetLauncherButton } from './WidgetLauncherButton.js';
import { WidgetDialog, FormData, LIVE_ANNOTATION_TAB } from './WidgetDialog.js';
import { VideoCaptureBar } from './VideoCaptureBar.js';
import type { CaptureBarPosition } from './CaptureBar.js';
import { ScreenshotCaptureBar } from './ScreenshotCaptureBar.js';
import { LiveAnnotationPass, type LiveAnnotationCaptureOptions } from './LiveAnnotationPass.js';
import {
  LauncherConsent,
  shouldSkipRecordingConsent,
  shouldSkipScreenshotConsent,
  type ConsentMode,
} from './ScreenCaptureConsentDialog.js';
import { Toast, ToastType } from './ui';
import { AnnotationCanvas, type EditorAnnotations } from '../annotate/AnnotationCanvas.js';
import { CapturedMedia, type CapturedPageMarks } from './ScreenshotManager.js';
import type { OversizedPass } from './LiveAnnotationPanel.js';
import {
  captureScreenshot,
  captureScreenshotWithArea,
  type ScreenCaptureSession,
} from '../capture/screenshot.js';
import { captureLiveAnnotation, type LiveMark } from '../capture/live-annotation.js';
import { composeMarks, pagePixelRatio, reducedPixelRatios } from '../capture/compose-marks.js';
import { bakePasses } from '../capture/bake-passes.js';
import { isCapturedPass, nextPassMarkCap } from '../lib/live-annotation-passes.js';
import { dataUrlToBlob } from '../lib/data-url.js';
import { loadImageSize } from '../lib/image.js';
import { captureContext, clearUserActivity } from '../capture/context.js';
import { isRecordingSupported, type RecordingResult } from '../capture/recorder.js';
import { submitReport } from '../api/submit.js';
import { createSubmissionId } from '../api/submit-form.js';
import { draftStorage } from '../storage/draft-storage.js';
import { recordingStore } from '../storage/recording-store.js';
import {
  liveAnnotationSession,
  type PersistedLiveAnnotationPass,
} from '../storage/live-annotation-session.js';
import { useEffectiveTheme } from '../hooks/use-effective-theme.js';
import { useScreenRecording, type RecordingDependencies } from '../hooks/use-screen-recording.js';
import {
  CAPTURE_DELAY_OPTIONS,
  useScreenshotCaptureBar,
  type ScreenshotCaptureBarDependencies,
} from '../hooks/use-screenshot-capture-bar.js';
import { useCaptureShortcut } from '../hooks/use-capture-shortcut.js';
import { useLocale } from '../hooks/use-locale.js';
import { getLocale, t } from '../i18n/index.js';
import { cn } from '../lib/utils.js';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';

type WidgetStep =
  'closed' | 'form' | 'annotating' | 'recording' | 'screenshot' | 'marking' | 'success';

interface LivePassStart {
  /** A pass restored from sessionStorage after a full page load */
  initial: PersistedLiveAnnotationPass | null;
  /** Most marks the pass may hold, so the report stays within its mark limit */
  maxMarks: number;
}

const BYTES_PER_MB = 1024 * 1024;
/** Starts a Live annotation pass with the dialog closed (the launcher's quick action, BP-38) */
const START_LIVE_ANNOTATION_EVENT = 'bugpin:live-annotation';
const RECORDING_ID_PREFIX = 'recording-';
const MAX_RECOVERIES_PER_RUN = 5;

/** Event handlers and storage continuations can run before Preact's next render. */
function useImmediateState<T>(initial: T | (() => T)) {
  const [value, update] = useState(initial);
  const ref = useRef(value);
  const set = useCallback((next: T) => {
    ref.current = next;
    update(next);
  }, []);
  return [value, set, ref] as const;
}

/** The report as it was when a draft was saved, so a later edit can be told apart. */
interface SavedReport {
  formData: FormData;
  media: CapturedMedia[];
}

function isSameReport(saved: SavedReport, formData: FormData, media: CapturedMedia[]): boolean {
  const keys = Object.keys(formData) as (keyof FormData)[];
  return (
    keys.length === Object.keys(saved.formData).length &&
    keys.every((key) => formData[key] === saved.formData[key]) &&
    media.length === saved.media.length &&
    media.every((item, index) => item === saved.media[index])
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function followLink(href: string): void {
  window.location.assign(href);
}

function recordingSessionId(item: CapturedMedia): string | null {
  return item.source === 'recording' && item.id.startsWith(RECORDING_ID_PREFIX)
    ? item.id.slice(RECORDING_ID_PREFIX.length)
    : null;
}

function mergeDraftMedia(stored: CapturedMedia[], current: CapturedMedia[]): CapturedMedia[] {
  const ids = new Set(stored.map((item) => item.id));
  return [...stored, ...current.filter((item) => !ids.has(item.id))];
}

function sizeInMb(bytes: number): number {
  return Math.round((bytes / BYTES_PER_MB) * 10) / 10;
}

/** With Live annotation off, a marked screenshot is submitted as a plain one. */
function withoutPageMarks(item: CapturedMedia): CapturedMedia {
  if (!isCapturedPass(item)) return item;
  const plain: CapturedMedia = { ...item };
  delete plain.pageMarks;
  return plain;
}

const INITIAL_FORM_DATA: FormData = {
  title: '',
  description: '',
  priority: 'medium',
  reporterEmail: '',
  reporterName: '',
};

/** A draft saved before the project's priorities changed falls back to the default priority */
function withOfferedPriority(formData: FormData, config: WidgetConfig): FormData {
  return config.dialogPriorities.some((priority) => priority.id === formData.priority)
    ? formData
    : { ...formData, priority: config.dialogDefaultPriority };
}

function getInitialFormData(config: WidgetConfig): FormData {
  return {
    ...INITIAL_FORM_DATA,
    priority: config.dialogDefaultPriority,
    reporterEmail: config.reporterEmail ?? '',
    reporterName: config.reporterName ?? '',
  };
}

// Dialog colors come from the server config; the launcher applies its own colors.
function dialogThemeVars(config: WidgetConfig, theme: 'light' | 'dark'): JSX.CSSProperties {
  return theme === 'dark'
    ? {
        '--button-color': config.dialogDarkButtonColor,
        '--button-text-color': config.dialogDarkTextColor,
        '--button-hover-color': config.dialogDarkButtonHoverColor,
        '--button-hover-text-color': config.dialogDarkTextHoverColor,
        '--background': config.dialogDarkBackgroundColor,
        '--muted': config.dialogDarkSecondaryColor,
        '--input-background': config.dialogDarkInputColor,
        '--foreground': config.dialogDarkForegroundColor,
        '--secondary-button-color': config.dialogDarkSecondaryButtonColor,
        '--secondary-button-text-color': config.dialogDarkSecondaryButtonTextColor,
        '--secondary-button-hover-color': config.dialogDarkSecondaryButtonHoverColor,
        '--secondary-button-hover-text-color': config.dialogDarkSecondaryButtonTextHoverColor,
        '--tab-bar-color': config.dialogDarkTabBarColor,
        '--active-tab-color': config.dialogDarkActiveTabColor,
        '--active-tab-text-color': config.dialogDarkActiveTabTextColor,
        '--tab-text-color': config.dialogDarkTabTextColor,
        '--tab-text-hover-color': config.dialogDarkTabTextHoverColor,
      }
    : {
        '--button-color': config.dialogLightButtonColor,
        '--button-text-color': config.dialogLightTextColor,
        '--button-hover-color': config.dialogLightButtonHoverColor,
        '--button-hover-text-color': config.dialogLightTextHoverColor,
        '--background': config.dialogLightBackgroundColor,
        '--muted': config.dialogLightSecondaryColor,
        '--input-background': config.dialogLightInputColor,
        '--foreground': config.dialogLightForegroundColor,
        '--secondary-button-color': config.dialogLightSecondaryButtonColor,
        '--secondary-button-text-color': config.dialogLightSecondaryButtonTextColor,
        '--secondary-button-hover-color': config.dialogLightSecondaryButtonHoverColor,
        '--secondary-button-hover-text-color': config.dialogLightSecondaryButtonTextHoverColor,
        '--tab-bar-color': config.dialogLightTabBarColor,
        '--active-tab-color': config.dialogLightActiveTabColor,
        '--active-tab-text-color': config.dialogLightActiveTabTextColor,
        '--tab-text-color': config.dialogLightTabTextColor,
        '--tab-text-hover-color': config.dialogLightTabTextHoverColor,
      };
}

type AppDependencies = {
  WidgetDialog: typeof WidgetDialog;
  AnnotationCanvas: typeof AnnotationCanvas;
  captureScreenshot: typeof captureScreenshot;
  captureScreenshotWithArea: typeof captureScreenshotWithArea;
  captureContext: typeof captureContext;
  submitReport: typeof submitReport;
  clearUserActivity: typeof clearUserActivity;
  isRecordingSupported: typeof isRecordingSupported;
  /** Draws the marks of a pass onto its image at submit */
  composeMarks: typeof composeMarks;
  /** Follows a link after "Capture first" saved the pass */
  navigate: (href: string) => void;
} & RecordingDependencies &
  ScreenshotCaptureBarDependencies;

interface AppProps {
  config: WidgetConfig;
  deps?: Partial<AppDependencies>;
}

export const App: FunctionComponent<AppProps> = ({ config, deps }) => {
  const WidgetDialogComponent = deps?.WidgetDialog ?? WidgetDialog;
  const AnnotationCanvasComponent = deps?.AnnotationCanvas ?? AnnotationCanvas;
  const captureScreenshotFn = deps?.captureScreenshot ?? captureScreenshot;
  const captureScreenshotWithAreaFn = deps?.captureScreenshotWithArea ?? captureScreenshotWithArea;
  const captureContextFn = deps?.captureContext ?? captureContext;
  const submitReportFn = deps?.submitReport ?? submitReport;
  const clearUserActivityFn = deps?.clearUserActivity ?? clearUserActivity;
  const isRecordingSupportedFn = deps?.isRecordingSupported ?? isRecordingSupported;
  const recordingStoreFn = deps?.recordingStore ?? recordingStore;
  const navigateFn = deps?.navigate ?? followLink;
  const composeMarksFn = deps?.composeMarks ?? composeMarks;
  useLocale();
  const effectiveTheme = useEffectiveTheme(config.theme);
  const [step, setStep, stepRef] = useImmediateState<WidgetStep>('closed');
  const [launcherKey, setLauncherKey] = useState(0);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const fromLauncher = useRef(false);
  const [pending, setPending, pendingRef] = useImmediateState<ConsentMode | AbortController | null>(
    null
  );
  const consentMode = typeof pending === 'string' ? pending : null;
  const [submittedWithEmail, setSubmittedWithEmail] = useState(false);
  const [isSubmitting, setIsSubmitting, isSubmittingRef] = useImmediateState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isCapturing, setIsCapturing, isCapturingRef] = useImmediateState(false);
  const [media, setMedia, mediaRef] = useImmediateState<CapturedMedia[]>([]);
  const [annotatingMediaId, setAnnotatingMediaId] = useState<string | null>(null);
  const [isAnnotationMaximized, setIsAnnotationMaximized] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null);
  // Lifted state for Modal persistence across screenshot capture
  const [activeTab, setActiveTab, activeTabRef] = useImmediateState('details');
  const resultTab = useRef<string | null>(null);
  const [livePass, setLivePass] = useState<LivePassStart | null>(null);
  const [formData, setFormData, formDataRef] = useImmediateState(() => getInitialFormData(config));
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [reduceImageSize, setReduceImageSize] = useState(false);
  const [oversizedCapture, setOversizedCapture] = useState<{
    sizeMb: number;
    limitMb: number;
  } | null>(null);
  const [oversizedPass, setOversizedPass] = useState<OversizedPass | null>(null);
  const [hasPendingRecording, setHasPendingRecording] = useState(false);
  const [videoCaptureBarPosition, setVideoCaptureBarPosition] = useState<CaptureBarPosition | null>(
    null
  );
  const [oversizedRecording, setOversizedRecording] = useState<{
    id: string;
    sizeMb: number;
    limitMb: number;
  } | null>(null);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const submissionIdRef = useRef<string | null>(null);
  const isRecordingStep = step === 'recording';
  const recordingEnabled = useMemo(
    () => config.enableScreenRecording && isRecordingSupportedFn(),
    [config.enableScreenRecording, isRecordingSupportedFn]
  );

  const canStartCapture = useCallback(() => {
    const current = stepRef.current;
    return (
      (current === 'closed' || current === 'form') &&
      !pendingRef.current &&
      !isCapturingRef.current &&
      !isSubmittingRef.current
    );
  }, []);

  const showCapture = useCallback((tab: string) => {
    fromLauncher.current = false;
    resultTab.current = tab;
    setHasPendingRecording(false);
    setActiveTab(tab);
    setStep('form');
  }, []);

  const cancelCapture = useCallback(() => {
    setStep(fromLauncher.current ? 'closed' : 'form');
  }, []);

  useLayoutEffect(() => {
    if (pending) return;
    if (step === 'closed' && fromLauncher.current) launcherRef.current?.focus();
    if (step === 'closed' || step === 'form') fromLauncher.current = false;
  }, [step, pending]);

  const handleRecordingExit = async (
    result: RecordingResult | null,
    failed: boolean,
    sessionId?: string
  ) => {
    if (!result?.blob.size) {
      if (result && !failed) setToast({ message: t('recording.error.empty'), type: 'error' });
      if (!fromLauncher.current) setActiveTab('recording');
      cancelCapture();
      return;
    }
    showCapture('recording');

    const id = sessionId
      ? `${RECORDING_ID_PREFIX}${sessionId}`
      : `${RECORDING_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const item: CapturedMedia = {
      id,
      blob: result.blob,
      timestamp: result.capturedAt ? new Date(result.capturedAt) : new Date(),
      annotated: false,
      mimeType: result.mimeType,
      width: result.width,
      height: result.height,
      durationMs: result.durationMs,
      recordingQuality: result.recordingQuality,
      source: 'recording',
    };
    const nextMedia = mergeDraftMedia(mediaRef.current, [item]);
    setMedia(nextMedia);

    if (result.blob.size > config.maxVideoUploadSize) {
      setOversizedRecording({
        id,
        sizeMb: Math.round((result.blob.size / BYTES_PER_MB) * 10) / 10,
        limitMb: Math.round(config.maxVideoUploadSize / BYTES_PER_MB),
      });
    }

    try {
      await saveDraft('recording');
    } catch (error) {
      setToast({ message: t('toast.error.draftSave'), type: 'error' });
      throw error;
    }
  };

  const recording = useScreenRecording({
    apiKey: config.apiKey,
    ownerEmail: config.reporterEmail,
    maxDurationMs: config.maxRecordingDurationSeconds * 1000,
    maxVideoSize: config.maxVideoUploadSize,
    quality: config.recordingQuality,
    dependencies: deps,
    prepare: async (active) => {
      try {
        await recoverPendingRecordings();
        if (!active()) return false;
        await restoreDraft();
        if (!active()) return false;
        await saveDraft(fromLauncher.current ? activeTabRef.current : 'recording');
        return true;
      } catch (error) {
        console.error('[BugPin] Failed to save draft:', error);
        if (active()) setToast({ message: t('toast.error.draftSave'), type: 'error' });
        return false;
      }
    },
    onEnter: () => {
      setOversizedRecording(null);
      setStep('recording');
    },
    onExit: handleRecordingExit,
    onNotice: (message, type) => setToast({ message, type }),
  });
  const { start: startRecordingFlow, stop: stopRecordingFlow } = recording;

  const expiry = useRef<Promise<unknown>>(Promise.resolve());
  const draftLoad = useRef<Promise<void> | null>(null);
  const recovery = useRef<Promise<void> | null>(null);
  const unreadMedia = useRef(false);

  const saveDraft = useCallback(
    async (tab: string) => {
      if (unreadMedia.current) {
        // A text-only save must not delete attachments we couldn't read.
        if (!mediaRef.current.length) {
          draftStorage.saveForm(config.apiKey, formDataRef.current, tab, config.reporterEmail);
          return;
        }
        // Retry before writing any new media, including a recovered or completed clip.
        const load = draftLoad.current;
        const request = pendingRef.current;
        const draft = await draftStorage.load(config.apiKey, config.reporterEmail);
        if (
          load !== draftLoad.current ||
          (request instanceof AbortController && request.signal.aborted)
        ) {
          throw new DOMException('Draft save canceled', 'AbortError');
        }
        if (draft?.mediaUnavailable) throw new Error('Draft attachments unavailable');
        setMedia(mergeDraftMedia(draft?.media ?? [], mediaRef.current));
        unreadMedia.current = false;
      }
      await draftStorage.save(
        config.apiKey,
        formDataRef.current,
        tab,
        mediaRef.current,
        config.reporterEmail
      );
    },
    [config.apiKey, config.reporterEmail]
  );

  // Share one load between recovery, the form and captures made with the dialog closed.
  const restoreDraft = useCallback(() => {
    if (draftLoad.current) return draftLoad.current;
    const beforeLoad = formDataRef.current;
    const load = expiry.current
      .then(async () => {
        if (load !== draftLoad.current) return;
        const draft = await draftStorage.load(config.apiKey, config.reporterEmail);
        if (load !== draftLoad.current || !draft) return;
        unreadMedia.current = !!draft.mediaUnavailable;
        if (draft.mediaUnavailable)
          setToast({ message: t('toast.error.draftLoad'), type: 'error' });
        // The reporter can already be typing when an earlier storage read finishes.
        const fields = { ...withOfferedPriority(draft.formData, config) };
        for (const key of Object.keys(INITIAL_FORM_DATA) as (keyof FormData)[]) {
          if (formDataRef.current[key] !== beforeLoad[key]) fields[key] = formDataRef.current[key];
        }
        setFormData(fields);
        setMedia(mergeDraftMedia(draft.media, mediaRef.current));
        setActiveTab(resultTab.current ?? draft.activeTab);
      })
      .catch((error: unknown) => {
        if (load === draftLoad.current) draftLoad.current = null;
        throw error;
      });
    draftLoad.current = load;
    return load;
  }, [config]);

  const recoverPendingRecordings = useCallback(() => {
    if (!recordingEnabled || recovery.current) return recovery.current;
    const run = async () => {
      await expiry.current;
      for (let attempt = 0; attempt < MAX_RECOVERIES_PER_RUN; attempt += 1) {
        if (recovery.current !== task) return;
        const recovered = await recordingStoreFn.recover(config.apiKey, config.reporterEmail);
        if (!recovered || recovery.current !== task) return;
        await restoreDraft();
        if (recovery.current !== task) return;
        const recoveredId = `${RECORDING_ID_PREFIX}${recovered.sessionId}`;
        const recoveredItem: CapturedMedia = {
          id: recoveredId,
          blob: recovered.blob,
          timestamp: new Date(recovered.startedAt),
          annotated: false,
          mimeType: recovered.mimeType,
          durationMs: recovered.durationMs,
          recordingQuality: recovered.recordingQuality,
          width: recovered.width,
          height: recovered.height,
          source: 'recording',
          recovered: true,
        };
        const existing = mediaRef.current;
        const nextMedia = mergeDraftMedia(existing, [recoveredItem]);
        const alreadyPresent = existing.length === nextMedia.length;
        setMedia(nextMedia);
        const tab = resultTab.current ?? 'recording';
        setActiveTab(tab);
        if (stepRef.current === 'closed' || fromLauncher.current) setHasPendingRecording(true);
        await saveDraft(tab);
        await recordingStoreFn.remove(config.apiKey, recovered.sessionId);
        if (!alreadyPresent && recovery.current === task) {
          setToast({ message: t('recording.recovered'), type: 'info' });
        }
      }
    };
    const task = run()
      .catch(() => {
        if (recovery.current === task)
          setToast({ message: t('toast.error.draftSave'), type: 'error' });
      })
      .finally(() => {
        if (recovery.current === task) recovery.current = null;
      });
    recovery.current = task;
    return task;
  }, [config, recordingEnabled, recordingStoreFn, restoreDraft, saveDraft]);

  const resetDraftLoad = useCallback(() => {
    recovery.current = null;
    draftLoad.current = null;
    unreadMedia.current = false;
    resultTab.current = null;
  }, []);

  useLayoutEffect(() => {
    expiry.current = Promise.all([
      draftStorage.expireMedia(config.apiKey),
      recordingStoreFn.expire(),
    ]);
    void recoverPendingRecordings();
    return () => {
      resetDraftLoad();
      if (pendingRef.current instanceof AbortController) pendingRef.current.abort();
    };
  }, [config.apiKey, recordingStoreFn, recoverPendingRecordings]);

  const forgetStoredRecordings = useCallback(
    (items: CapturedMedia[]) => {
      items.forEach((item) => {
        const sessionId = recordingSessionId(item);
        if (sessionId) void recordingStoreFn.remove(config.apiKey, sessionId);
      });
    },
    [config.apiKey, recordingStoreFn]
  );

  useEffect(() => {
    if (step === 'form')
      void restoreDraft().catch(() => {
        setToast({ message: t('toast.error.draftLoad'), type: 'error' });
      });
  }, [step, restoreDraft]);

  // An open during consent or capture preparation would compete with the active request.
  // As with an open bar, the host can close the request first and then open the form.
  const handleOpenWidget = useCallback(() => {
    if (stepRef.current !== 'closed' || !canStartCapture()) return;
    setHasPendingRecording(false);
    setStep('form');
    void recoverPendingRecordings();
  }, [canStartCapture, recoverPendingRecordings]);

  // Check if there's any content in the form
  const hasContent =
    formData.title.trim() ||
    formData.description.trim() ||
    formData.reporterEmail.trim() !== (config.reporterEmail ?? '').trim() ||
    formData.reporterName.trim() !== (config.reporterName ?? '').trim() ||
    media.length > 0;

  // A reload or closed tab discards a report that is still being written, so the browser asks
  // first. A closed widget holds either nothing or a saved draft, and a link followed from a Live
  // annotation pass saves the draft itself before the page goes.
  // The exemption holds only while the report is the one saved: a same-page link keeps the
  // document loaded, and an edit made after that save would otherwise be lost without a warning.
  const draftSavedForLeavingRef = useRef<SavedReport | null>(null);
  const warnsBeforeUnload = Boolean(hasContent) && step !== 'closed';
  useEffect(() => {
    if (!warnsBeforeUnload) return;
    const warn = (event: BeforeUnloadEvent) => {
      const saved = draftSavedForLeavingRef.current;
      if (saved && isSameReport(saved, formDataRef.current, mediaRef.current)) return;
      event.preventDefault();
      // Chrome asks only when a value is set as well.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [warnsBeforeUnload]);

  const resetUserActivity = useCallback(() => {
    clearUserActivityFn();
  }, [clearUserActivityFn]);

  const cancelStart = useCallback(() => {
    if (pendingRef.current instanceof AbortController) pendingRef.current.abort();
    setPending(null);
  }, []);

  // Request to close - show confirmation if there's content
  const handleRequestClose = useCallback(() => {
    cancelStart();
    if (hasContent) {
      setShowCloseConfirm(true);
    } else {
      // No content, just close
      resetUserActivity();
      setStep('closed');
      setAnnotatingMediaId(null);
      resetDraftLoad();
    }
  }, [hasContent, resetUserActivity]);

  // Close and keep draft
  const handleCloseKeepDraft = useCallback(async () => {
    try {
      await restoreDraft().catch((error: unknown) => {
        // Only an explicit Save Draft can replace corrupt JSON. Automatic saves must fail closed.
        if (!(error instanceof SyntaxError)) throw error;
      });
      await saveDraft(activeTabRef.current);
      resetUserActivity();
      setShowCloseConfirm(false);
      setStep('closed');
      setAnnotatingMediaId(null);
      resetDraftLoad();
    } catch (error) {
      console.error('[BugPin] Failed to save draft:', error);
      setToast({
        message: t('toast.error.draftSave'),
        type: 'error',
      });
    }
  }, [restoreDraft, saveDraft, resetUserActivity]);

  // Close and discard draft
  const handleCloseDiscardDraft = useCallback(() => {
    uploadControllerRef.current?.abort();
    resetUserActivity();
    forgetStoredRecordings(mediaRef.current);
    setOversizedRecording(null);
    setOversizedPass(null);
    setMedia([]);
    setActiveTab('details');
    setFormData(getInitialFormData(config));
    draftStorage.clear(config.apiKey);
    submissionIdRef.current = null;
    setShowCloseConfirm(false);
    setStep('closed');
    setAnnotatingMediaId(null);
    resetDraftLoad();
  }, [
    config.apiKey,
    config.reporterEmail,
    config.reporterName,
    forgetStoredRecordings,
    resetUserActivity,
  ]);

  // Direct close (used after successful submission)
  const handleCloseWidget = useCallback(
    (clearDraftData = false) => {
      resetUserActivity();
      if (clearDraftData === true) {
        // Clear state and draft (after successful submission)
        setOversizedRecording(null);
        setOversizedPass(null);
        setMedia([]);
        setActiveTab('details');
        setFormData(getInitialFormData(config));
        draftStorage.clear(config.apiKey);
        submissionIdRef.current = null;
      }
      setShowCloseConfirm(false);
      setStep('closed');
      setAnnotatingMediaId(null);
      resetDraftLoad();
    },
    [config.apiKey, config.reporterEmail, config.reporterName, resetUserActivity]
  );

  const addScreenshot = useCallback(
    async (dataUrl: string): Promise<boolean> => {
      // Reject oversized captures up-front instead of letting the server drop
      // them silently on submit. Surface the failure via an inline banner so the
      // user can reduce the image size or resize the window and retry.
      const blob = dataUrlToBlob(dataUrl);
      if (blob.size > config.maxScreenshotSize) {
        const sizeMb = Math.round((blob.size / (1024 * 1024)) * 10) / 10;
        const limitMb = Math.round(config.maxScreenshotSize / (1024 * 1024));
        setOversizedCapture({ sizeMb, limitMb });
        return false;
      }

      setOversizedCapture(null);
      const size = await loadImageSize(dataUrl);
      const newMedia: CapturedMedia = {
        id: `capture-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        dataUrl,
        timestamp: new Date(),
        annotated: false,
        mimeType: 'image/png',
        ...(size ?? {}),
      };
      setMedia([...mediaRef.current, newMedia]);
      return true;
    },
    [config.maxScreenshotSize]
  );

  const runCapture = useCallback(
    async (
      screenCaptureSession: ScreenCaptureSession | null,
      keepBarOnOversize = false
    ): Promise<boolean> => {
      setIsCapturing(true);
      // Let the dialog and bar unmount so they are not part of the capture.
      await wait(100);

      try {
        // Without an open tab share, capture the DOM: a new share picker would steal focus
        // and close the menus or hover states the user is trying to capture.
        const dataUrl = await captureScreenshotFn({
          method: config.captureMethod,
          useScreenCaptureAPI: screenCaptureSession !== null,
          pixelRatioOverride: reduceImageSize ? 1 : undefined,
          screenCaptureSession,
        });
        const added = await addScreenshot(dataUrl);
        if (!added && keepBarOnOversize) return true;
      } catch (error) {
        console.error('[BugPin] Failed to capture screenshot:', error);
        setToast({
          message: t('toast.error.capture'),
          type: 'error',
        });
        if (fromLauncher.current) {
          cancelCapture();
          return false;
        }
      } finally {
        setIsCapturing(false);
      }

      showCapture('media');
      return false;
    },
    [addScreenshot, captureScreenshotFn, config.captureMethod, reduceImageSize]
  );

  const screenshotCaptureBar = useScreenshotCaptureBar({
    useScreenCaptureAPI: config.useScreenCaptureAPI,
    dependencies: deps,
    capture: (session) => runCapture(session, true),
  });
  const [screenshotCaptureBarPosition, setScreenshotCaptureBarPosition] =
    useState<CaptureBarPosition | null>(null);

  const handleReduceImageSizeChange = useCallback((reduce: boolean) => {
    setReduceImageSize(reduce);
    if (reduce) setOversizedCapture(null);
  }, []);

  const handleScreenshotBarCapture = useCallback(() => {
    setOversizedCapture(null);
    screenshotCaptureBar.capture();
  }, [screenshotCaptureBar.capture]);

  const handleCancelScreenshotCaptureBar = useCallback(() => {
    setOversizedCapture(null);
    screenshotCaptureBar.cancel();
    cancelCapture();
  }, [screenshotCaptureBar.cancel]);

  useEffect(() => {
    const handleClose = () => {
      // Only Cancel in the marking bar discards a Live annotation pass.
      const current = stepRef.current;
      if (isCapturingRef.current || current === 'marking') return;
      if (current === 'recording') return stopRecordingFlow();
      if (current === 'closed') {
        cancelStart();
        if (launcherRef.current?.getAttribute('aria-expanded') === 'true')
          setLauncherKey((key) => key + 1);
        return;
      }
      if (current === 'screenshot') {
        handleCancelScreenshotCaptureBar();
        if (fromLauncher.current) return;
      }
      handleRequestClose();
    };

    document.addEventListener('bugpin:open', handleOpenWidget);
    document.addEventListener('bugpin:close', handleClose);
    return () => {
      document.removeEventListener('bugpin:open', handleOpenWidget);
      document.removeEventListener('bugpin:close', handleClose);
    };
  }, [
    handleOpenWidget,
    handleRequestClose,
    stopRecordingFlow,
    cancelStart,
    handleCancelScreenshotCaptureBar,
  ]);

  // Both entry points must reach the picker within the activation event.
  const beginCapture = useCallback(
    async (mode: ConsentMode) => {
      if (mode === 'screenshot') {
        setPending(null);
        setOversizedCapture(null);
        setStep('screenshot');
        await screenshotCaptureBar.open();
      } else {
        const request = new AbortController();
        setPending(request);
        await startRecordingFlow(request.signal);
        if (!request.signal.aborted) setPending(null);
      }
    },
    [screenshotCaptureBar.open, startRecordingFlow]
  );

  const handleCaptureScreenshot = useCallback(() => {
    if (!config.enableScreenshot || !canStartCapture()) return;
    fromLauncher.current = stepRef.current === 'closed';
    if (config.useScreenCaptureAPI && !shouldSkipScreenshotConsent()) {
      setPending('screenshot');
      return;
    }
    return beginCapture('screenshot');
  }, [config, canStartCapture, beginCapture]);

  const handleStartRecording = useCallback(() => {
    if (!recordingEnabled || !canStartCapture()) return;
    fromLauncher.current = stepRef.current === 'closed';
    if (!shouldSkipRecordingConsent()) {
      setPending('recording');
      return;
    }
    void beginCapture('recording');
  }, [recordingEnabled, canStartCapture, beginCapture]);

  const handleConsentConfirm = useCallback(() => {
    if (typeof pendingRef.current === 'string') void beginCapture(pendingRef.current);
  }, [beginCapture]);

  // Captures the page as it is right now (no bar, no countdown) and opens the dialog with
  // the result, so host code or a shortcut can grab open menus and hover states. Always a
  // DOM capture, even in Screen Capture API mode (see runCapture).
  const handleExternalCapture = useCallback((): boolean => {
    if (!config.enableScreenshot || !canStartCapture()) return false;
    setStep('closed');
    void runCapture(null);
    return true;
  }, [config.enableScreenshot, canStartCapture, runCapture]);

  useEffect(() => {
    const handleCapture = () => void handleExternalCapture();
    document.addEventListener('bugpin:capture', handleCapture);
    return () => document.removeEventListener('bugpin:capture', handleCapture);
  }, [handleExternalCapture]);

  useCaptureShortcut(config.captureShortcut, handleExternalCapture);

  const startLivePass = useCallback(
    async (initial: PersistedLiveAnnotationPass | null) => {
      if (!config.enableLiveAnnotation || !canStartCapture()) return;
      const request = new AbortController();
      setPending(request);
      fromLauncher.current = stepRef.current === 'closed';
      setOversizedCapture(null);
      const interrupted = () => request.signal.aborted || isSubmittingRef.current;
      try {
        await restoreDraft();
        if (interrupted()) return;
        const maxMarks = nextPassMarkCap(mediaRef.current);
        if (maxMarks <= 0) {
          if (initial) liveAnnotationSession.clear(config.apiKey);
          setToast({
            message: t('liveAnnotation.limitReached', { max: PAGE_MARK_LIMITS.maxMarksPerReport }),
            type: 'error',
          });
          return;
        }
        // Include edits made while saving, in case the page reloads during the pass.
        if (!fromLauncher.current) {
          while (!interrupted() && stepRef.current === 'form') {
            const fields = formDataRef.current;
            const items = mediaRef.current;
            await saveDraft(LIVE_ANNOTATION_TAB);
            if (fields === formDataRef.current && items === mediaRef.current) break;
          }
          if (interrupted() || stepRef.current !== 'form') return;
        }
        setLivePass({ initial, maxMarks });
        setStep('marking');
      } catch (error) {
        console.error('[BugPin] Failed to prepare Live annotation:', error);
        if (!interrupted()) setToast({ message: t('toast.error.draftSave'), type: 'error' });
      } finally {
        if (!request.signal.aborted) setPending(null);
      }
    },
    [config, canStartCapture, restoreDraft, saveDraft]
  );

  const handleStartLiveAnnotation = useCallback(() => void startLivePass(null), [startLivePass]);

  useEffect(() => {
    const stored = liveAnnotationSession.load(config.apiKey);
    if (!stored) return;
    if (!config.enableLiveAnnotation) liveAnnotationSession.clear(config.apiKey);
    else if (stepRef.current === 'closed') void startLivePass(stored);
  }, [config.apiKey, config.enableLiveAnnotation]);

  useEffect(() => {
    document.addEventListener(START_LIVE_ANNOTATION_EVENT, handleStartLiveAnnotation);
    return () =>
      document.removeEventListener(START_LIVE_ANNOTATION_EVENT, handleStartLiveAnnotation);
  }, [handleStartLiveAnnotation]);

  const handleCancelLiveAnnotation = useCallback(() => {
    liveAnnotationSession.clear(config.apiKey);
    setOversizedCapture(null);
    setLivePass(null);
    if (!fromLauncher.current) setActiveTab(LIVE_ANNOTATION_TAB);
    cancelCapture();
  }, [config.apiKey, cancelCapture]);

  /** Saves the draft with a captured pass before "Capture first" leaves the page. */
  const saveDraftBeforeLeaving = useCallback(async (): Promise<boolean> => {
    try {
      await recoverPendingRecordings();
      await saveDraft(LIVE_ANNOTATION_TAB);
      draftSavedForLeavingRef.current = { formData: formDataRef.current, media: mediaRef.current };
      return true;
    } catch (error) {
      console.error('[BugPin] Failed to save draft:', error);
      setToast({ message: t('toast.error.draftSave'), type: 'error' });
      return false;
    }
  }, [recoverPendingRecordings, saveDraft]);

  const handleCaptureLiveAnnotation = useCallback(
    async (
      marks: LiveMark[],
      passUrl: string,
      { followHref }: LiveAnnotationCaptureOptions
    ): Promise<boolean> => {
      setIsCapturing(true);
      // Let the bar, pins and highlights unmount so they are not part of the capture.
      await wait(100);
      try {
        const {
          dataUrl: captureUrl,
          pixelRatio,
          pageMarks,
        } = await captureLiveAnnotation(marks, passUrl, { capture: captureScreenshotWithAreaFn });
        let dataUrl = captureUrl;
        // The page may change route while the capture waits for fonts and images. Its image
        // would then show another page than its marks, so the pass stays open instead.
        if (window.location.href !== passUrl) {
          setToast({ message: t('toast.error.capture'), type: 'error' });
          return false;
        }
        let blob = dataUrlToBlob(dataUrl);
        // Too large: the same image at lower resolutions, with the same marks, until one fits.
        const captureRatio = pixelRatio ?? pagePixelRatio(pageMarks.page);
        let imagePixelRatio = captureRatio;
        for (const ratio of reducedPixelRatios(captureRatio)) {
          if (blob.size <= config.maxScreenshotSize) break;
          const scaled = await composeMarksFn({ dataUrl: captureUrl }, [], ratio / captureRatio);
          dataUrl = scaled.dataUrl ?? '';
          blob = dataUrlToBlob(dataUrl);
          imagePixelRatio = ratio;
        }
        if (blob.size > config.maxScreenshotSize) {
          setOversizedCapture({
            sizeMb: Math.round((blob.size / BYTES_PER_MB) * 10) / 10,
            limitMb: Math.round(config.maxScreenshotSize / BYTES_PER_MB),
          });
          return false;
        }
        setOversizedCapture(null);
        const size = await loadImageSize(dataUrl);
        const item: CapturedMedia = {
          id: `capture-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          dataUrl,
          timestamp: new Date(),
          annotated: false,
          mimeType: 'image/png',
          ...(size ?? {}),
          pageMarks,
          imagePixelRatio,
        };
        setMedia([...mediaRef.current, item]);
        liveAnnotationSession.clear(config.apiKey);
        const leave = followHref ? await saveDraftBeforeLeaving() : false;
        setLivePass(null);
        showCapture(LIVE_ANNOTATION_TAB);
        if (leave && followHref) navigateFn(followHref);
        return true;
      } catch (error) {
        console.error('[BugPin] Failed to capture the Live annotation pass:', error);
        setToast({ message: t('toast.error.capture'), type: 'error' });
        return false;
      } finally {
        setIsCapturing(false);
      }
    },
    [
      captureScreenshotWithAreaFn,
      composeMarksFn,
      config.apiKey,
      config.maxScreenshotSize,
      navigateFn,
      saveDraftBeforeLeaving,
    ]
  );

  const handleAddMedia = useCallback((item: CapturedMedia) => {
    setMedia([...mediaRef.current, item]);
  }, []);

  const handleRemoveMedia = useCallback(
    (id: string) => {
      forgetStoredRecordings(mediaRef.current.filter((item) => item.id === id));
      const nextMedia = mediaRef.current.filter((item) => item.id !== id);
      setMedia(nextMedia);
      setOversizedRecording((current) => (current?.id === id ? null : current));
      setOversizedPass((current) => (current?.id === id ? null : current));
      if (unreadMedia.current) return;
      draftStorage.replaceMedia(config.apiKey, nextMedia).catch(() => {
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
      });
    },
    [config.apiKey, forgetStoredRecordings]
  );

  const handleChangePassMarks = useCallback(
    (id: string, pageMarks: CapturedPageMarks, persist: boolean) => {
      const nextMedia = mediaRef.current.map((item) =>
        item.id === id ? { ...item, pageMarks } : item
      );
      setMedia(nextMedia);
      setOversizedPass((current) => (current?.id === id ? null : current));
      if (!persist || unreadMedia.current) return;
      draftStorage.replaceMedia(config.apiKey, nextMedia).catch(() => {
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
      });
    },
    [config.apiKey]
  );

  /**
   * The image each edited screenshot had before its drawings, with the drawings as objects, so
   * that opening the editor again continues the edit instead of drawing over a flattened image.
   * Kept here and not on the media item: the image may show what a blur now hides, and media
   * items are what gets queued and uploaded.
   */
  const editSourcesRef = useRef(
    new Map<string, { source: string; result: string; annotations: EditorAnnotations }>()
  );

  useEffect(() => {
    const ids = new Set(media.map((item) => item.id));
    for (const id of editSourcesRef.current.keys()) {
      if (!ids.has(id)) editSourcesRef.current.delete(id);
    }
  }, [media]);

  const handleAnnotateMedia = useCallback((id: string) => {
    setAnnotatingMediaId(id);
    setIsAnnotationMaximized(false);
    setStep('annotating');
  }, []);

  const handleAnnotationSave = useCallback(
    (annotatedImage: string, annotationData: object) => {
      if (annotatingMediaId) {
        setOversizedPass((current) => (current?.id === annotatingMediaId ? null : current));
        const sources = editSourcesRef.current;
        setMedia(
          mediaRef.current.map((item) => {
            if (item.id !== annotatingMediaId) return item;
            if (item.dataUrl !== undefined) {
              // Unless the image was replaced since the last edit, it is that edit's result.
              const earlier = sources.get(item.id);
              sources.set(item.id, {
                source: earlier?.result === item.dataUrl ? earlier.source : item.dataUrl,
                result: annotatedImage,
                annotations: annotationData as EditorAnnotations,
              });
            }
            return {
              ...item,
              dataUrl: annotatedImage,
              blob: undefined,
              annotated: true,
              annotations: annotationData,
            };
          })
        );
      }
      setAnnotatingMediaId(null);
      setStep('form');
    },
    [annotatingMediaId]
  );

  const handleAnnotationCancel = useCallback(() => {
    setAnnotatingMediaId(null);
    setStep('form');
  }, []);

  const handleSubmit = useCallback(
    async (formData: FormData, mediaItems: CapturedMedia[]) => {
      cancelStart();
      setIsSubmitting(true);
      setUploadProgress(0);
      const controller = new AbortController();
      uploadControllerRef.current = controller;

      try {
        // Capture context
        const metadata = captureContextFn({
          consoleCapture: config.enableConsoleCapture,
          networkCapture: config.enableNetworkCapture,
          storageKeysCapture: config.enableStorageKeysCapture,
          userActivityCapture: config.userActivityCapture === 'automatic',
        });

        const submitted = (
          recordingEnabled ? mediaItems : mediaItems.filter((item) => item.source !== 'recording')
        ).map((item) => (config.enableLiveAnnotation ? item : withoutPageMarks(item)));
        // Bake the marks into copies before the submission is built or queued, so the dialog
        // keeps the clean images if a baked one is too large.
        const baked = await bakePasses(submitted, config.maxScreenshotSize, composeMarksFn);
        // Offline, submitReport queues the report at once, so a Cancel during the bake ends here.
        if (controller.signal.aborted) return;
        if (!baked.ok) {
          setOversizedPass({
            id: submitted[baked.index].id,
            sizeMb: sizeInMb(baked.size),
            limitMb: Math.round(config.maxScreenshotSize / BYTES_PER_MB),
          });
          setActiveTab(LIVE_ANNOTATION_TAB);
          return;
        }
        setOversizedPass(null);

        // Retries of the same report reuse its ID so the server can recognize a repeat.
        submissionIdRef.current ??= createSubmissionId();
        const result = await submitReportFn(
          {
            submissionId: submissionIdRef.current,
            apiKey: config.apiKey,
            serverUrl: config.serverUrl,
            title: formData.title,
            description: formData.description,
            priority: formData.priority,
            reporterEmail: formData.reporterEmail || undefined,
            reporterName: formData.reporterName || undefined,
            locale: getLocale(),
            media: baked.media,
            metadata,
          },
          {
            signal: controller.signal,
            onProgress: setUploadProgress,
          }
        );

        forgetStoredRecordings(mediaItems);

        setToast(
          result?.queued
            ? { message: t('submit.queued'), type: 'info' }
            : { message: t('toast.success.submit'), type: 'success' }
        );

        // Close modal and clear draft
        handleCloseWidget(true);
        if (!result?.queued && config.portalUrl) {
          setSubmittedWithEmail(Boolean(formData.reporterEmail.trim()));
          setToast(null);
          setStep('success');
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }
        console.error('[BugPin] Failed to submit report:', error);
        setToast({
          message: error instanceof Error ? error.message : t('toast.error.submit'),
          type: 'error',
        });
      } finally {
        uploadControllerRef.current = null;
        setUploadProgress(null);
        setIsSubmitting(false);
      }
    },
    [
      config,
      handleCloseWidget,
      captureContextFn,
      composeMarksFn,
      submitReportFn,
      recordingEnabled,
      forgetStoredRecordings,
    ]
  );

  const handleToastClose = useCallback(() => {
    setToast(null);
  }, []);

  const handleCancelSubmit = useCallback(() => {
    uploadControllerRef.current?.abort();
  }, []);

  // A second menu item may still receive a click before the first action re-renders App.
  const launcherAction = (enabled: boolean, action: () => void) =>
    enabled
      ? () => {
          if (stepRef.current === 'closed') action();
        }
      : undefined;

  // Get the media item being annotated
  const annotatingMedia = annotatingMediaId
    ? media.find((item) => item.id === annotatingMediaId)
    : null;
  const earlierEdit = annotatingMedia ? editSourcesRef.current.get(annotatingMedia.id) : undefined;
  // An image replaced since that edit, such as a pass reduced to fit the size limit, starts over.
  const editSource = earlierEdit?.result === annotatingMedia?.dataUrl ? earlierEdit : undefined;

  return (
    <div
      class={cn('bugpin-container', `bugpin-theme-${effectiveTheme}`)}
      style={dialogThemeVars(config, effectiveTheme)}
    >
      {!isRecordingStep && step !== 'screenshot' && step !== 'marking' && (
        <WidgetLauncherButton
          position={config.position}
          buttonText={config.buttonText}
          buttonShape={config.buttonShape}
          buttonIcon={config.buttonIcon}
          buttonIconSize={config.buttonIconSize}
          buttonIconStroke={config.buttonIconStroke}
          buttonOffsetX={config.buttonOffsetX}
          buttonOffsetY={config.buttonOffsetY}
          buttonSizeUnit={config.buttonSizeUnit}
          theme={config.theme}
          lightButtonColor={config.lightButtonColor}
          lightTextColor={config.lightTextColor}
          lightButtonHoverColor={config.lightButtonHoverColor}
          lightTextHoverColor={config.lightTextHoverColor}
          darkButtonColor={config.darkButtonColor}
          darkTextColor={config.darkTextColor}
          darkButtonHoverColor={config.darkButtonHoverColor}
          darkTextHoverColor={config.darkTextHoverColor}
          enableHoverScaleEffect={config.enableHoverScaleEffect}
          tooltipEnabled={config.tooltipEnabled}
          tooltipText={config.tooltipText}
          hasPendingRecording={hasPendingRecording}
          key={launcherKey}
          launcherRef={launcherRef}
          enableQuickActions={
            config.enableQuickActions &&
            step === 'closed' &&
            !pending &&
            !isCapturing &&
            !isSubmitting &&
            recording.status === 'idle'
          }
          onScreenshot={launcherAction(config.enableScreenshot, handleCaptureScreenshot)}
          onLiveAnnotation={launcherAction(config.enableLiveAnnotation, handleStartLiveAnnotation)}
          onRecording={launcherAction(recordingEnabled, handleStartRecording)}
          onClick={handleOpenWidget}
        />
      )}

      {step === 'closed' && consentMode && (
        <LauncherConsent
          mode={consentMode}
          onConfirm={handleConsentConfirm}
          onCancel={cancelStart}
        />
      )}

      {isRecordingStep && (
        <VideoCaptureBar
          isReady={recording.status === 'ready'}
          isCountingDown={recording.status === 'countdown'}
          countdown={recording.countdown}
          elapsedMs={recording.elapsedMs}
          maxDurationMs={config.maxRecordingDurationSeconds * 1000}
          isPaused={recording.isPaused}
          allowMicrophone={config.allowRecordingMicrophone}
          hasMicrophone={recording.hasMicrophone}
          isRequestingMicrophone={recording.isRequestingMicrophone}
          isWholeScreen={recording.isWholeScreen}
          position={videoCaptureBarPosition}
          onPositionChange={setVideoCaptureBarPosition}
          onToggleMicrophone={recording.toggleMicrophone}
          onStart={recording.startCountdown}
          onPause={recording.pause}
          onResume={recording.resume}
          onStop={recording.stop}
          onDiscard={recording.discard}
        />
      )}

      {step === 'screenshot' && screenshotCaptureBar.status !== 'capturing' && (
        <ScreenshotCaptureBar
          isReady={screenshotCaptureBar.status === 'ready'}
          isCountingDown={screenshotCaptureBar.status === 'countdown'}
          countdown={screenshotCaptureBar.countdown}
          delaySeconds={screenshotCaptureBar.delaySeconds}
          delayOptions={CAPTURE_DELAY_OPTIONS}
          reduceImageSize={reduceImageSize}
          oversizedCapture={oversizedCapture}
          position={screenshotCaptureBarPosition}
          onPositionChange={setScreenshotCaptureBarPosition}
          onDelayChange={screenshotCaptureBar.setDelaySeconds}
          onReduceImageSizeChange={handleReduceImageSizeChange}
          onDismissOversizedCapture={() => setOversizedCapture(null)}
          onCapture={handleScreenshotBarCapture}
          onCancel={handleCancelScreenshotCaptureBar}
        />
      )}

      {step === 'marking' && livePass && (
        <LiveAnnotationPass
          apiKey={config.apiKey}
          preferredAttributes={config.liveAnnotationSelectorAttributes}
          maxMarks={livePass.maxMarks}
          initial={livePass.initial}
          oversizedCapture={oversizedCapture}
          onCapture={handleCaptureLiveAnnotation}
          onCancel={handleCancelLiveAnnotation}
          onDismissOversizedCapture={() => setOversizedCapture(null)}
        />
      )}

      {step === 'annotating' && annotatingMedia?.dataUrl !== undefined && (
        <div class="fixed inset-0 z-top bg-black/50 flex items-center justify-center sm:p-5 animate-[fadeIn_0.2s_ease-out]">
          <div
            class={cn(
              'relative w-full h-full min-h-0 bg-background sm:border sm:border-solid sm:border-border sm:rounded shadow-lg overflow-hidden flex flex-col animate-[slideUp_0.2s_ease-out]',
              !isAnnotationMaximized && 'sm:max-w-4xl sm:h-[810px] sm:max-h-full'
            )}
          >
            <AnnotationCanvasComponent
              screenshot={editSource?.source ?? annotatingMedia.dataUrl}
              initial={editSource?.annotations}
              marks={config.enableLiveAnnotation ? annotatingMedia.pageMarks?.marks : undefined}
              isMaximized={isAnnotationMaximized}
              onToggleMaximize={() => setIsAnnotationMaximized((value) => !value)}
              onSave={handleAnnotationSave}
              onCancel={handleAnnotationCancel}
            />
          </div>
        </div>
      )}

      {(step === 'form' || step === 'success') && (
        <WidgetDialogComponent
          hidePoweredBy={config.hidePoweredBy}
          portalUrl={config.portalUrl}
          submitted={step === 'success'}
          submittedWithEmail={submittedWithEmail}
          content={{
            title: config.dialogTitle,
            titlePlaceholder: config.dialogTitlePlaceholder,
            descriptionPlaceholder: config.dialogDescriptionPlaceholder,
            submitButtonText: config.dialogSubmitButtonText,
            showPriority: config.dialogShowPriority,
            priorities: config.dialogPriorities,
          }}
          onClose={step === 'success' ? () => handleCloseWidget() : handleRequestClose}
          onSubmit={handleSubmit}
          onCaptureScreenshot={handleCaptureScreenshot}
          onAnnotateMedia={handleAnnotateMedia}
          media={media}
          onAddMedia={handleAddMedia}
          onRemoveMedia={handleRemoveMedia}
          isSubmitting={isSubmitting}
          uploadProgress={uploadProgress}
          onCancelSubmit={handleCancelSubmit}
          isCapturing={isCapturing}
          enableAnnotation={config.enableAnnotation}
          maxImageSize={config.maxImageUploadSize}
          maxVideoSize={config.maxVideoUploadSize}
          activeTab={activeTab}
          onActiveTabChange={setActiveTab}
          formData={formData}
          onFormDataChange={setFormData}
          showScreenCaptureConsent={!!consentMode}
          consentMode={consentMode ?? 'screenshot'}
          onConsentConfirm={handleConsentConfirm}
          onConsentCancel={cancelStart}
          oversizedCapture={oversizedCapture}
          onDismissOversizedCapture={() => setOversizedCapture(null)}
          recordingEnabled={recordingEnabled}
          isRecordingStarting={recording.status !== 'idle'}
          onStartRecording={handleStartRecording}
          oversizedRecording={oversizedRecording}
          onDismissOversizedRecording={() => setOversizedRecording(null)}
          liveAnnotationEnabled={config.enableLiveAnnotation}
          onStartLiveAnnotation={handleStartLiveAnnotation}
          liveAnnotationMarksLeft={nextPassMarkCap(media)}
          onChangePassMarks={handleChangePassMarks}
          oversizedPass={oversizedPass}
          onDismissOversizedPass={() => setOversizedPass(null)}
        />
      )}

      {/* Close confirmation dialog */}
      {showCloseConfirm && (
        <div class="fixed inset-0 z-top bg-black/50 flex items-center justify-center p-5 animate-[fadeIn_0.2s_ease-out]">
          <div
            class="relative w-full max-w-sm bg-background border border-solid border-border rounded shadow-lg overflow-hidden flex flex-col animate-[slideUp_0.2s_ease-out]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bugpin-confirm-title"
          >
            <div class="p-6">
              <h1 id="bugpin-confirm-title" class="tracking-tight mb-2">
                {t('closeConfirm.title')}
              </h1>
              <p class="text-sm text-muted-foreground mb-6">{t('closeConfirm.body')}</p>
              <div class="flex gap-3">
                <button
                  type="button"
                  onClick={handleCloseDiscardDraft}
                  class="flex-1 px-4 py-2 text-sm font-medium rounded border border-solid border-border bg-secondary-button text-secondary-button-foreground hover:bg-secondary-button-hover hover:text-secondary-button-hover-foreground transition-colors"
                >
                  {t('closeConfirm.discardButton')}
                </button>
                <button
                  type="button"
                  onClick={handleCloseKeepDraft}
                  class="flex-1 px-4 py-2 text-sm font-medium rounded border border-solid border-transparent bg-primary text-primary-foreground hover:bg-primary-hover hover:text-primary-hover-foreground transition-colors"
                >
                  {t('closeConfirm.saveDraftButton')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <Toast
          key={isRecordingStep ? 'recording-toast' : 'toast'}
          message={toast.message}
          type={toast.type}
          topLayer={isRecordingStep}
          onClose={handleToastClose}
        />
      )}
    </div>
  );
};
