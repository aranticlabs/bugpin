import { FunctionComponent, JSX } from 'preact';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'preact/hooks';
import { categoryFormText } from '@shared/category-form-text';
import {
  availableCaptureItems,
  isCompactRating,
  launcherFormDisplay,
  launcherSide,
  type LauncherCaptureItem,
} from '@shared/launcher-forms';
import type { WidgetPurpose } from '@shared/widget-profiles';
import { useLocale } from '../hooks/use-locale';
import { isRating } from '@shared/ratings';
import type { CategoryItem } from '@shared/categories';
import { useInvitations } from '../hooks/use-invitations';
import { InvitationCard } from './InvitationCard';
import { CategoryChooser } from './CategoryChooser';
import {
  categoryInput,
  completed,
  submissionSuccess,
  configureDiagnostics,
  privateMedia,
  publicForms,
  type Entry,
} from '../lib/category-form';
import {
  saveRecovery,
  nextRecovery,
  removeBufferedReport,
  type PendingReport,
} from '../storage/report-buffer';
import { normalizeConfig, purposeConfig, WidgetConfig } from '../config.js';
import {
  LauncherMenuIcon,
  launcherMenuItems,
  WidgetLauncherButton,
} from './WidgetLauncherButton.js';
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
import { CategoryChangedError, fetchWidgetConfig, submitReport } from '../api/submit.js';
import { createSubmissionId } from '../api/submit-form.js';
import { draftStorage } from '../storage/draft-storage.js';
import { getPendingSessionId, recordingStore } from '../storage/recording-store.js';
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
import { t } from '../i18n/index.js';
import { cn } from '../lib/utils.js';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';

interface Intent {
  purpose?: WidgetPurpose;
  action: 'open' | 'capture' | LauncherCaptureItem;
  detail?: Entry;
}

type WidgetStep =
  'closed' | 'form' | 'annotating' | 'recording' | 'screenshot' | 'marking' | 'success';

interface LivePassStart {
  /** A pass restored from sessionStorage after a full page load */
  initial: PersistedLiveAnnotationPass | null;
  /** Most marks the pass may hold, so the report stays within its mark limit */
  maxMarks: number;
}

