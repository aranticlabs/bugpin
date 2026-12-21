import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  effectiveForms,
  enabledPurposes,
  mobileLauncher,
  type WidgetProfileConfig,
  type WidgetPurpose,
  type WidgetProfileSummary,
} from '@shared/widget-profiles';
import type { CategoryCatalog } from '@shared/categories';
import {
  availableCaptureItems,
  isCompactRating,
  launcherFormDisplay,
  launcherShifts,
  launcherSide,
  LAUNCHER_CAPTURE_ITEMS,
  type LauncherCaptureItem,
} from '@shared/launcher-forms';
import { dialogControls } from '@shared/dialog-controls';
import type { LocaleCode } from '@shared/types';
import type { Invitation } from '@shared/widget-invitations';
import type { ColorMode } from '../../../components/ThemeColorPicker';
import { WidgetLauncherPreview } from '../../../components/WidgetLauncherButtonSettingsForm';
import { WidgetDialogPreview } from '../../../components/WidgetDialogSettingsForm';
import { resolveDialogContentPreview } from '../../../components/WidgetDialogContentForm';
import {
  RatingPreview,
  widgetSurfaceStyle,
} from '../../../components/widget/launcher/RatingPreview';
import { LAUNCHER_MENU_LABELS } from '../../../components/widget/launcher/constants';
import { Button } from '../../../components/ui/button';
import { FeedbackPreview } from '../../../components/widget/FeedbackPreview';
import { Tabs, TabsList, TabsTrigger } from '../../../components/ui/tabs';
import { SettingsCard } from '../../../components/ui/settings-card';
import { cn } from '../../../lib/utils';
import { purposeLabels } from './ProfileControls';

export function launchers(profile: WidgetProfileConfig | WidgetProfileSummary) {
  const active = 'enabledPurposes' in profile ? profile.enabledPurposes : enabledPurposes(profile);
  return active.length === 2 && profile.launcherMode === 'combined'
    ? [{ value: profile.combinedLauncher, purposes: active }]
    : active.map((p) => ({ value: profile[p].launcher, purposes: [p] }));
}

