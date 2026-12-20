import { localizeCategory, type CategoryItem, type CategoryField } from '@shared/categories';
import { fieldRule } from '@shared/category-submission';
import { categoryFormText } from '@shared/category-form-text';
import type { Rating } from '@shared/ratings';
import { StarRating } from './StarRating';
import { validateFields, type InvitationAttribution } from '../lib/category-form';
import { FunctionComponent } from 'preact';
import { useState, useCallback } from 'preact/hooks';
import { Check, FileText, Image, MousePointerClick, Video, X } from 'lucide-preact';
import { ScreenshotManager, CapturedMedia, type CapturedPageMarks } from './ScreenshotManager.js';
import { Button, buttonVariants, Input, Textarea, Select, Label, Tabs } from './ui';
import { ScreenCaptureConsentDialog, type ConsentMode } from './ScreenCaptureConsentDialog.js';
import { ScreenRecordingPanel } from './ScreenRecordingPanel.js';
import { LiveAnnotationPanel, type OversizedPass } from './LiveAnnotationPanel.js';
import type { LauncherTextBundle } from '@shared/types';
import { DEFAULT_PRIORITIES } from '@shared/priorities.js';
import type { WidgetPriorityOption } from '../config.js';
import { useDialogFocus } from '../hooks/use-dialog-focus.js';
import { useLocale } from '../hooks/use-locale.js';
import { isCapturedPass } from '../lib/live-annotation-passes.js';
import { t } from '../i18n/index.js';
import { resolveLauncherText } from '../i18n/resolve-launcher-text.js';

export interface FormData {
  rating?: Rating;
  categoryId?: string;
  expectedDestination?: CategoryItem['destination'];
  submissionId?: string;
  invitation?: InvitationAttribution;
  title: string;
  description: string;
  priority: string;
  reporterEmail: string;
  reporterName: string;
}

const BUILT_IN_PRIORITY_KEYS = {
  highest: 'dialog.priority.highest',
  high: 'dialog.priority.high',
  medium: 'dialog.priority.medium',
  low: 'dialog.priority.low',
  lowest: 'dialog.priority.lowest',
} as const;

const BUILT_IN_PRIORITY_LABELS: Record<string, string> = Object.fromEntries(
  DEFAULT_PRIORITIES.map(({ id, label }) => [id, label])
);

/** Built-in priorities keep their translation until an admin renames them */
function priorityLabel(priority: WidgetPriorityOption): string {
  if (!Object.prototype.hasOwnProperty.call(BUILT_IN_PRIORITY_KEYS, priority.id)) {
    return priority.label;
  }
  const key = BUILT_IN_PRIORITY_KEYS[priority.id as keyof typeof BUILT_IN_PRIORITY_KEYS];
  return BUILT_IN_PRIORITY_LABELS[priority.id] === priority.label ? t(key) : priority.label;
}

export interface WidgetDialogContent {
  title: LauncherTextBundle;
  titlePlaceholder: LauncherTextBundle;
  descriptionPlaceholder: LauncherTextBundle;
  submitButtonText: LauncherTextBundle;
  showPriority: boolean;
  priorities?: WidgetPriorityOption[];
}

interface WidgetDialogProps {
  category?: CategoryItem;
  onChangeCategory?: () => void;
  hidePoweredBy?: boolean;
  portalUrl?: string | null;
  submitted?: boolean;
  submittedWithEmail?: boolean;
  submittedMessage?: string;
  content?: WidgetDialogContent;
  onClose: () => void;
  onSubmit: (data: FormData, media: CapturedMedia[]) => void;
  onCaptureScreenshot: () => void;
  onAnnotateMedia: (id: string) => void;
  media: CapturedMedia[];
  onAddMedia: (item: CapturedMedia) => void;
  onRemoveMedia: (id: string) => void;
  isSubmitting: boolean;
  uploadProgress: number | null;
  onCancelSubmit: () => void;
  isCapturing: boolean;
  enableAnnotation: boolean;
  // Controlled state props (lifted to App for persistence across capture)
  activeTab: string;
  onActiveTabChange: (tab: string) => void;
  formData: FormData;
  onFormDataChange: (data: FormData) => void;
  showScreenCaptureConsent: boolean;
  consentMode?: ConsentMode;
  onConsentConfirm: () => void;
  onConsentCancel: () => void;
  maxImageSize?: number;
  maxVideoSize?: number;
  oversizedCapture: { sizeMb: number; limitMb: number } | null;
  onDismissOversizedCapture: () => void;
  recordingEnabled?: boolean;
  isRecordingStarting?: boolean;
  onStartRecording?: () => void;
  oversizedRecording?: { sizeMb: number; limitMb: number } | null;
  onDismissOversizedRecording?: () => void;
  liveAnnotationEnabled?: boolean;
  onStartLiveAnnotation?: () => void;
  /** Marks the next Live annotation pass may hold */
  liveAnnotationMarksLeft?: number;
  onChangePassMarks?: (id: string, pageMarks: CapturedPageMarks, persist: boolean) => void;
  oversizedPass?: OversizedPass | null;
  onDismissOversizedPass?: () => void;
}