const BYTES_PER_MB = 1024 * 1024;
/** Starts a Live annotation pass with the dialog closed */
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
  const prefix = theme === 'dark' ? 'Dark' : 'Light';
  return {
    '--button-color': config[`dialog${prefix}ButtonColor`],
    '--button-text-color': config[`dialog${prefix}TextColor`],
    '--button-hover-color': config[`dialog${prefix}ButtonHoverColor`],
    '--button-hover-text-color': config[`dialog${prefix}TextHoverColor`],
    '--background': config[`dialog${prefix}BackgroundColor`],
    '--muted': config[`dialog${prefix}SecondaryColor`],
    '--input-background': config[`dialog${prefix}InputColor`],
    '--foreground': config[`dialog${prefix}ForegroundColor`],
    '--secondary-button-color': config[`dialog${prefix}SecondaryButtonColor`],
    '--secondary-button-text-color': config[`dialog${prefix}SecondaryButtonTextColor`],
    '--secondary-button-hover-color': config[`dialog${prefix}SecondaryButtonHoverColor`],
    '--secondary-button-hover-text-color': config[`dialog${prefix}SecondaryButtonTextHoverColor`],
    '--tab-bar-color': config[`dialog${prefix}TabBarColor`],
    '--active-tab-color': config[`dialog${prefix}ActiveTabColor`],
    '--active-tab-text-color': config[`dialog${prefix}ActiveTabTextColor`],
    '--tab-text-color': config[`dialog${prefix}TabTextColor`],
    '--tab-text-hover-color': config[`dialog${prefix}TabTextHoverColor`],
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

export const App: FunctionComponent<AppProps> = ({ config: initialConfig, deps }) => {
  const [refreshed, setRefreshed] = useState<WidgetConfig>();
  const root = refreshed ?? initialConfig;
  const { profile } = root;
  const reports = useMemo(() => purposeConfig(root, 'reports'), [root]);
  const feedback = useMemo(() => purposeConfig(root, 'feedback'), [root]);
  const dual = !!(profile?.reports && profile.feedback);
  const mobileLauncher = profile && 'mobileLauncher' in profile && profile.mobileLauncher;
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  useLayoutEffect(() => {
    if (!mobileLauncher) return;
    const resize = () => setNarrow(window.innerWidth < 768);
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [mobileLauncher]);
  const mobile = narrow && mobileLauncher;
  const combined = !!(profile?.combinedLauncher || mobile);
  const [intent, setIntent, intentRef] = useImmediateState<Intent | null>(null);
  const [purpose, setPurpose] = useState<WidgetPurpose>();
  const [menu, setMenu] = useState<WidgetPurpose>();
  useLayoutEffect(() => setMenu(undefined), [combined]);
  const single = dual || !profile ? undefined : profile.reports ? 'reports' : 'feedback';
  const config = (purpose ?? menu ?? single) === 'feedback' ? feedback : reports;
  const storageKey = profile ? JSON.stringify([root.apiKey, config.purpose]) : root.apiKey;
  // A form picked from the drawer menu replaces the menu in the same drawer, so it doesn't slide in again.
  const drawerHandoff = useRef(false);
  const locale = useLocale();
  const suspended = useRef(false);
  const setDiagnosticsPurpose = useCallback(
    (target?: WidgetPurpose) => {
      if (target === 'feedback') {
        suspended.current = configureDiagnostics(root, target) || !!profile || suspended.current;
      } else if (suspended.current) {
        suspended.current = false;
        configureDiagnostics(root);
      }
    },
    [root]
  );
  const [changed, setChanged] = useState(false);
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

  const [step, setStep, stepRef] = useImmediateState<WidgetStep>('closed');
  const [launcherKey, setLauncherKey] = useState(0);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const secondRef = useRef<HTMLButtonElement>(null);
  const initiator = useRef<typeof launcherRef>();
  const fromLauncher = useRef(false);
  const [pending, setPending, pendingRef] = useImmediateState<ConsentMode | AbortController | null>(
    null
  );
  const consentMode = typeof pending === 'string' ? pending : null;
  const [submittedMessage, setSubmittedMessage] = useState<string>();
  const [submittedWithEmail, setSubmittedWithEmail] = useState(false);
  const [isSubmitting, setIsSubmitting, isSubmittingRef] = useImmediateState(false);
  const [inline, setInline, inlineRef] = useImmediateState(false);
  const [manualRating, setManualRating, manualRatingRef] = useImmediateState<
    CategoryItem | undefined
  >(undefined);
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
  const categories = useMemo(() => publicForms(config), [config]);
  const captureCategories = useMemo(() => publicForms(config, true), [config]);
  const [choosing, setChoosing, choosingRef] = useImmediateState<CategoryItem[] | null>(null);
  const [rejected, setRejected, rejectedRef] = useImmediateState<PendingReport | undefined>(
    undefined
  );
  const selected = categories?.find((c) => c.id === formData.categoryId);
  const draftKey = useRef(storageKey);
  const entry = useRef<Entry>();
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

  const selectCategory = useCallback(
    (category: CategoryItem) => {
      setDiagnosticsPurpose(category.destination);
      const previous = formDataRef.current;
      const same = previous.categoryId === category.id;
      setFormData({
        ...previous,
        categoryId: category.id,
        expectedDestination: category.destination,
        invitation: same ? previous.invitation : undefined,
      });
      if (!category.diagnostics) setMedia(privateMedia(mediaRef.current));
      setChoosing(null);
      setChanged(false);
    },
    [setDiagnosticsPurpose]
  );

  const canStartCapture = useCallback((sendingRating = false) => {
    const current = stepRef.current;
    return (
      (current === 'closed' || current === 'form') &&
      !pendingRef.current &&
      !inlineRef.current &&
      (!manualRatingRef.current || sendingRating) &&
      !isCapturingRef.current &&
      !isSubmittingRef.current
    );
  }, []);

  const allowCapture = useCallback(() => {
    if (stepRef.current === 'closed') return captureCategories?.length !== 0;
    return (
      !choosingRef.current &&
      (!categories || captureCategories?.some((c) => c.id === formDataRef.current.categoryId))
    );
  }, [categories, captureCategories]);

  const showCapture = useCallback(
    (tab: string) => {
      if (captureCategories && (fromLauncher.current || stepRef.current === 'closed')) {
        entry.current = {};
        if (
          captureCategories.length === 1 &&
          (!formDataRef.current.categoryId ||
            (formDataRef.current.categoryId === captureCategories[0].id &&
              formDataRef.current.expectedDestination === captureCategories[0].destination))
        )
          selectCategory(captureCategories[0]);
        else setChoosing(captureCategories);
      }
      fromLauncher.current = false;
      resultTab.current = tab;
      setHasPendingRecording(false);
      setActiveTab(tab);
      setStep('form');
    },
    [captureCategories, selectCategory]
  );

  const cancelCapture = useCallback(() => {
    setStep(fromLauncher.current ? 'closed' : 'form');
  }, []);

  useLayoutEffect(() => {
    if (step !== 'form') drawerHandoff.current = false;
  }, [step]);

  useLayoutEffect(() => {
    if (pending) return;
    if (step === 'closed' && fromLauncher.current)
      (initiator.current?.current ?? launcherRef.current)?.focus();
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
    apiKey: storageKey,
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

  const draftMedia = useCallback(
    (items: CapturedMedia[]) => {
      if (
        (!categories && !config.configUnavailable) ||
        (!fromLauncher.current &&
          !choosingRef.current &&
          categories?.some((c) => c.id === formDataRef.current.categoryId && c.diagnostics))
      )
        return items;
      return privateMedia(items);
    },
    [categories, config.configUnavailable]
  );

  const saveDraft = useCallback(
    async (tab: string) => {
      const fields = {
        ...formDataRef.current,
        expectedDestination: config.purpose ?? formDataRef.current.expectedDestination,
        submissionId: submissionIdRef.current ?? formDataRef.current.submissionId,
      };
      const rejected = rejectedRef.current;
      if (rejected) {
        if (Date.now() >= (rejected.recoverUntil ?? 0)) throw new Error('Recovery expired');
        const {
          title,
          description,
          reporterEmail,
          reporterName,
          priority,
          categoryId,
          expectedDestination,
          rating,
          invitation,
        } = fields;
        await saveRecovery({
          ...rejected,
          title,
          description,
          reporterEmail,
          reporterName,
          priority,
          categoryId,
          expectedDestination,
          rating,
          invitationId: invitation?.invitationId,
          invitationQuestion: invitation?.invitationQuestion,
          media: privateMedia(mediaRef.current).map((item) => ({
            ...item,
            baked: item.baked ?? false,
          })),
        });
        return;
      }
      if (unreadMedia.current) {
        // A text-only save must not delete attachments we couldn't read.
        if (!mediaRef.current.length) {
          draftStorage.saveForm(draftKey.current, fields, tab, config.reporterEmail);
          return;
        }
        // Retry before writing any new media, including a recovered or completed clip.
        const load = draftLoad.current;
        const request = pendingRef.current;
        const draft = await draftStorage.load(draftKey.current, config.reporterEmail);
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
        draftKey.current,
        fields,
        tab,
        draftMedia(mediaRef.current),
        config.reporterEmail
      );
    },
    [config.apiKey, config.reporterEmail, draftMedia]
  );

  // Share one load between recovery, the form and captures made with the dialog closed.
  const restoreDraft = useCallback(() => {
    if (draftLoad.current) return draftLoad.current;
    const beforeLoad = formDataRef.current;
    const load = expiry.current
      .then(async () => {
        if (load !== draftLoad.current) return;
        const requested = entry.current;
        const suffix = requested?.category ? ':' + requested.category : '';
        draftKey.current = storageKey + suffix;
        const keys = [storageKey];
        if (profile && !requested?.invitation) keys.push(config.apiKey);
        let draft: Awaited<ReturnType<typeof draftStorage.load>> = null;
        for (const key of keys) {
          draft = await draftStorage.load(key + suffix, config.reporterEmail);
          if (load !== draftLoad.current) return;
          let source = key + suffix;
          if (!draft && suffix && !requested?.invitation) {
            draft = await draftStorage.load(key, config.reporterEmail);
            if (load !== draftLoad.current) return;
            if (draft?.formData.categoryId !== requested?.category) {
              draft = null;
              continue;
            }
            source = key;
          }
          if (draft) {
            if (profile && draft.formData.expectedDestination !== config.purpose) return;
            draftKey.current = source;
            break;
          }
        }
        if (!draft) return;
        if (draft.formData.expectedDestination === 'feedback') setDiagnosticsPurpose('feedback');
        unreadMedia.current = !!draft.mediaUnavailable;
        if (draft.mediaUnavailable)
          setToast({ message: t('toast.error.draftLoad'), type: 'error' });
        // The reporter can already be typing when an earlier storage read finishes.
        const fields = { ...withOfferedPriority(draft.formData, config) };
        if (profile && fields.categoryId && !categories?.some((c) => c.id === fields.categoryId)) {
          setChoosing(categories ?? []);
          setChanged(true);
        }
        if (categories) {
          const chosen = formDataRef.current;
          if (requested?.invitation) {
            fields.invitation = requested.invitation;
            fields.rating = requested.rating ?? fields.rating;
          }
          if (chosen.categoryId && !choosingRef.current) {
            if (
              fields.categoryId &&
              (fields.categoryId !== chosen.categoryId ||
                fields.expectedDestination !== chosen.expectedDestination)
            ) {
              setChoosing(resultTab.current ? (captureCategories ?? categories) : categories);
            } else {
              fields.categoryId = chosen.categoryId;
              fields.expectedDestination = chosen.expectedDestination;
            }
          }
        }
        submissionIdRef.current = fields.submissionId ?? null;
        for (const key of Object.keys(INITIAL_FORM_DATA) as (keyof FormData)[]) {
          if (formDataRef.current[key] !== beforeLoad[key])
            Object.assign(fields, { [key]: formDataRef.current[key] });
        }
        if (formDataRef.current.rating !== beforeLoad.rating)
          fields.rating = formDataRef.current.rating;
        setFormData(fields);
        // Before selection the persisted copy omits context. Keep the current pass in memory.
        const awaitingChoice =
          (choosingRef.current || fromLauncher.current || !fields.categoryId) &&
          captureCategories?.some((item) => item.diagnostics);
        setMedia(
          awaitingChoice
            ? mergeDraftMedia(mediaRef.current, draft.media)
            : draftMedia(mergeDraftMedia(draft.media, mediaRef.current))
        );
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
    if (!recordingEnabled || recovery.current || (profile && !allowCapture()))
      return recovery.current;
    const run = async () => {
      await expiry.current;
      for (let attempt = 0; attempt < MAX_RECOVERIES_PER_RUN; attempt += 1) {
        if (recovery.current !== task) return;
        const recovered = await recordingStoreFn.recover(storageKey, config.reporterEmail);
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
        await recordingStoreFn.remove(storageKey, recovered.sessionId);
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
  }, [config, recordingEnabled, recordingStoreFn, restoreDraft, saveDraft, allowCapture]);

  const resetDraftLoad = useCallback(() => {
    recovery.current = null;
    draftLoad.current = null;
    unreadMedia.current = false;
    resultTab.current = null;
    if (profile || rejectedRef.current || (categories && entry.current?.category)) {
      setOversizedRecording(null);
      setOversizedCapture(null);
      setOversizedPass(null);
      setFormData(getInitialFormData(config));
      setActiveTab('details');
      setMedia([]);
      submissionIdRef.current = null;
    }
    entry.current = undefined;
    draftKey.current = storageKey;
    setChoosing(null);
    setRejected(undefined);
    setChanged(false);
  }, [config, categories]);

  useLayoutEffect(() => {
    expiry.current = Promise.all([
      draftStorage.expireMedia(storageKey),
      profile && draftStorage.expireMedia(root.apiKey),
      recordingStoreFn.expire(),
    ]);
    if (!profile) void recoverPendingRecordings();
    return () => {
      resetDraftLoad();
      if (pendingRef.current instanceof AbortController) pendingRef.current.abort();
    };
  }, [storageKey, config.reporterEmail, recordingStoreFn]);

  const forgetStoredRecordings = useCallback(
    (items: CapturedMedia[]) => {
      items.forEach((item) => {
        const sessionId = recordingSessionId(item);
        if (sessionId) void recordingStoreFn.remove(storageKey, sessionId);
      });
    },
    [storageKey, recordingStoreFn]
  );

  useEffect(() => {
    if (step === 'form' && !rejectedRef.current)
      void restoreDraft().catch(() => {
        setToast({ message: t('toast.error.draftLoad'), type: 'error' });
      });
  }, [step, restoreDraft]);

  // An open during consent or capture preparation would compete with the active request.
  // As with an open bar, the host can close the request first and then open the form.
  const handleOpenWidget = useCallback(
    (detail: Entry = {}, launcherCategory = false) => {
      const explicit = categories?.find((c) => c.id === detail.category);
      if (detail.category !== undefined && !explicit) {
        detail.invalid = true;
        return;
      }
      if (stepRef.current !== 'closed' || !canStartCapture()) return;
      detail.accepted = true;
      if (categories) {
        entry.current = detail;
        if (draftLoad.current && explicit) draftLoad.current = null;
        if (explicit) {
          setFormData({
            ...getInitialFormData(config),
            categoryId: explicit.id,
            invitation: detail.invitation,
            rating: detail.rating,
          });
          setMedia([]);
          submissionIdRef.current = null;
          selectCategory(explicit);
        } else {
          if (
            categories.length === 1 &&
            (!formDataRef.current.categoryId ||
              (formDataRef.current.categoryId === categories[0].id &&
                formDataRef.current.expectedDestination === categories[0].destination))
          )
            selectCategory(categories[0]);
          else setChoosing(categories);
        }
        if (!explicit || launcherCategory) {
          void nextRecovery(
            config.apiKey,
            config.serverUrl,
            config.reporterEmail,
            config.purpose
          ).then((item) => {
            if (
              item &&
              entry.current === detail &&
              stepRef.current === 'form' &&
              !isSubmittingRef.current
            ) {
              if (item.expectedDestination === 'feedback') setDiagnosticsPurpose('feedback');
              setRejected(item);
              setChoosing(categories);
            }
          });
        }
      }
      setHasPendingRecording(false);
      setStep('form');
      if (!profile) void recoverPendingRecordings();
    },
    [canStartCapture, recoverPendingRecordings, categories, config, selectCategory]
  );

  const request = useCallback(
    (action: Intent['action'], destination?: WidgetPurpose, detail?: Entry) => {
      if (stepRef.current !== 'closed' || intentRef.current || !canStartCapture()) return false;
      const target = destination ?? single;
      if (detail) detail.accepted = true;
      setDiagnosticsPurpose(target);
      setMenu(undefined);
      setPurpose(target);
      setIntent({ action, purpose: target, detail });
      return true;
    },
    [root]
  );
  const open = useCallback(
    (event: Event) => {
      const detail: Entry = (event as CustomEvent<Entry>).detail ?? {};
      if (!profile) return handleOpenWidget(detail);
      const destination = [reports, feedback].find((c) =>
        publicForms(c)?.some((item) => item.id === detail.category)
      )?.purpose;
      if (
        detail.category !== undefined &&
        (!destination || (detail.invitation && destination !== 'feedback'))
      ) {
        detail.invalid = true;
        return;
      }
      request('open', destination, detail);
    },
    [request, handleOpenWidget]
  );

  // Check if there's any content in the form
  const hasContent =
    formData.rating ||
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
    if (choosingRef.current && rejectedRef.current) {
      setChoosing(null);
      setStep('closed');
      resetDraftLoad();
      return;
    }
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
    draftStorage.clear(draftKey.current);
    if (rejectedRef.current) void removeBufferedReport(rejectedRef.current.id);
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
        draftStorage.clear(draftKey.current);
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
    [addScreenshot, captureScreenshotFn, config.captureMethod, reduceImageSize, showCapture]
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

  useLayoutEffect(() => {
    const handleClose = () => {
      // Only Cancel in the marking bar discards a Live annotation pass.
      const current = stepRef.current;
      if (isCapturingRef.current || current === 'marking') return;
      if (current === 'recording') return stopRecordingFlow();
      if (current === 'closed') {
        cancelStart();
        if (!inlineRef.current) setManualRating(undefined);
        setMenu(undefined);
        setIntent(null);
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

    document.addEventListener('bugpin:open', open);
    document.addEventListener('bugpin:close', handleClose);
    return () => {
      document.removeEventListener('bugpin:open', open);
      document.removeEventListener('bugpin:close', handleClose);
    };
  }, [open, handleRequestClose, stopRecordingFlow, cancelStart, handleCancelScreenshotCaptureBar]);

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
    if (!config.enableScreenshot || !allowCapture() || !canStartCapture()) return;
    fromLauncher.current = stepRef.current === 'closed';
    if (config.useScreenCaptureAPI && !shouldSkipScreenshotConsent()) {
      setPending('screenshot');
      return;
    }
    return beginCapture('screenshot');
  }, [config, canStartCapture, beginCapture]);

  const handleStartRecording = useCallback(() => {
    if (!recordingEnabled || !allowCapture() || !canStartCapture()) return;
    fromLauncher.current = stepRef.current === 'closed';
    if (!shouldSkipRecordingConsent()) {
      setPending('recording');
      return;
    }
    void beginCapture('recording');
  }, [recordingEnabled, allowCapture, canStartCapture, beginCapture]);

  const handleConsentConfirm = useCallback(() => {
    if (typeof pendingRef.current === 'string') void beginCapture(pendingRef.current);
  }, [beginCapture]);

  // Captures the page as it is right now (no bar, no countdown) and opens the dialog with
  // the result, so host code or a shortcut can grab open menus and hover states. Always a
  // DOM capture, even in Screen Capture API mode (see runCapture).
  const handleExternalCapture = useCallback((): boolean => {
    if (!config.enableScreenshot || !allowCapture() || !canStartCapture()) return false;
    fromLauncher.current = stepRef.current === 'closed' && !!categories;
    setStep('closed');
    void runCapture(null);
    return true;
  }, [config.enableScreenshot, categories, allowCapture, canStartCapture, runCapture]);

  const capture = useCallback(
    () => (profile && stepRef.current === 'closed' ? request('capture') : handleExternalCapture()),
    [request, handleExternalCapture]
  );
  useEffect(() => {
    const handleCapture = () => void capture();
    document.addEventListener('bugpin:capture', handleCapture);
    return () => document.removeEventListener('bugpin:capture', handleCapture);
  }, [capture]);

  useCaptureShortcut(config.captureShortcut, capture);

  const startLivePass = useCallback(
    async (initial: PersistedLiveAnnotationPass | null) => {
      if (!config.enableLiveAnnotation || !allowCapture() || !canStartCapture()) return;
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
          if (initial) liveAnnotationSession.clear(storageKey);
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
    const stored = liveAnnotationSession.load(storageKey);
    if (!stored) return;
    if (
      !config.enableLiveAnnotation ||
      config.configUnavailable ||
      (categories && !captureCategories?.every((c) => c.diagnostics))
    )
      liveAnnotationSession.clear(storageKey);
    else if (stepRef.current === 'closed') void startLivePass(stored);
  }, [root]);

  useEffect(() => {
    const live = () =>
      profile && stepRef.current === 'closed' ? request('live') : handleStartLiveAnnotation();
    document.addEventListener(START_LIVE_ANNOTATION_EVENT, live);
    return () => document.removeEventListener(START_LIVE_ANNOTATION_EVENT, live);
  }, [handleStartLiveAnnotation, request]);

  const handleCancelLiveAnnotation = useCallback(() => {
    liveAnnotationSession.clear(storageKey);
    setOversizedCapture(null);
    setLivePass(null);
    if (!fromLauncher.current) setActiveTab(LIVE_ANNOTATION_TAB);
    cancelCapture();
  }, [storageKey, cancelCapture]);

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
        const keepContext = fromLauncher.current && captureCategories?.some((c) => c.diagnostics);
        setMedia([...mediaRef.current, ...(keepContext ? [item] : draftMedia([item]))]);
        liveAnnotationSession.clear(storageKey);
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
      showCapture,
      captureCategories,
      draftMedia,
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
      if (unreadMedia.current || rejectedRef.current) return;
      draftStorage.replaceMedia(draftKey.current, draftMedia(nextMedia)).catch(() => {
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
      });
    },
    [draftMedia, forgetStoredRecordings]
  );

  const handleChangePassMarks = useCallback(
    (id: string, pageMarks: CapturedPageMarks, persist: boolean) => {
      const nextMedia = mediaRef.current.map((item) =>
        item.id === id ? { ...item, pageMarks } : item
      );
      setMedia(nextMedia);
      setOversizedPass((current) => (current?.id === id ? null : current));
      if (!persist || unreadMedia.current || rejectedRef.current) return;
      draftStorage.replaceMedia(draftKey.current, draftMedia(nextMedia)).catch(() => {
        setToast({ message: t('toast.error.draftSave'), type: 'error' });
      });
    },
    [draftMedia]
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
      if (isSubmittingRef.current || (categories && !selected)) return;
      cancelStart();
      setIsSubmitting(true);
      setUploadProgress(0);
      const controller = new AbortController();
      uploadControllerRef.current = controller;

      try {
        const input = categoryInput(
          config,
          selected,
          formData,
          formData.invitation,
          rejectedRef.current ? null : captureContextFn
        );
        const allowed = selected?.fields.media === 'hidden' ? [] : mediaItems;
        const submitted = draftMedia(
          (recordingEnabled ? allowed : allowed.filter((item) => item.source !== 'recording')).map(
            (item) => (config.enableLiveAnnotation ? item : withoutPageMarks(item))
          )
        );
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
            ...input,
            media: baked.media,
          },
          {
            signal: controller.signal,
            onProgress: setUploadProgress,
          }
        );

        if (selected && !rejectedRef.current)
          completed(
            selected,
            input.rating === undefined ? undefined : formData.rating,
            formData.invitation,
            !!result?.queued
          );
        if (rejectedRef.current && !result?.queued)
          await removeBufferedReport(rejectedRef.current.id);
        forgetStoredRecordings(mediaItems);

        const message = submissionSuccess(selected?.preset);
        setToast(
          result?.queued
            ? { message: t('submit.queued'), type: 'info' }
            : {
                message,
                type: 'success',
              }
        );

        // Close modal and clear draft
        handleCloseWidget(true);
        if (!result?.queued && config.portalUrl) {
          setSubmittedMessage(message);
          setSubmittedWithEmail(Boolean(input.reporterEmail?.trim()));
          setToast(null);
          setStep('success');
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }
        if (error instanceof CategoryChangedError) {
          const updated = await fetchWidgetConfig(
            config.apiKey,
            config.serverUrl,
            controller.signal
          ).catch(() => undefined);
          if (controller.signal.aborted || stepRef.current !== 'form') return;
          if (updated?.profile || updated?.categories?.length) {
            const next = { ...root, ...normalizeConfig(updated, root), configUnavailable: false };
            const destination = config.purpose ?? selected?.destination;
            const active = destination ? purposeConfig(next, destination) : next;
            configureDiagnostics(next, suspended.current ? 'feedback' : destination);
            setRefreshed(next);
            setPurpose(destination);
            setFormData(withOfferedPriority(formDataRef.current, active));
            setChanged(true);
            setChoosing(publicForms(active) ?? []);
          } else {
            setToast({ message: t('toast.error.submit'), type: 'error' });
          }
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
      selected,
      draftMedia,
      handleCloseWidget,
      captureContextFn,
      composeMarksFn,
      submitReportFn,
      recordingEnabled,
      forgetStoredRecordings,
    ]
  );

  useLayoutEffect(() => {
    if (profile && step === 'form' && selected && !choosing && !rejected)
      void recoverPendingRecordings();
  }, [selected, choosing, step, rejected]);

  const handleToastClose = useCallback(() => {
    setToast(null);
  }, []);

  const handleCancelSubmit = useCallback(() => {
    uploadControllerRef.current?.abort();
  }, []);

  const busy =
    step !== 'closed' ||
    !!pending ||
    !!manualRating ||
    isCapturing ||
    isSubmitting ||
    recording.status !== 'idle';
  const invitationForms = useMemo(() => publicForms(feedback), [feedback]);
  const { selection, dismiss, interact } = useInvitations(
    feedback,
    invitationForms,
    busy || !!intent || !!menu,
    inline
  );
  const invited =
    manualRating ??
    (selection && invitationForms?.find((c) => c.id === selection.invitation.categoryId));
  const label = (p: WidgetPurpose) =>
    p === 'reports' ? categoryFormText[locale].destinationReports : t('launcher.feedback');
  // Apply the selected capture settings to the hooks before starting an interaction.
  useLayoutEffect(() => {
    if (!intent || !intent.purpose || intentRef.current !== intent) return;
    setIntent(null);
    const { action, detail } = intent;
    if (action === 'capture') handleExternalCapture();
    else if (action === 'live') handleStartLiveAnnotation();
    else if (action === 'screenshot') void handleCaptureScreenshot();
    else if (action === 'recording') handleStartRecording();
    else handleOpenWidget(detail, !!initiator.current);
  }, [intent]);

  useLayoutEffect(() => {
    if (
      busy ||
      intent ||
      menu ||
      inline ||
      selection ||
      intentRef.current ||
      stepRef.current !== 'closed'
    )
      return;
    setDiagnosticsPurpose();
    if (purpose) {
      resetDraftLoad();
      setPurpose(undefined);
    }
    if (initiator.current) (initiator.current.current ?? launcherRef.current)?.focus();
    initiator.current = undefined;
  }, [busy, intent, menu, inline, selection, purpose]);

  function openLauncherRating(item: CategoryItem): boolean {
    if (!isCompactRating(item)) return false;
    setDiagnosticsPurpose('feedback');
    setMenu(undefined);
    setPurpose('feedback');
    setManualRating(item);
    return true;
  }

  function launcher(c: WidgetConfig, second = false) {
    const button = mobile ? { ...mobile, ...root.appearance } : c;
    const p = c.purpose;
    const visible = !profile || (profile.combinedLauncher ?? (p && profile[p]?.launcher))?.visible;
    const invitation = (!profile || combined || p === 'feedback') && invited;
    if (!visible && !invitation) return null;
    const ref = second ? secondRef : launcherRef;
    const flows = (combined ? [reports, feedback] : [c]).map((settings) => {
      const forms = publicForms(settings);
      return { settings, forms, actions: availableCaptureItems(forms, settings) };
    });
    const forms = combined ? flows.flatMap((flow) => flow.forms ?? []) : flows[0].forms;
    const launch = (action: Intent['action'], target?: WidgetPurpose, item?: CategoryItem) => {
      if (stepRef.current !== 'closed' || !canStartCapture() || intentRef.current) return;
      initiator.current = ref;
      if (profile) {
        const selected = item ?? (forms?.length === 1 && action === 'open' ? forms[0] : undefined);
        if (selected && openLauncherRating(selected)) return;
        request(action, target, { category: item?.id });
      } else if (action === 'live') handleStartLiveAnnotation();
      else if (action === 'screenshot') void handleCaptureScreenshot();
      else if (action === 'recording') handleStartRecording();
      else handleOpenWidget({ category: item?.id }, true);
    };
    function captureItem(action: LauncherCaptureItem) {
      if (!button.showCaptureItems || button.hiddenCaptureItems?.includes(action)) return;
      const targets = flows.filter(({ actions }) => actions.includes(action));
      if (!targets.length || (action === 'recording' && !isRecordingSupportedFn())) return;
      return () => launch(action, targets.length === 1 ? targets[0].settings.purpose : undefined);
    }
    // Quick-rate edge tabs open their rating card directly and list the other items below it.
    const quickRating =
      profile &&
      (combined || p === 'feedback') &&
      button.launcherStyle === 'edge' &&
      button.quickRate
        ? forms?.find(isCompactRating)
        : undefined;
    const quickRateOpen = !!quickRating && manualRating?.id === quickRating.id;
    const quickRateItems = quickRateOpen
      ? launcherMenuItems({
          locale,
          categories: forms?.filter((item) => item.id !== quickRating.id),
          menuIcons: button.menuIcons,
          onCategory: (item) => launch('open', item.destination, item),
          onScreenshot: captureItem('screenshot'),
          onLiveAnnotation: captureItem('live'),
          onRecording: captureItem('recording'),
        })
      : [];
    return (
      <WidgetLauncherButton
        key={launcherKey + '-' + (second || !!mobile)}
        {...button}
        hidden={!visible}
        launcherRef={ref}
        otherLauncher={second ? launcherRef : undefined}
        menuId={second ? 'bugpin-feedback-actions' : undefined}
        menuOpen={profile ? menu === p : undefined}
        onMenu={
          profile
            ? (show) => {
                if (show) {
                  setDiagnosticsPurpose(p);
                  initiator.current = ref;
                }
                setMenu(show ? p : undefined);
              }
            : undefined
        }
        hasPendingRecording={
          profile
            ? [reports, feedback].some(
                (item) =>
                  (combined || item === c) &&
                  item.enableScreenRecording &&
                  !!getPendingSessionId(JSON.stringify([root.apiKey, item.purpose]))
              )
            : hasPendingRecording
        }
        showCaptureItems={
          !quickRating &&
          !busy &&
          !intent &&
          !inline &&
          (button.showCaptureItems || (!!profile && (forms?.length ?? 0) > 1))
        }
        categories={forms}
        onCategory={(item) => {
          drawerHandoff.current = launcherFormDisplay(button) === 'drawer';
          launch('open', item.destination, item);
        }}
        onScreenshot={captureItem('screenshot')}
        onLiveAnnotation={captureItem('live')}
        onRecording={captureItem('recording')}
        onClick={() => {
          if (manualRating && invitation && !inline) setManualRating(undefined);
          else if (quickRating) launch('open', quickRating.destination, quickRating);
          else launch('open', p);
        }}
        invitation={
          invitation && (
            <InvitationCard
              key={selection?.invitation.id}
              config={feedback}
              category={invited}
              selection={selection}
              dismiss={manualRating ? () => setManualRating(undefined) : dismiss}
              interact={interact}
              onRate={() => setDiagnosticsPurpose('feedback')}
              focusLauncher={() => ref.current?.focus()}
              submitting={inline}
              footer={
                quickRateItems.length > 0 && (
                  <div class="grid gap-1 border-t border-solid border-border pt-2">
                    {quickRateItems.map(({ icon, label, action }) => (
                      <button
                        type="button"
                        disabled={inline}
                        class="flex items-center gap-2.5 rounded px-2 py-2 bg-transparent border-none text-left text-sm text-foreground cursor-pointer hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        onClick={() => {
                          setManualRating(undefined);
                          action();
                        }}
                      >
                        <span aria-hidden="true" class="shrink-0 text-primary">
                          <LauncherMenuIcon icon={icon} size={18} />
                        </span>
                        {label}
                      </button>
                    ))}
                  </div>
                )
              }
              send={async (input, rating) => {
                if (stepRef.current !== 'closed' || !canStartCapture(!!manualRating)) return;
                setInline(true);
                try {
                  const result = await submitReportFn(input);
                  completed(invited, rating, selection?.attribution, !!result.queued);
                  setManualRating(undefined);
                  setToast(
                    result.queued
                      ? { message: t('submit.queued'), type: 'info' }
                      : { message: submissionSuccess(invited.preset), type: 'success' }
                  );
                } finally {
                  setInline(false);
                }
              }}
            />
          )
        }
      />
    );
  }

  const appearance = invited ? feedback : config;
  const surface = {
    drawer: launcherFormDisplay(config) === 'drawer' ? launcherSide(config) : undefined,
    enter: !drawerHandoff.current,
  };
  const effectiveTheme = useEffectiveTheme(appearance.theme);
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
      style={dialogThemeVars(appearance, effectiveTheme)}
    >
      {!isRecordingStep &&
        step !== 'screenshot' &&
        step !== 'marking' &&
        (!profile || (step === 'closed' && !intent && !pending)) && (
          <>
            {dual && !combined && launcher(reports)}
            {dual && !combined ? launcher(feedback, true) : launcher(config)}
          </>
        )}
      {intent && !intent.purpose && (
        <CategoryChooser
          display={surface}
          categories={[]}
          onSelect={selectCategory}
          onClose={() => setIntent(null)}
        >
          {[reports, feedback].map((c) => {
            const p = c.purpose!;
            const enabled =
              intent.action === 'open' ||
              availableCaptureItems(publicForms(c), c).includes(
                intent.action === 'capture' ? 'screenshot' : intent.action
              );
            return (
              <button
                key={p}
                type="button"
                disabled={!enabled}
                class="p-3 rounded border border-solid border-border text-left cursor-pointer hover:bg-muted disabled:opacity-50"
                onClick={() => {
                  if (intentRef.current !== intent) return;
                  setIntent(null);
                  request(intent.action, p, intent.detail);
                }}
              >
                {label(p)}
              </button>
            );
          })}
        </CategoryChooser>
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
          apiKey={
            (!categories && !config.configUnavailable) ||
            (fromLauncher.current
              ? captureCategories?.every((c) => c.diagnostics)
              : selected?.diagnostics)
              ? storageKey
              : undefined
          }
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
              screenshot={annotatingMedia.dataUrl}
              marks={
                config.enableLiveAnnotation && !annotatingMedia.baked
                  ? annotatingMedia.pageMarks?.marks
                  : undefined
              }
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

      {step === 'form' && choosing && (
        <CategoryChooser
          display={surface}
          categories={choosing}
          defaultId={config.purpose && profile?.[config.purpose]?.defaultCategoryId}
          changed={changed}
          previous={rejected?.categoryId ?? formData.categoryId}
          onClose={handleRequestClose}
          onDiscard={
            rejected
              ? () => {
                  void removeBufferedReport(rejected.id);
                  handleCloseWidget();
                }
              : undefined
          }
          onSelect={(category) => {
            if (rejected && draftKey.current !== storageKey + ':' + rejected.submissionId) {
              draftLoad.current = Promise.resolve();
              draftKey.current = storageKey + ':' + rejected.submissionId;
              submissionIdRef.current = rejected.submissionId;
              setFormData({
                ...getInitialFormData(config),
                categoryId: rejected.categoryId,
                title: rejected.title ?? '',
                description: rejected.description ?? '',
                priority: rejected.priority ?? config.dialogDefaultPriority,
                reporterName: rejected.reporterName ?? '',
                reporterEmail: rejected.reporterEmail ?? '',
                rating: isRating(rejected.rating) ? rejected.rating : undefined,
                invitation: rejected.invitationQuestion
                  ? {
                      invitationId: rejected.invitationId,
                      invitationQuestion: rejected.invitationQuestion,
                    }
                  : undefined,
              });
              setMedia(
                (rejected.media ?? []).map((item, i) => ({
                  ...item,
                  id: String(i),
                  timestamp: item.timestamp ?? new Date(rejected.createdAt),
                  annotated: false,
                  baked: item.baked ?? !!item.pageMarks,
                }))
              );
            }
            selectCategory(category);
            setActiveTab(resultTab.current ?? 'details');
          }}
        />
      )}
      {((step === 'form' && !choosing) || step === 'success') && (
        <WidgetDialogComponent
          display={surface}
          category={selected}
          onChangeCategory={
            categories && categories.length > 1 && !formData.invitation
              ? () =>
                  setChoosing(
                    resultTab.current && !rejected ? (captureCategories ?? categories) : categories
                  )
              : undefined
          }
          hidePoweredBy={config.hidePoweredBy}
          portalUrl={config.portalUrl}
          submitted={step === 'success'}
          submittedMessage={submittedMessage}
          submittedWithEmail={submittedWithEmail}
          content={{
            profile: !!profile,
            title: config.dialogTitle,
            titlePlaceholder: config.dialogTitlePlaceholder,
            descriptionPlaceholder: config.dialogDescriptionPlaceholder,
            submitButtonText: config.dialogSubmitButtonText,
            showPriority: config.dialogShowPriority,
            priorities: config.dialogPriorities,
          }}
          onClose={step === 'success' ? () => handleCloseWidget() : handleRequestClose}
          onSubmit={handleSubmit}
          onCaptureScreenshot={config.enableScreenshot ? handleCaptureScreenshot : undefined}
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
