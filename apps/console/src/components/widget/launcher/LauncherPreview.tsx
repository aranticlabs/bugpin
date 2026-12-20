import { publicCategories, type CategorySettings, type CategoryItem } from '@shared/categories';
import { launcherFormLabel } from '@shared/launcher-forms';
import {
  useCallback,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { X } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { resolveForPreview } from '../../../lib/localizedPreview';
import { computeTooltipShift, LAUNCHER_TOOLTIP_DELAY_MS } from '@shared/tooltip-position';
import type {
  GlobalWidgetLauncherButtonSettings,
  LocaleCode,
  WidgetLauncherButtonSettings,
} from '@shared/types';
import { QuickActionsPreview, type PreviewCapture } from './QuickActionsPreview';
import { AVAILABLE_ICONS, QUICK_ACTION_LABELS, TOOLTIP_BUILTIN_PREVIEW } from './constants';
import { splitPosition, toPx } from './sizing';
import { resolveLauncherSettings, type LauncherGlobals } from './resolveLauncherSettings';

// The preview box is much smaller than a real page, so large offsets are capped to keep the button visible.
const MAX_PREVIEW_OFFSET_PX = 64;

interface LauncherPreviewProps extends Omit<
  GlobalWidgetLauncherButtonSettings,
  'buttonText' | 'tooltipText'
> {
  forms?: CategoryItem[];
  locale: LocaleCode;
  capture: PreviewCapture;
  buttonText: string | null;
  tooltipText: string | null;
}

function LauncherPreview({
  position,
  buttonText,
  buttonShape,
  buttonIcon,
  buttonIconSize,
  buttonIconStroke,
  buttonOffsetX,
  buttonOffsetY,
  buttonSizeUnit,
  theme,
  lightButtonColor,
  lightTextColor,
  lightButtonHoverColor,
  lightTextHoverColor,
  darkButtonColor,
  darkTextColor,
  darkButtonHoverColor,
  darkTextHoverColor,
  enableHoverScaleEffect,
  enableQuickActions,
  locale,
  forms,
  capture,
  tooltipEnabled,
  tooltipText,
}: LauncherPreviewProps) {
  const menuId = useId();
  const [menuFocus, setMenuFocus] = useState<'first' | 'last' | null>(null);
  const dismiss = useCallback(() => setMenuFocus(null), []);
  const open = enableQuickActions && menuFocus !== null;
  const labels = QUICK_ACTION_LABELS[locale];
  const [isHovered, setIsHovered] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipShift, setTooltipShift] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const offsetX = toPx(buttonOffsetX, buttonSizeUnit);
  const offsetY = toPx(buttonOffsetY, buttonSizeUnit);
  const previousOffsets = useRef({ x: offsetX, y: offsetY });
  const [marginHighlights, setMarginHighlights] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const xChanged = previousOffsets.current.x !== offsetX;
    const yChanged = previousOffsets.current.y !== offsetY;
    previousOffsets.current = { x: offsetX, y: offsetY };
    if (xChanged || yChanged) {
      setMarginHighlights((current) => ({
        x: current.x + Number(xChanged),
        y: current.y + Number(yChanged),
      }));
    }
  }, [offsetX, offsetY]);

  useEffect(() => {
    if (!isHovered || open) {
      setTooltipVisible(false);
      return;
    }
    const timer = setTimeout(() => setTooltipVisible(true), LAUNCHER_TOOLTIP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isHovered, open]);

  // Same clamping as the real widget, with the preview box standing in for the browser window.
  useLayoutEffect(() => {
    const bounds = wrapperRef.current?.parentElement;
    if (!tooltipVisible || !bounds || !buttonRef.current || !tooltipRef.current) return;
    const boundsRect = bounds.getBoundingClientRect();
    const buttonRect = buttonRef.current.getBoundingClientRect();
    setTooltipShift(
      computeTooltipShift(
        buttonRect.left + buttonRect.width / 2,
        tooltipRef.current.offsetWidth,
        boundsRect.left,
        boundsRect.right
      )
    );
  }, [tooltipVisible, tooltipText, position, buttonOffsetX, buttonSizeUnit]);

  const isDarkMode = theme === 'dark';

  // The tooltip uses the base (non-hover) colors, matching the real widget.
  const colorVars = {
    '--launcher-bg': isDarkMode ? darkButtonColor : lightButtonColor,
    '--launcher-fg': isDarkMode ? darkTextColor : lightTextColor,
    '--launcher-bg-hover': isDarkMode ? darkButtonHoverColor : lightButtonHoverColor,
    '--launcher-fg-hover': isDarkMode ? darkTextHoverColor : lightTextHoverColor,
  } as CSSProperties;

  const iconSizePx = toPx(buttonIconSize, buttonSizeUnit);

  // Get the icon component
  const IconComponent = open ? X : AVAILABLE_ICONS.find((i) => i.value === buttonIcon)?.icon;

  const tooltipBelow = position.startsWith('top');
  const { vertical, horizontal } = splitPosition(position);
  const previewOffsetX = Math.min(offsetX, MAX_PREVIEW_OFFSET_PX);
  const previewOffsetY = Math.min(offsetY, MAX_PREVIEW_OFFSET_PX);
  const positionStyle = {
    top: vertical === 'top' ? `${previewOffsetY}px` : `calc(100% - ${previewOffsetY}px)`,
    left: horizontal === 'left' ? `${previewOffsetX}px` : `calc(100% - ${previewOffsetX}px)`,
    maxWidth: `calc(100% - ${previewOffsetX}px)`,
  };

  return (
    <div
      lang={locale}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
          buttonRef.current?.focus({ preventScroll: true });
        } else if (event.key === 'Tab') {
          // Let the browser move focus before making the current item inert.
          setTimeout(dismiss, 0);
        }
      }}
      className={cn(
        'relative min-h-[inherit] rounded-[inherit]',
        enableQuickActions && 'flex gap-[12px]',
        enableQuickActions && (vertical === 'top' ? 'flex-col' : 'flex-col-reverse'),
        enableQuickActions && (horizontal === 'left' ? 'items-start' : 'items-end')
      )}
      style={{
        ...colorVars,
        ...(enableQuickActions && {
          paddingTop: vertical === 'top' ? previewOffsetY : 12,
          paddingBottom: vertical === 'bottom' ? previewOffsetY : 12,
          paddingLeft: horizontal === 'left' ? previewOffsetX : 0,
          paddingRight: horizontal === 'right' ? previewOffsetX : 0,
        }),
      }}
    >
      <div
        className={cn(
          'absolute inset-0 overflow-hidden rounded-[inherit] pointer-events-none text-xs font-medium leading-none',
          isDarkMode ? 'text-[color-mix(in_oklch,var(--primary)_60%,white)]' : 'text-primary'
        )}
        data-preview-theme={isDarkMode ? 'dark' : 'light'}
        aria-hidden="true"
      >
        {marginHighlights.x > 0 && (
          <div
            key={`x-${marginHighlights.x}`}
            aria-hidden="true"
            data-testid="launcher-preview-margin-x"
            className="launcher-preview-margin absolute inset-y-0 flex items-center justify-center"
            style={{ [horizontal]: 0, width: Math.max(previewOffsetX, 2) }}
          >
            <span
              className="relative shrink-0 whitespace-nowrap -rotate-90"
              style={{ [horizontal]: Math.max(0, (16 - previewOffsetX) / 2) }}
            >
              {buttonOffsetX} {buttonSizeUnit}
            </span>
          </div>
        )}
        {marginHighlights.y > 0 && (
          <div
            key={`y-${marginHighlights.y}`}
            aria-hidden="true"
            data-testid="launcher-preview-margin-y"
            className="launcher-preview-margin absolute inset-x-0 flex items-center justify-center"
            style={{ [vertical]: 0, height: Math.max(previewOffsetY, 2) }}
          >
            <span
              className="relative shrink-0 whitespace-nowrap"
              style={{ [vertical]: Math.max(0, (16 - previewOffsetY) / 2) }}
            >
              {buttonOffsetY} {buttonSizeUnit}
            </span>
          </div>
        )}
      </div>
      <div
        ref={wrapperRef}
        data-testid="launcher-preview-wrapper"
        className={
          enableQuickActions
            ? 'relative flex max-w-full'
            : cn(
                'absolute inline-block w-max transition-[top,left,translate] duration-300 ease-in-out motion-reduce:transition-none',
                horizontal !== 'left' && '-translate-x-full',
                vertical !== 'top' && '-translate-y-full'
              )
        }
        style={enableQuickActions ? undefined : positionStyle}
      >
        {/* Radii mirror the widget's own launcher, which does not use the Admin Console radius scale */}
        <button
          ref={buttonRef}
          aria-label={
            buttonText ||
            (open ? labels.close : (launcherFormLabel(forms, locale) ?? labels.launcher))
          }
          aria-haspopup={enableQuickActions ? 'menu' : undefined}
          aria-controls={open ? menuId : undefined}
          aria-expanded={enableQuickActions ? open : undefined}
          type="button"
          className={cn(
            'inline-flex cursor-pointer items-center justify-center gap-2 border-none text-sm font-medium',
            'bg-(--launcher-bg) text-(--launcher-fg) shadow-[0_4px_12px_rgb(0_0_0/0.15)]',
            'hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover)',
            'focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:focus-ring',
            'transition-[background-color,color,scale,box-shadow] duration-200',
            buttonShape === 'round'
              ? 'rounded-full p-(--launcher-padding)'
              : 'rounded-[8px] px-5 py-3',
            enableQuickActions && 'min-h-[44px] min-w-[44px] max-w-full wrap-anywhere',
            enableHoverScaleEffect &&
              !open &&
              'duration-300 hover:scale-110 hover:shadow-[0_8px_20px_rgb(0_0_0/0.25)]'
          )}
          style={{ '--launcher-padding': `${iconSizePx / 2}px` } as CSSProperties}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          onClick={() => {
            if (enableQuickActions) setMenuFocus(open ? null : 'first');
          }}
          onKeyDown={(event) => {
            if (!enableQuickActions) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setMenuFocus(event.key === 'ArrowUp' ? 'last' : 'first');
            }
          }}
        >
          {IconComponent && <IconComponent size={iconSizePx} strokeWidth={buttonIconStroke} />}
          {buttonText && <span>{buttonText}</span>}
        </button>

        {/* Tooltip */}
        {!open && tooltipEnabled && tooltipText && tooltipVisible && (
          <div
            ref={tooltipRef}
            data-testid="launcher-preview-tooltip"
            className={cn(
              'pointer-events-none absolute left-1/2 w-max max-w-[min(75vw,16rem)] wrap-anywhere',
              'translate-x-[calc(-50%+var(--tooltip-shift))] opacity-0 animate-tooltip-in',
              'rounded-[4px] bg-(--launcher-bg) px-3 py-1.5 font-widget text-xs font-normal text-(--launcher-fg) shadow-md',
              tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
            )}
            style={{ '--tooltip-shift': `${tooltipShift}px` } as CSSProperties}
          >
            {tooltipText}
          </div>
        )}
      </div>
      {enableQuickActions && (
        <QuickActionsPreview
          forms={forms}
          id={menuId}
          locale={locale}
          capture={capture}
          origin={`${vertical} ${horizontal}`}
          initialFocus={menuFocus}
          trigger={buttonRef}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}

export function WidgetLauncherPreview({
  categories,
  value,
  globalSettings,
  mode,
  locale = 'en',
  capture = { enableLiveAnnotation: true, enableScreenRecording: false },
}: {
  categories?: CategorySettings;
  value: WidgetLauncherButtonSettings;
  globalSettings: LauncherGlobals;
  mode?: 'light' | 'dark';
  locale?: LocaleCode;
  capture?: PreviewCapture;
}) {
  const effective = resolveLauncherSettings(value, globalSettings);
  const forms = categories && publicCategories(categories);
  const builtin = launcherFormLabel(forms, locale) ?? TOOLTIP_BUILTIN_PREVIEW[locale];
  const globalButtonText = globalSettings?.widgetLauncherButton.buttonText ?? null;
  const globalTooltipText = globalSettings?.widgetLauncherButton.tooltipText ?? null;
  return (
    <LauncherPreview
      key={String(effective.enableQuickActions)}
      {...effective}
      forms={forms}
      enableQuickActions={
        effective.enableQuickActions && !(forms?.length === 1 && forms[0].fields.media === 'hidden')
      }
      locale={locale}
      capture={capture}
      theme={mode ?? effective.theme}
      buttonText={resolveForPreview(value.buttonText, globalButtonText, null, locale)}
      tooltipText={
        resolveForPreview(value.tooltipText, globalTooltipText, { [locale]: builtin }, locale) ??
        builtin
      }
    />
  );
}
