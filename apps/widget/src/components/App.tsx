import { FunctionComponent, JSX } from 'preact';
import { useState, useEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { WidgetConfig } from '../config.js';
import { WidgetLauncherButton } from './WidgetLauncherButton.js';
import { WidgetDialog, FormData, LIVE_ANNOTATION_TAB } from './WidgetDialog.js';
import { VideoCaptureBar } from './VideoCaptureBar.js';
import type { CaptureBarPosition } from './CaptureBar.js';
import { ScreenshotCaptureBar } from './ScreenshotCaptureBar.js';
import { LiveAnnotationPass, type LiveAnnotationCaptureOptions } from './LiveAnnotationPass.js';
import {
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
  /** Whether the dialog was open when the pass started, so Cancel returns to it */
  fromDialog: boolean;
  /** Most marks the pass may hold, so the report stays within its mark limit */
  maxMarks: number;
}

const BYTES_PER_MB = 1024 * 1024;
/** Starts a Live annotation pass with the dialog closed (the launcher's quick action, BP-38) */
const START_LIVE_ANNOTATION_EVENT = 'bugpin:live-annotation';
const RECORDING_ID_PREFIX = 'recording-';
const MAX_RECOVERIES_PER_RUN = 5;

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
  const [step, setStep] = useState<WidgetStep>('closed');
  const stepRef = useRef<WidgetStep>('closed');
  stepRef.current = step;
  const [submittedWithEmail, setSubmittedWithEmail] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Set synchronously, so a pass cannot start between submit and its re-render */
  const isSubmittingRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const isCapturingRef = useRef(false);
  const [media, setMedia] = useState<CapturedMedia[]>([]);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const [annotatingMediaId, setAnnotatingMediaId] = useState<string | null>(null);
  const [isAnnotationMaximized, setIsAnnotationMaximized] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null);
  // Lifted state for Modal persistence across screenshot capture
  const [activeTab, setActiveTab] = useState('details');
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [livePass, setLivePass] = useState<LivePassStart | null>(null);
  const [formData, setFormData] = useState<FormData>(() => getInitialFormData(config));
  const formDataRef = useRef(formData);
  formDataRef.current = formData;
  const [draftLoaded, setDraftLoaded] = useState(false);
  const draftLoadedRef = useRef(draftLoaded);
  draftLoadedRef.current = draftLoaded;
  const [draftStorageReady, setDraftStorageReady] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showScreenCaptureConsent, setShowScreenCaptureConsent] = useState(false);
  const [reduceImageSize, setReduceImageSize] = useState(false);
  const [oversizedCapture, setOversizedCapture] = useState<{
    sizeMb: number;
    limitMb: number;
  } | null>(null);
  const [oversizedPass, setOversizedPass] = useState<OversizedPass | null>(null);
  const [consentMode, setConsentMode] = useState<ConsentMode>('screenshot');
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

  const handleRecordingExit = async (
    result: RecordingResult | null,
    failed: boolean,
    sessionId?: string
  ) => {
    setStep('form');
    setActiveTab('recording');
    if (!result) return;

    if (result.blob.size === 0) {
      if (!failed) setToast({ message: t('recording.error.empty'), type: 'error' });
      return;
    }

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
    const nextMedia = [...mediaRef.current, item];
    mediaRef.current = nextMedia;
    setMedia(nextMedia);

    if (result.blob.size > config.maxVideoUploadSize) {
      setOversizedRecording({
        id,
        sizeMb: Math.round((result.blob.size / BYTES_PER_MB) * 10) / 10,
        limitMb: Math.round(config.maxVideoUploadSize / BYTES_PER_MB),
      });
    }

    try {
      await draftStorage.save(
        config.apiKey,
        formDataRef.current,
        'recording',
        nextMedia,
        config.reporterEmail
      );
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
    prepare: async () => {
      try {
        await draftStorage.save(config.apiKey, formData, 'recording', media, config.reporterEmail);
        return true;
      } catch (error) {
        console.error('[BugPin] Failed to save draft:', error);
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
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

  const recoveryGenerationRef = useRef(0);
  const recoveryRunningRef = useRef(false);

  const recoverPendingRecordings = useCallback(async () => {
    if (!recordingEnabled || recoveryRunningRef.current) return;
    recoveryRunningRef.current = true;
    const generation = recoveryGenerationRef.current;
    const isCancelled = () => generation !== recoveryGenerationRef.current;

    try {
      for (let attempt = 0; attempt < MAX_RECOVERIES_PER_RUN; attempt += 1) {
        const recovered = await recordingStoreFn.recover(config.apiKey, config.reporterEmail);
        if (!recovered || isCancelled()) return;

        const draft = draftLoadedRef.current
          ? { formData: formDataRef.current, media: mediaRef.current }
          : await draftStorage.load(config.apiKey, config.reporterEmail);
        if (isCancelled()) return;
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
        const existingMedia = mergeDraftMedia(draft?.media ?? [], mediaRef.current);
        const alreadyPresent = existingMedia.some((item) => item.id === recoveredId);
        const nextMedia = alreadyPresent ? existingMedia : [...existingMedia, recoveredItem];
        const nextFormData = draft?.formData
          ? withOfferedPriority(draft.formData, config)
          : getInitialFormData(config);
        formDataRef.current = nextFormData;
        mediaRef.current = nextMedia;
        draftLoadedRef.current = true;
        setFormData(nextFormData);
        setMedia(nextMedia);
        setActiveTab('recording');
        setDraftLoaded(true);
        setHasPendingRecording(stepRef.current === 'closed');

        try {
          await draftStorage.save(
            config.apiKey,
            nextFormData,
            'recording',
            nextMedia,
            config.reporterEmail
          );
        } catch (error) {
          console.error('[BugPin] Failed to save recovered recording:', error);
          if (!isCancelled()) setToast({ message: t('toast.error.draftSave'), type: 'error' });
          return;
        }
        await recordingStoreFn.remove(config.apiKey, recovered.sessionId);
        if (isCancelled()) return;
        if (!alreadyPresent) setToast({ message: t('recording.recovered'), type: 'info' });
      }
    } finally {
      if (!isCancelled()) recoveryRunningRef.current = false;
    }
  }, [config, recordingEnabled, recordingStoreFn]);

  useEffect(() => {
    let cancelled = false;
    setDraftStorageReady(false);

    void (async () => {
      await Promise.all([draftStorage.expireMedia(config.apiKey), recordingStoreFn.expire()]);
      if (cancelled) return;
      setDraftStorageReady(true);
      await recoverPendingRecordings();
    })();

    return () => {
      cancelled = true;
      recoveryGenerationRef.current += 1;
      recoveryRunningRef.current = false;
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

  // Load draft when widget opens
  useEffect(() => {
    if (step === 'form' && draftStorageReady && !draftLoaded) {
      draftStorage.load(config.apiKey, config.reporterEmail).then((draft) => {
        if (draftLoadedRef.current) return;
        if (draft) {
          // Keep media captured while the dialog was closed (BugPin.capture()).
          const nextMedia = mergeDraftMedia(draft.media, mediaRef.current);
          const restoredFormData = withOfferedPriority(draft.formData, config);
          formDataRef.current = restoredFormData;
          mediaRef.current = nextMedia;
          setFormData(restoredFormData);
          // A capture made while the dialog was closed chose the tab that shows its result.
          setActiveTab(
            nextMedia.length > draft.media.length ? activeTabRef.current : draft.activeTab
          );
          setMedia(nextMedia);
        }
        draftLoadedRef.current = true;
        setDraftLoaded(true);
      });
    }
  }, [step, draftLoaded, draftStorageReady, config.apiKey, config.reporterEmail]);

  const handleOpenWidget = useCallback(() => {
    if (isRecordingStep || stepRef.current === 'screenshot' || stepRef.current === 'marking') {
      return;
    }
    setHasPendingRecording(false);
    setStep('form');
    if (draftStorageReady) void recoverPendingRecordings();
  }, [draftStorageReady, isRecordingStep, recoverPendingRecordings]);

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
  const draftSavedForLeavingRef = useRef(false);
  const warnsBeforeUnload = Boolean(hasContent) && step !== 'closed';
  useEffect(() => {
    if (!warnsBeforeUnload) return;
    draftSavedForLeavingRef.current = false;
    const warn = (event: BeforeUnloadEvent) => {
      if (draftSavedForLeavingRef.current) return;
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

  // Request to close - show confirmation if there's content
  const handleRequestClose = useCallback(() => {
    if (hasContent) {
      setShowCloseConfirm(true);
    } else {
      // No content, just close
      resetUserActivity();
      setStep('closed');
      setAnnotatingMediaId(null);
      setDraftLoaded(false);
    }
  }, [hasContent, resetUserActivity]);

  // Close and keep draft
  const handleCloseKeepDraft = useCallback(async () => {
    try {
      await draftStorage.save(config.apiKey, formData, activeTab, media, config.reporterEmail);
      resetUserActivity();
      setShowCloseConfirm(false);
      setStep('closed');
      setAnnotatingMediaId(null);
      setDraftLoaded(false);
    } catch (error) {
      console.error('[BugPin] Failed to save draft:', error);
      setToast({
        message: t('toast.error.draftSave'),
        type: 'error',
      });
    }
  }, [config.apiKey, config.reporterEmail, formData, activeTab, media, resetUserActivity]);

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
    setDraftLoaded(false);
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
      setDraftLoaded(false);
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
      mediaRef.current = [...mediaRef.current, newMedia];
      setMedia((prev) => [...prev, newMedia]);
      return true;
    },
    [config.maxScreenshotSize]
  );

  const runCapture = useCallback(
    async (
      screenCaptureSession: ScreenCaptureSession | null,
      keepBarOnOversize = false
    ): Promise<boolean> => {
      isCapturingRef.current = true;
      setIsCapturing(true);
      // Let the dialog and bar unmount so they are not part of the capture.
      await wait(100);

      let keepOpen = false;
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
        if (!added && keepBarOnOversize) {
          keepOpen = true;
        }
      } catch (error) {
        console.error('[BugPin] Failed to capture screenshot:', error);
        setToast({
          message: t('toast.error.capture'),
          type: 'error',
        });
      }

      isCapturingRef.current = false;
      setIsCapturing(false);
      if (keepOpen) return true;

      setHasPendingRecording(false);
      setActiveTab('media');
      setStep('form');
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
    setStep('form');
  }, [screenshotCaptureBar.cancel]);

  // Listen for external open/close events
  useEffect(() => {
    const handleOpen = () => handleOpenWidget();
    const handleClose = () => {
      // Only Cancel in the marking bar discards a Live annotation pass.
      if (isCapturingRef.current || stepRef.current === 'marking') return;
      if (isRecordingStep) {
        stopRecordingFlow();
        return;
      }
      if (step === 'screenshot') {
        if (screenshotCaptureBar.status === 'capturing') return;
        setOversizedCapture(null);
        screenshotCaptureBar.cancel();
        setStep('form');
      }
      handleRequestClose();
    };

    document.addEventListener('bugpin:open', handleOpen);
    document.addEventListener('bugpin:close', handleClose);

    return () => {
      document.removeEventListener('bugpin:open', handleOpen);
      document.removeEventListener('bugpin:close', handleClose);
    };
  }, [
    handleOpenWidget,
    handleRequestClose,
    isRecordingStep,
    stopRecordingFlow,
    step,
    screenshotCaptureBar.status,
    screenshotCaptureBar.cancel,
  ]);

  const handleCaptureScreenshot = useCallback(async () => {
    if (!config.enableScreenshot) return;

    if (config.useScreenCaptureAPI && !showScreenCaptureConsent && !shouldSkipScreenshotConsent()) {
      setShowScreenCaptureConsent(true);
      return;
    }
    // Reset consent flag before proceeding with actual capture
    setShowScreenCaptureConsent(false);

    setOversizedCapture(null);
    setStep('screenshot');
    await screenshotCaptureBar.open();
  }, [config, showScreenCaptureConsent, screenshotCaptureBar.open]);

  // Captures the page as it is right now (no bar, no countdown) and opens the dialog with
  // the result, so host code or a shortcut can grab open menus and hover states. Always a
  // DOM capture, even in Screen Capture API mode (see runCapture).
  const handleExternalCapture = useCallback((): boolean => {
    const current = stepRef.current;
    if (!config.enableScreenshot || isCapturingRef.current || isSubmitting) return false;
    if (current !== 'closed' && current !== 'form') return false;

    setStep('closed');
    void runCapture(null);
    return true;
  }, [config.enableScreenshot, isSubmitting, runCapture]);

  useEffect(() => {
    const handleCapture = () => void handleExternalCapture();
    document.addEventListener('bugpin:capture', handleCapture);
    return () => document.removeEventListener('bugpin:capture', handleCapture);
  }, [handleExternalCapture]);

  useCaptureShortcut(config.captureShortcut, handleExternalCapture);

  /**
   * The mark cap of the next pass. Passes of a draft that is not loaded yet count as well, since
   * the dialog merges them with the new pass when it opens.
   */
  const nextPassCap = useCallback(async (): Promise<number> => {
    if (draftLoadedRef.current) return nextPassMarkCap(mediaRef.current);
    const draft = await draftStorage.load(config.apiKey, config.reporterEmail);
    return nextPassMarkCap(mergeDraftMedia(draft?.media ?? [], mediaRef.current));
  }, [config.apiKey, config.reporterEmail]);

  const showMarkLimitReached = useCallback(() => {
    setToast({
      message: t('liveAnnotation.limitReached', { max: PAGE_MARK_LIMITS.maxMarksPerReport }),
      type: 'error',
    });
  }, []);

  // A pass that was in progress before a full page load opens again.
  useEffect(() => {
    const stored = liveAnnotationSession.load(config.apiKey);
    if (!stored) return;
    if (!config.enableLiveAnnotation) {
      liveAnnotationSession.clear(config.apiKey);
      return;
    }
    if (stepRef.current !== 'closed') return;
    let cancelled = false;
    void nextPassCap().then((maxMarks) => {
      if (cancelled || stepRef.current !== 'closed') return;
      if (maxMarks <= 0) {
        liveAnnotationSession.clear(config.apiKey);
        showMarkLimitReached();
        return;
      }
      setLivePass({ initial: stored, fromDialog: false, maxMarks });
      setStep('marking');
    });
    return () => {
      cancelled = true;
    };
    // Only a page load resumes a pass, not a later change of the draft.
  }, [config.apiKey, config.enableLiveAnnotation]);

  const startingLivePassRef = useRef(false);
  const handleStartLiveAnnotation = useCallback(async () => {
    // A pass captured during an upload would be lost when the sent report clears the draft.
    if (!config.enableLiveAnnotation || isCapturingRef.current || isSubmittingRef.current) return;
    if (startingLivePassRef.current) return;
    const current = stepRef.current;
    if (current !== 'closed' && current !== 'form') return;
    setOversizedCapture(null);
    startingLivePassRef.current = true;
    let maxMarks: number;
    try {
      maxMarks = await nextPassCap();
    } catch (error) {
      console.error('[BugPin] Failed to load the draft:', error);
      maxMarks = 0;
    } finally {
      startingLivePassRef.current = false;
    }
    if (stepRef.current !== current || isSubmittingRef.current) return;
    if (maxMarks <= 0) {
      showMarkLimitReached();
      return;
    }
    // Keep what the reporter typed if the page reloads during the pass. A draft that cannot be
    // saved keeps the dialog open, so nothing typed is put at risk.
    if (current === 'form' && draftLoadedRef.current) {
      startingLivePassRef.current = true;
      try {
        // Edits made while a save is pending are saved as well before marking starts.
        let saved = null as { formData: FormData; media: CapturedMedia[] } | null;
        while (
          stepRef.current === 'form' &&
          (saved?.formData !== formDataRef.current || saved?.media !== mediaRef.current)
        ) {
          saved = { formData: formDataRef.current, media: mediaRef.current };
          await draftStorage.save(
            config.apiKey,
            saved.formData,
            LIVE_ANNOTATION_TAB,
            saved.media,
            config.reporterEmail
          );
        }
      } catch (error) {
        console.error('[BugPin] Failed to save draft:', error);
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
        return;
      } finally {
        startingLivePassRef.current = false;
      }
      if (stepRef.current !== 'form' || isSubmittingRef.current) return;
    }
    setLivePass({ initial: null, fromDialog: current === 'form', maxMarks });
    setStep('marking');
  }, [
    config.apiKey,
    config.enableLiveAnnotation,
    config.reporterEmail,
    nextPassCap,
    showMarkLimitReached,
  ]);

  // The seam for the launcher's Live annotation quick action (BP-38), which starts a pass with
  // the dialog closed. Like bugpin:capture it is a document event, not a public API method.
  useEffect(() => {
    const handleStart = () => void handleStartLiveAnnotation();
    document.addEventListener(START_LIVE_ANNOTATION_EVENT, handleStart);
    return () => document.removeEventListener(START_LIVE_ANNOTATION_EVENT, handleStart);
  }, [handleStartLiveAnnotation]);

  const handleCancelLiveAnnotation = useCallback(() => {
    liveAnnotationSession.clear(config.apiKey);
    setOversizedCapture(null);
    const fromDialog = livePass?.fromDialog ?? false;
    setLivePass(null);
    if (fromDialog) setActiveTab(LIVE_ANNOTATION_TAB);
    setStep(fromDialog ? 'form' : 'closed');
  }, [config.apiKey, livePass]);

  /** Saves the draft with a captured pass before "Capture first" leaves the page. */
  const saveDraftBeforeLeaving = useCallback(
    async (nextMedia: CapturedMedia[]): Promise<boolean> => {
      try {
        const stored = draftLoadedRef.current
          ? null
          : await draftStorage.load(config.apiKey, config.reporterEmail);
        const draftMedia = stored ? mergeDraftMedia(stored.media, nextMedia) : nextMedia;
        const draftFormData = stored
          ? withOfferedPriority(stored.formData, config)
          : formDataRef.current;
        await draftStorage.save(
          config.apiKey,
          draftFormData,
          LIVE_ANNOTATION_TAB,
          draftMedia,
          config.reporterEmail
        );
        draftSavedForLeavingRef.current = true;
        return true;
      } catch (error) {
        console.error('[BugPin] Failed to save draft:', error);
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
        return false;
      }
    },
    [config]
  );

  const handleCaptureLiveAnnotation = useCallback(
    async (
      marks: LiveMark[],
      passUrl: string,
      { followHref }: LiveAnnotationCaptureOptions
    ): Promise<boolean> => {
      isCapturingRef.current = true;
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
        const nextMedia = [...mediaRef.current, item];
        mediaRef.current = nextMedia;
        setMedia(nextMedia);
        liveAnnotationSession.clear(config.apiKey);
        const leave = followHref ? await saveDraftBeforeLeaving(nextMedia) : false;
        setLivePass(null);
        setHasPendingRecording(false);
        setActiveTab(LIVE_ANNOTATION_TAB);
        setStep('form');
        if (leave && followHref) navigateFn(followHref);
        return true;
      } catch (error) {
        console.error('[BugPin] Failed to capture the Live annotation pass:', error);
        setToast({ message: t('toast.error.capture'), type: 'error' });
        return false;
      } finally {
        isCapturingRef.current = false;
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

  const handleStartRecording = useCallback(() => {
    if (!shouldSkipRecordingConsent()) {
      setConsentMode('recording');
      setShowScreenCaptureConsent(true);
      return;
    }
    void startRecordingFlow();
  }, [startRecordingFlow]);

  const handleConsentConfirm = useCallback(() => {
    if (consentMode === 'recording') {
      setConsentMode('screenshot');
      setShowScreenCaptureConsent(false);
      void startRecordingFlow();
      return;
    }
    handleCaptureScreenshot();
  }, [consentMode, handleCaptureScreenshot, startRecordingFlow]);

  const handleConsentCancel = useCallback(() => {
    setConsentMode('screenshot');
    setShowScreenCaptureConsent(false);
  }, []);

  const handleAddMedia = useCallback((item: CapturedMedia) => {
    setMedia((prev) => [...prev, item]);
  }, []);

  const handleRemoveMedia = useCallback(
    (id: string) => {
      forgetStoredRecordings(mediaRef.current.filter((item) => item.id === id));
      const nextMedia = mediaRef.current.filter((item) => item.id !== id);
      mediaRef.current = nextMedia;
      setMedia(nextMedia);
      setOversizedRecording((current) => (current?.id === id ? null : current));
      setOversizedPass((current) => (current?.id === id ? null : current));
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
      mediaRef.current = nextMedia;
      setMedia(nextMedia);
      setOversizedPass((current) => (current?.id === id ? null : current));
      if (!persist) return;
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
        setMedia((prev) =>
          prev.map((item) => {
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
      isSubmittingRef.current = true;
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
        isSubmittingRef.current = false;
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
          onClick={handleOpenWidget}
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
          showScreenCaptureConsent={showScreenCaptureConsent}
          consentMode={consentMode}
          onConsentConfirm={handleConsentConfirm}
          onConsentCancel={handleConsentCancel}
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