export function ProfilePreview({
  config,
  catalog,
  purpose,
  locale,
  mode,
  initialView,
  invitation,
  previewColors,
  catalogPicker,
}: {
  catalogPicker?: ReactNode;
  config: WidgetProfileConfig;
  catalog: CategoryCatalog;
  purpose: WidgetPurpose;
  locale: LocaleCode;
  mode: ColorMode;
  initialView: string;
  invitation?: Invitation;
  previewColors: boolean;
}) {
  const { hash } = useLocation();
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hash === '#widget-preview') preview.current?.focus();
  }, [hash]);
  const [view, setView] = useState(initialView);
  const [opened, setOpened] = useState<{
    purpose: WidgetPurpose;
    id?: string;
    mediaOnly?: boolean;
    handoff?: boolean;
  }>();
  const [ratingId, setRatingId] = useState<string>();
  const [captureChoice, setCaptureChoice] = useState<LauncherCaptureItem>();
  const active = enabledPurposes(config);
  const current = opened?.purpose ?? purpose;
  const settings = config[current];
  const byPurpose = {
    reports: effectiveForms(config, catalog, 'reports'),
    feedback: effectiveForms(config, catalog, 'feedback'),
  };
  const forms = byPurpose[current];
  const dialogForms = opened?.mediaOnly
    ? forms.categories.filter((form) => form.fields.media !== 'hidden')
    : forms.categories;
  const mobile = useMemo(() => mobileLauncher(config), [config]);
  const visible = useMemo(
    () =>
      view === 'mobile' && mobile
        ? [{ value: mobile, purposes: enabledPurposes(config) }]
        : launchers(config).filter((item) => item.value.visible),
    [config, view, mobile]
  );
  const pageView = view === 'page' || view === 'mobile';
  const visibleFeedback = visible.some((entry) => entry.purposes.includes('feedback'));
  const rating = visibleFeedback
    ? byPurpose.feedback.categories.find((item) => item.id === ratingId && isCompactRating(item))
    : undefined;
  const showCaptureChoice =
    captureChoice &&
    visible.some(
      ({ value, purposes }) =>
        purposes.length === 2 &&
        value.showCaptureItems &&
        !value.hiddenCaptureItems?.includes(captureChoice) &&
        purposes.every((p) =>
          availableCaptureItems(byPurpose[p].categories, config[p].capture).includes(captureChoice)
        )
    );
  function cancelCapture() {
    setCaptureChoice(undefined);
    preview.current?.focus({ preventScroll: true });
  }
  const missing = active.filter((p) => !byPurpose[p].categories.length);
  const sheet = view === 'mobile' && !!mobile;
  // The page renders at a real viewport size and is scaled to fit, so launchers, drawers and
  // dialogs keep their true proportions.
  const viewport = sheet ? { width: 390, height: 780 } : { width: 1024, height: 680 };
  const frame = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState<number>();
  const scale = frameWidth ? Math.min(1, frameWidth / viewport.width) : 1;
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setFrameWidth(element.clientWidth || undefined);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pageView, sheet]);
  const firstAnchor = useRef<HTMLDivElement>(null);
  const secondAnchor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const first = firstAnchor.current;
    const second = secondAnchor.current;
    if (!first || !second) return;
    const margins = visible.map(({ value }): 'marginTop' | 'marginBottom' =>
      value.launcherStyle === 'edge' || value.position.startsWith('top')
        ? 'marginTop'
        : 'marginBottom'
    );
    const reset = () => {
      first.style[margins[0]] = '';
      second.style[margins[1]] = '';
    };
    const place = () => {
      reset();
      const bounds = second.parentElement!.getBoundingClientRect();
      const zoom = scale || 1;
      const offsets = launcherShifts(
        first.getBoundingClientRect(),
        second.getBoundingClientRect(),
        bounds.top,
        bounds.bottom,
        margins[1] === 'marginBottom'
      );
      if (!offsets) return;
      [first, second].forEach((anchor, index) => {
        const offset = offsets[index];
        const margin = margins[index];
        if (offset)
          anchor.style[margin] = (margin === 'marginTop' ? offset : -offset) / zoom + 'px';
      });
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (preview.current) observer?.observe(preview.current);
    observer?.observe(first);
    observer?.observe(second);
    return () => {
      observer?.disconnect();
      reset();
    };
  }, [visible, view, missing.length, scale]);

  function open(purpose: WidgetPurpose, id?: string, mediaOnly = false, handoff = false) {
    setCaptureChoice(undefined);
    setOpened({ purpose, id, mediaOnly, handoff });
    if (!pageView) setView('dialog');
    preview.current?.focus({ preventScroll: true });
  }
  function closeForm() {
    setOpened(undefined);
    preview.current?.focus({ preventScroll: true });
  }
  const formLauncher = launchers(config).find((item) => item.purposes.includes(current))?.value;
  const drawerSide =
    formLauncher && launcherFormDisplay(formLauncher) === 'drawer'
      ? launcherSide(formLauncher)
      : undefined;
  const formOnPage = pageView && !!opened;
  const dialogPreview = (extra: {
    surface?: 'left' | 'right' | 'sheet';
    className?: string;
    onClose?: () => void;
  }) => (
    <WidgetDialogPreview
      {...extra}
      key={JSON.stringify([
        current,
        forms.defaultCategoryId,
        opened?.id,
        dialogForms.map((c) => c.id),
        settings.capture.enableScreenRecording,
      ])}
      forms={dialogForms}
      initialCategoryId={opened ? opened.id : (forms.defaultCategoryId ?? undefined)}
      colors={settings.dialogColors}
      mode={mode}
      content={resolveDialogContentPreview(settings.dialogContent, locale)}
      customTexts={settings.dialogContent}
      recording={settings.capture.enableScreenRecording}
      locale={locale}
    />
  );
  const displays = new Set(launchers(config).map(({ value }) => launcherFormDisplay(value)));
  const tabs = [
    ['page', 'On the page'],
    ['dialog', displays.size > 1 ? 'Form' : displays.has('drawer') ? 'Drawer' : 'Dialog'],
  ];
  if (mobile) tabs.splice(1, 0, ['mobile', 'Mobile']);
  if (initialView === 'invitations') tabs.push(['invitations', 'Invitation']);
  return (
    <div
      ref={preview}
      id="widget-preview"
      tabIndex={-1}
      className="space-y-4"
      onKeyDown={(event) => {
        if (formOnPage && event.key === 'Escape') {
          event.stopPropagation();
          closeForm();
        }
      }}
    >
      <SettingsCard
        title="Live preview"
        description="Try the widget without capturing or sending anything."
        action={catalogPicker}
        contentClassName="space-y-4"
      >
        <Tabs
          value={!mobile && view === 'mobile' ? 'page' : view}
          onValueChange={(v) => {
            setView(v);
            setOpened(undefined);
            setRatingId(undefined);
            setCaptureChoice(undefined);
          }}
        >
          <TabsList className="h-auto flex-wrap" aria-label="Preview">
            {tabs.map(([id, label]) => (
              <TabsTrigger key={id} value={id}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {!active.length ? (
          <p className="text-sm">Enable a purpose to preview the widget.</p>
        ) : pageView && missing.length ? (
          <p className="text-sm text-muted-foreground">
            No available {missing.map((p) => purposeLabels[p]).join(' or ')} form in this catalog.
            Select another catalog or add a form.
          </p>
        ) : pageView ? (
          <div
            ref={frame}
            className={cn(
              'mx-auto w-full overflow-hidden rounded-lg border',
              sheet && 'max-w-[320px]'
            )}
            style={{ height: viewport.height * scale }}
          >
            <div
              data-testid="preview-page"
              className={cn(
                'relative isolate grid overflow-hidden',
                mode === 'light' ? 'bg-neutral-100' : 'bg-[#1f1f1f]'
              )}
              style={{ width: viewport.width, height: viewport.height, zoom: scale }}
            >
              <MockPage mode={mode} />
              {formOnPage && (
                <div
                  className={cn(
                    'absolute inset-0 z-20 flex',
                    sheet || drawerSide
                      ? 'bg-black/25'
                      : 'items-center justify-center bg-black/50 p-4',
                    sheet
                      ? 'items-end'
                      : drawerSide && (drawerSide === 'left' ? 'justify-start' : 'justify-end'),
                    !opened.handoff && 'motion-safe:animate-in motion-safe:fade-in-0'
                  )}
                >
                  {dialogPreview({
                    surface: sheet ? 'sheet' : drawerSide,
                    onClose: closeForm,
                    className: cn(
                      !sheet && !drawerSide && 'max-h-full w-full max-w-3xl overflow-y-auto',
                      !opened.handoff &&
                        'motion-safe:animate-in motion-safe:duration-300 ' +
                          (sheet
                            ? 'motion-safe:slide-in-from-bottom'
                            : drawerSide === 'left'
                              ? 'motion-safe:slide-in-from-left'
                              : drawerSide
                                ? 'motion-safe:slide-in-from-right'
                                : 'motion-safe:zoom-in-95')
                    ),
                  })}
                </div>
              )}
              {!visible.length && !formOnPage && (
                <p className="self-center p-4 text-center text-sm text-neutral-500">
                  Launchers hidden. Open forms from your site or an eligible invitation.
                </p>
              )}
              {!formOnPage &&
                visible.map(({ value, purposes }, index) => {
                  const flows = purposes.map((p) => {
                    const items = byPurpose[p].categories;
                    return {
                      purpose: p,
                      items,
                      actions: availableCaptureItems(items, config[p].capture),
                    };
                  });
                  const launcherMode = previewColors || value.theme === 'auto' ? mode : value.theme;
                  const captureItems = LAUNCHER_CAPTURE_ITEMS.filter((action) =>
                    flows.some((flow) => flow.actions.includes(action))
                  );
                  return (
                    <WidgetLauncherPreview
                      key={purposes.join()}
                      anchorRef={index === 0 ? firstAnchor : secondAnchor}
                      value={value}
                      forms={flows.flatMap((flow) => flow.items)}
                      captureItems={captureItems}
                      blocked={!!showCaptureChoice || !!rating}
                      onOpen={(item, fromDrawer) => {
                        if (isCompactRating(item)) setRatingId(item.id);
                        else open(item.destination, item.id, false, fromDrawer);
                      }}
                      onCaptureItem={(action) => {
                        const targets = flows.filter((flow) => flow.actions.includes(action));
                        if (targets.length === 1) open(targets[0].purpose, undefined, true);
                        else setCaptureChoice(action);
                      }}
                      onClosePanel={() => setRatingId(undefined)}
                      drawerSurface={widgetSurfaceStyle(
                        config[purposes[0]].dialogColors,
                        launcherMode
                      )}
                      sheet={sheet}
                      panel={
                        rating &&
                        purposes.includes('feedback') && (
                          <RatingPreview
                            item={rating}
                            colors={config.feedback.dialogColors}
                            mode={launcherMode}
                            locale={locale}
                            onClose={() => setRatingId(undefined)}
                          />
                        )
                      }
                      mode={launcherMode}
                      locale={locale}
                    />
                  );
                })}
              {showCaptureChoice && (
                <div className="absolute inset-0 z-10 grid place-items-center rounded-lg bg-black/50 p-4">
                  <div
                    role="dialog"
                    aria-label={LAUNCHER_MENU_LABELS[locale][captureChoice]}
                    className="grid w-full max-w-sm gap-2 rounded-lg border bg-background p-4"
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.stopPropagation();
                        cancelCapture();
                      }
                    }}
                  >
                    <h3 className="font-medium">{LAUNCHER_MENU_LABELS[locale][captureChoice]}</h3>
                    {active.map((p, index) => (
                      <Button
                        type="button"
                        variant="outline"
                        key={p}
                        autoFocus={index === 0}
                        onClick={() => open(p, undefined, true)}
                      >
                        {purposeLabels[p]}
                      </Button>
                    ))}
                    <Button type="button" variant="ghost" onClick={cancelCapture}>
                      {dialogControls[locale]['dialog.buttons.cancel']}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : view === 'dialog' ? (
          <>
            {active.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {active.map((p) => (
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-sm aria-pressed:bg-muted"
                    aria-pressed={p === current}
                    key={p}
                    onClick={() => open(p)}
                  >
                    {purposeLabels[p]}
                  </button>
                ))}
              </div>
            )}
            {dialogForms.some(isCompactRating) && (
              <p className="text-sm text-muted-foreground">
                This preview shows the full dialog.{' '}
                {visibleFeedback
                  ? 'Select “On the page” and open the rating from the launcher to try the compact card.'
                  : 'Show the launcher to preview its compact rating card.'}
              </p>
            )}
            {dialogForms.length ? (
              <div
                className={
                  drawerSide
                    ? 'flex overflow-hidden rounded-lg border bg-black/25 [zoom:0.85] ' +
                      (drawerSide === 'left' ? 'justify-start' : 'justify-end')
                    : '[zoom:0.85]'
                }
              >
                {dialogPreview({ surface: drawerSide })}
              </div>
            ) : (
              <p className="text-sm">No available {purposeLabels[current]} form in this catalog.</p>
            )}
          </>
        ) : null}
      </SettingsCard>
      {view === 'invitations' && (
        <FeedbackPreview
          key={invitation?.id}
          invitation={invitation}
          categories={byPurpose.feedback.categories}
        />
      )}
    </div>
  );
}

// A neutral page outline so launchers, drawers and dialogs read as sitting on a website.
function MockPage({ mode }: { mode: ColorMode }) {
  const block = mode === 'light' ? 'bg-neutral-200' : 'bg-neutral-800';
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex flex-col gap-4 p-5"
    >
      <div className="flex items-center gap-3">
        <div className={cn('h-6 w-6 rounded-full', block)} />
        <div className={cn('h-3 w-24 rounded', block)} />
        <div className="flex-1" />
        <div className={cn('h-3 w-12 rounded', block)} />
        <div className={cn('h-3 w-12 rounded', block)} />
      </div>
      <div className={cn('h-28 rounded-lg', block)} />
      <div className={cn('h-3 w-3/4 rounded', block)} />
      <div className={cn('h-3 w-2/3 rounded', block)} />
      <div className="grid grid-cols-2 gap-4">
        <div className={cn('h-20 rounded-lg', block)} />
        <div className={cn('h-20 rounded-lg', block)} />
      </div>
    </div>
  );
}