const BYTES_PER_MB = 1024 * 1024;
export const LIVE_ANNOTATION_TAB = 'live-annotation';

const TAB_ICONS = {
  details: <FileText />,
  media: <Image />,
  liveAnnotation: <MousePointerClick />,
  recording: <Video />,
};

export const WidgetDialog: FunctionComponent<WidgetDialogProps> = ({
  category,
  onChangeCategory,
  hidePoweredBy = false,
  portalUrl,
  submitted = false,
  submittedWithEmail = false,
  submittedMessage,
  content,
  onClose,
  onSubmit,
  onCaptureScreenshot,
  onAnnotateMedia,
  media,
  onAddMedia,
  onRemoveMedia,
  isSubmitting,
  uploadProgress,
  onCancelSubmit,
  isCapturing,
  enableAnnotation,
  activeTab,
  onActiveTabChange,
  formData,
  onFormDataChange,
  showScreenCaptureConsent,
  consentMode = 'screenshot',
  onConsentConfirm,
  onConsentCancel,
  maxImageSize,
  maxVideoSize,
  oversizedCapture,
  onDismissOversizedCapture,
  recordingEnabled = false,
  isRecordingStarting = false,
  onStartRecording = () => undefined,
  oversizedRecording = null,
  onDismissOversizedRecording = () => undefined,
  liveAnnotationEnabled = false,
  onStartLiveAnnotation = () => undefined,
  liveAnnotationMarksLeft,
  onChangePassMarks,
  oversizedPass = null,
  onDismissOversizedPass,
}) => {
  const locale = useLocale();
  const dialogFocus = useDialogFocus(submitted, onClose);
  const contentText = (bundle: LauncherTextBundle | undefined, fallback: string) =>
    (bundle ? resolveLauncherText(bundle.project, bundle.global, locale, null) : null) ?? fallback;
  const text = categoryFormText[locale];
  const preset = category?.preset ?? 'bug-report';
  const bug = preset === 'bug-report';
  const feedback = preset === 'feedback';
  const rating = preset === 'rating';
  const feature = preset === 'feature-request';
  const visible = (field: CategoryField) => fieldRule(category, field) !== 'hidden';
  const required = (field: CategoryField) => fieldRule(category, field) === 'required';
  const showPriority =
    visible('priority') && (required('priority') || (content?.showPriority ?? true));
  const showMedia = visible('media');
  const submitLabel = bug
    ? contentText(content?.submitButtonText, t('dialog.buttons.submit'))
    : rating
      ? text.sendRating
      : feedback
        ? text.sendFeedback
        : feature
          ? text.sendRequest
          : text.send;
  const heading =
    category && (!bug || category.id !== 'bug-report')
      ? localizeCategory(category, locale).label
      : contentText(content?.title, t('dialog.title'));
  const priorityOptions =
    content?.priorities && content.priorities.length > 0 ? content.priorities : DEFAULT_PRIORITIES;
  const [errors, setErrors] = useState<ReturnType<typeof validateFields>>({});

  // Marked screenshots belong to the Live annotation tab. With the feature off they are plain
  // screenshots, as App submits them.
  const images = media.filter(
    (item) => item.mimeType.startsWith('image/') && !(liveAnnotationEnabled && isCapturedPass(item))
  );
  const passes = liveAnnotationEnabled ? media.filter(isCapturedPass) : [];
  const videos = media.filter(
    (item) =>
      item.mimeType.startsWith('video/') && (recordingEnabled || item.source !== 'recording')
  );
  const oversizedClip =
    showMedia && maxVideoSize && videos.find((item) => (item.blob?.size ?? 0) > maxVideoSize);
  const blockingOversize = oversizedClip
    ? {
        sizeMb: Math.round(((oversizedClip.blob?.size ?? 0) / BYTES_PER_MB) * 10) / 10,
        limitMb: Math.round((maxVideoSize ?? 0) / BYTES_PER_MB),
      }
    : null;

  const handleInputChange = useCallback(
    (field: keyof FormData, value: string) => {
      onFormDataChange({ ...formData, [field]: value });
      if (errors[field]) {
        setErrors((prev) => ({ ...prev, [field]: undefined }));
      }
    },
    [formData, onFormDataChange, errors]
  );

  const validate = (): boolean => {
    const next = validateFields(
      category,
      formData,
      images.length + passes.length + videos.length > 0
    );
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = useCallback(
    (e: Event) => {
      e.preventDefault();
      if (isSubmitting) return;

      if (!validate()) {
        onActiveTabChange('details');
        return;
      }
      if (blockingOversize) {
        onActiveTabChange('recording');
        return;
      }

      onSubmit(formData, media);
    },
    [formData, media, validate, onSubmit, onActiveTabChange, blockingOversize]
  );

  const tabs = [
    { id: 'details', label: t('dialog.tabs.details'), icon: TAB_ICONS.details },
    { id: 'media', label: t('dialog.tabs.media'), icon: TAB_ICONS.media, count: images.length },
    ...(liveAnnotationEnabled
      ? [
          {
            id: LIVE_ANNOTATION_TAB,
            label: t('dialog.tabs.liveAnnotation'),
            icon: TAB_ICONS.liveAnnotation,
            count: passes.length,
          },
        ]
      : []),
    {
      id: 'recording',
      label: t('dialog.tabs.recording'),
      icon: TAB_ICONS.recording,
      count: videos.length,
    },
  ];
  const currentTab = showMedia && tabs.some((tab) => tab.id === activeTab) ? activeTab : 'details';

  return (
    <div class="fixed inset-0 z-overlay bg-black/50 flex items-center justify-center p-5 animate-[fadeIn_0.2s_ease-out]">
      <div
        class={
          submitted || !showMedia
            ? 'relative w-full max-w-md max-h-[calc(100vh-40px)] overflow-y-auto bg-background border border-solid border-border rounded-lg shadow-lg flex flex-col animate-[slideUp_0.2s_ease-out]'
            : 'relative w-full max-w-3xl h-[810px] max-h-[calc(100vh-40px)] min-h-0 bg-background border border-solid border-border rounded shadow-lg overflow-hidden flex flex-col animate-[slideUp_0.2s_ease-out]'
        }
        {...dialogFocus}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bugpin-title"
        aria-describedby={
          submitted && submittedWithEmail ? 'bugpin-success-description' : undefined
        }
      >
        {!submitted && (
          <div class="shrink-0 flex items-center justify-between p-6 border-b border-solid border-border">
            <h1 id="bugpin-title">{heading}</h1>
            {onChangeCategory && !isSubmitting && (
              <Button variant="ghost" size="sm" onClick={onChangeCategory}>
                {text.change}
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('aria.close')}>
              <X class="w-5 h-5" />
            </Button>
          </div>
        )}

        {submitted ? (
          <>
            <div class="flex items-start gap-4 p-6" role="status">
              <div class="shrink-0 flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check class="w-5 h-5" aria-hidden="true" />
              </div>
              <div class="flex min-w-0 flex-col gap-2 pt-2">
                <h1 id="bugpin-title" class="text-lg leading-6">
                  {submittedMessage ?? t('toast.success.submit')}
                </h1>
                {submittedWithEmail && (
                  <p id="bugpin-success-description" class="text-sm text-muted-foreground">
                    {t('portal.checkEmail')}
                  </p>
                )}
              </div>
            </div>
            <div class="flex flex-wrap justify-end gap-3 px-6 pb-6">
              <Button variant="outline" onClick={onClose}>
                {t('aria.close')}
              </Button>
              {portalUrl && (
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class={buttonVariants({ class: 'no-underline' })}
                >
                  {t('portal.viewReports')}
                </a>
              )}
            </div>
          </>
        ) : showScreenCaptureConsent ? (
          <ScreenCaptureConsentDialog
            mode={consentMode}
            onConfirm={onConsentConfirm}
            onCancel={onConsentCancel}
          />
        ) : (
          <>
            {showMedia && (
              <div class="shrink-0 p-4 pb-0 bg-transparent">
                <Tabs tabs={tabs} activeTab={currentTab} onTabChange={onActiveTabChange} />
              </div>
            )}

            {/* Body */}
            <div class="flex-auto min-h-0 flex flex-col">
              {/* Details Tab */}
              {currentTab === 'details' && (
                <form
                  class="flex-auto min-h-0 overflow-y-auto p-6 flex flex-col gap-4"
                  onSubmit={handleSubmit}
                >
                  {formData.invitation && <p>{formData.invitation.invitationQuestion}</p>}
                  {visible('rating') && (
                    <div>
                      <StarRating
                        value={formData.rating}
                        onChange={(value) => {
                          onFormDataChange({ ...formData, rating: value });
                          setErrors((prev) => ({ ...prev, rating: undefined }));
                        }}
                        errorId={errors.rating ? 'bugpin-rating-error' : undefined}
                        label={text.rating}
                        starLabel={(value) => text.stars.replace('{count}', String(value))}
                        required={required('rating')}
                        clearLabel={required('rating') ? undefined : text.clear}
                        disabled={isSubmitting}
                      />
                      {errors.rating && (
                        <div id="bugpin-rating-error" role="alert" class="text-destructive text-xs">
                          {errors.rating}
                        </div>
                      )}
                    </div>
                  )}
                  {visible('title') && (
                    <div class="flex flex-col gap-1.5">
                      <Label for="bugpin-title-input" required={required('title')}>
                        {t('dialog.fields.title.label')}
                      </Label>
                      <Input
                        id="bugpin-title-input"
                        type="text"
                        placeholder={
                          !bug
                            ? feature
                              ? text.request
                              : text.subject
                            : contentText(
                                content?.titlePlaceholder,
                                t('dialog.fields.title.placeholder')
                              )
                        }
                        value={formData.title}
                        onInput={(e) =>
                          handleInputChange('title', (e.target as HTMLInputElement).value)
                        }
                        maxLength={200}
                        error={!!errors.title}
                        aria-describedby={errors.title ? 'bugpin-title-error' : undefined}
                      />
                      {errors.title && (
                        <span id="bugpin-title-error" class="text-destructive text-xs mt-0.5">
                          {errors.title}
                        </span>
                      )}
                    </div>
                  )}
                  {visible('description') && (
                    <div class="flex flex-col gap-1.5">
                      <Label for="bugpin-description" required={required('description')}>
                        {feedback
                          ? text.message
                          : rating
                            ? text.comment
                            : t('dialog.fields.description.label')}
                      </Label>
                      <Textarea
                        id="bugpin-description"
                        error={!!errors.description}
                        aria-describedby={
                          errors.description ? 'bugpin-description-error' : undefined
                        }
                        placeholder={
                          !bug
                            ? feature
                              ? text.requestDetails
                              : feedback
                                ? text.giveFeedback
                                : rating
                                  ? text.rate
                                  : text.details
                            : contentText(
                                content?.descriptionPlaceholder,
                                t('dialog.fields.description.placeholder')
                              )
                        }
                        value={formData.description}
                        onInput={(e) =>
                          handleInputChange('description', (e.target as HTMLTextAreaElement).value)
                        }
                      />
                      {errors.description && (
                        <span
                          id="bugpin-description-error"
                          class="text-destructive text-xs"
                          role="alert"
                        >
                          {errors.description}
                        </span>
                      )}
                    </div>
                  )}

                  {showPriority && (
                    <div class="flex flex-col gap-1.5">
                      <Label for="bugpin-priority" required={required('priority')}>
                        {t('dialog.fields.priority.label')}
                      </Label>
                      <Select
                        id="bugpin-priority"
                        value={formData.priority}
                        onValueChange={(priority) => handleInputChange('priority', priority)}
                        options={priorityOptions.map((priority) => ({
                          value: priority.id,
                          label: priorityLabel(priority),
                        }))}
                      />
                    </div>
                  )}

                  {visible('name') && (
                    <div class="flex flex-col gap-1.5">
                      <Label for="bugpin-name" required={required('name')}>
                        {required('name') ? text.name : t('dialog.fields.name.label')}
                      </Label>
                      <Input
                        id="bugpin-name"
                        error={!!errors.reporterName}
                        aria-describedby={errors.reporterName ? 'bugpin-name-error' : undefined}
                        type="text"
                        placeholder={t('dialog.fields.name.placeholder')}
                        value={formData.reporterName}
                        onInput={(e) =>
                          handleInputChange('reporterName', (e.target as HTMLInputElement).value)
                        }
                      />
                      {errors.reporterName && (
                        <span id="bugpin-name-error" role="alert" class="text-destructive text-xs">
                          {errors.reporterName}
                        </span>
                      )}
                    </div>
                  )}
                  {visible('email') && (
                    <div class="flex flex-col gap-1.5">
                      <Label for="bugpin-email" required={required('email')}>
                        {required('email') ? text.email : t('dialog.fields.email.label')}
                      </Label>
                      <Input
                        id="bugpin-email"
                        type="email"
                        placeholder={t('dialog.fields.email.placeholder')}
                        value={formData.reporterEmail}
                        onInput={(e) =>
                          handleInputChange('reporterEmail', (e.target as HTMLInputElement).value)
                        }
                        error={!!errors.reporterEmail}
                        aria-describedby={
                          errors.reporterEmail
                            ? 'bugpin-email-error'
                            : portalUrl
                              ? 'bugpin-email-hint'
                              : undefined
                        }
                      />
                      {errors.reporterEmail ? (
                        <span id="bugpin-email-error" class="text-destructive text-xs mt-0.5">
                          {errors.reporterEmail}
                        </span>
                      ) : (
                        portalUrl && (
                          <span id="bugpin-email-hint" class="text-muted-foreground text-xs mt-0.5">
                            {t('dialog.fields.email.portalHint')}
                          </span>
                        )
                      )}
                    </div>
                  )}
                  {required('media') && !images.length && !passes.length && !videos.length && (
                    <span
                      role={errors.media ? 'alert' : undefined}
                      class={errors.media ? 'text-destructive text-sm' : 'text-sm'}
                    >
                      {text.mediaRequired}
                    </span>
                  )}
                </form>
              )}

              {/* Media Tab */}
              {currentTab === 'media' && (
                <ScreenshotManager
                  media={images}
                  onCapture={onCaptureScreenshot}
                  onUpload={onAddMedia}
                  onRemove={onRemoveMedia}
                  onAnnotate={onAnnotateMedia}
                  isCapturing={isCapturing}
                  enableAnnotation={enableAnnotation}
                  maxImageSize={maxImageSize}
                  oversizedCapture={oversizedCapture}
                  onDismissOversizedCapture={onDismissOversizedCapture}
                />
              )}

              {currentTab === LIVE_ANNOTATION_TAB && (
                <LiveAnnotationPanel
                  passes={passes}
                  onStart={onStartLiveAnnotation}
                  disabled={isSubmitting}
                  marksLeft={liveAnnotationMarksLeft}
                  enableAnnotation={enableAnnotation}
                  onAnnotate={onAnnotateMedia}
                  onRemove={onRemoveMedia}
                  onChangeMarks={onChangePassMarks}
                  oversizedPass={oversizedPass}
                  onDismissOversizedPass={onDismissOversizedPass}
                />
              )}

              {/* Videos Tab */}
              {currentTab === 'recording' && (
                <ScreenRecordingPanel
                  clips={videos}
                  recordingEnabled={recordingEnabled}
                  onRecord={onStartRecording}
                  onUpload={onAddMedia}
                  onRemove={onRemoveMedia}
                  isStarting={isRecordingStarting}
                  maxVideoSize={maxVideoSize}
                  oversizedRecording={blockingOversize ?? oversizedRecording}
                  onDismissOversizedRecording={
                    blockingOversize ? undefined : onDismissOversizedRecording
                  }
                />
              )}
            </div>

            {/* Footer */}
            <div class="shrink-0 flex flex-col gap-3 p-6 border-t border-solid border-border bg-muted">
              {isSubmitting && uploadProgress !== null && (
                <div
                  class="h-1.5 overflow-hidden rounded-full bg-foreground/15"
                  role="progressbar"
                  aria-label={t('submit.uploading', {
                    percent: Math.round(uploadProgress * 100),
                  })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(uploadProgress * 100)}
                >
                  <div
                    class="h-full bg-primary transition-[width]"
                    style={{ width: `${Math.round(uploadProgress * 100)}%` }}
                  />
                </div>
              )}
              <div class="flex gap-3">
                <Button
                  variant="outline"
                  class="flex-1"
                  onClick={isSubmitting ? onCancelSubmit : onClose}
                >
                  {isSubmitting ? t('submit.cancelUpload') : t('dialog.buttons.cancel')}
                </Button>
                <Button
                  class="flex-1"
                  onClick={handleSubmit}
                  disabled={isSubmitting || !!blockingOversize}
                >
                  {isSubmitting && uploadProgress !== null
                    ? t('submit.uploading', { percent: Math.round(uploadProgress * 100) })
                    : submitLabel}
                </Button>
              </div>
            </div>
          </>
        )}

        {/* Branding */}
        {!hidePoweredBy && !submitted && (
          <div class="shrink-0 py-3 px-6 text-center text-xs text-muted-foreground border-t border-solid border-border bg-background">
            {t('dialog.branding.poweredBy')}{' '}
            <a
              href="https://bugpin.io"
              target="_blank"
              rel="noopener noreferrer"
              class="text-brand no-underline font-medium hover:underline hover:text-brand-hover"
            >
              BugPin
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
