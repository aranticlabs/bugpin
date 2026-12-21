import { localizeCategory, type CategoryItem } from '@shared/categories';
import {
  availableCaptureItems,
  edgeTabLabel,
  edgeTabPosition,
  launcherColorVars,
  launcherFormDisplay,
  launcherFormLabel,
  launcherSide,
  type LauncherCaptureItem,
} from '@shared/launcher-forms';
import {
  useCallback,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { FileText, Image, MousePointerClick, Video, X } from 'lucide-react';
import { categoryIcons } from '../../categories/CategoryDialog';
import { cn } from '../../../lib/utils';
import { resolveForPreview } from '../../../lib/localizedPreview';
import { computeTooltipShift, LAUNCHER_TOOLTIP_DELAY_MS } from '@shared/tooltip-position';
import type { GlobalScreenshotSettings, LocaleCode } from '@shared/types';
import { LauncherMenuPreview, type PreviewAction } from './LauncherMenuPreview';
import { AVAILABLE_ICONS, LAUNCHER_MENU_LABELS, TOOLTIP_BUILTIN_PREVIEW } from './constants';
import { splitPosition, toPx } from './sizing';
import type { ProfileLauncher } from '@shared/widget-profiles';

// The preview box is much smaller than a real page, so large offsets are capped to keep the button visible.
const MAX_PREVIEW_OFFSET_PX = 64;

const captureItemIcons = { screenshot: Image, live: MousePointerClick, recording: Video };

interface PreviewFlow {
  forms?: CategoryItem[];
  onOpen?: (item: CategoryItem, fromDrawer?: boolean) => void;
  captureItems?: LauncherCaptureItem[];
  onCaptureItem?: (action: LauncherCaptureItem) => void;
  panel?: ReactNode;
  onClosePanel?: () => void;
  blocked?: boolean;
  inFlow?: boolean;
  anchorRef?: RefObject<HTMLDivElement | null>;
  drawerSurface?: CSSProperties;
  sheet?: boolean;
}
interface LauncherPreviewProps
  extends PreviewFlow, Omit<ProfileLauncher, 'buttonText' | 'tooltipText'> {
  locale: LocaleCode;
  buttonText: string | null;
  tooltipText: string | null;
}

function LauncherPreview({
  position,
  launcherStyle,
  edgeSide = 'right',
  edgePosition,
  buttonText,
  buttonShape,
  buttonIcon,
  buttonIconSize,
  buttonIconStroke,
  buttonOffsetX,
  buttonOffsetY,
  buttonSizeUnit,
  theme,
  menuColors,
  menuIcons,
  hiddenCaptureItems,
  enableHoverScaleEffect,
  showCaptureItems,
  inFlow,
  anchorRef,
  captureItems = [],
  onCaptureItem,
  panel,
  onClosePanel,
  blocked,
  onOpen,
  locale,
  forms,
  tooltipEnabled,
  tooltipText,
  formDisplay,
  quickRate: _quickRate,
  drawerSurface,
  sheet,
  ...colors
}: LauncherPreviewProps) {
  const menuId = useId();
  const [menuFocus, setMenuFocus] = useState<'first' | 'last' | null>(null);
  const dismiss = useCallback(() => setMenuFocus(null), []);
  const labels = LAUNCHER_MENU_LABELS[locale];
  const actions: PreviewAction[] = forms?.length
    ? forms.map((item) => {
        const { label, description } = localizeCategory(item, locale);
        return {
          label,
          description,
          icon: categoryIcons[
            typeof menuIcons?.[item.id] === 'string' ? menuIcons[item.id] : item.icon
          ],
          select: (fromDrawer?: boolean) => onOpen?.(item, fromDrawer),
        };
      })
    : [{ label: labels.report, icon: FileText, select: () => {} }];
  if (showCaptureItems) {
    for (const action of captureItems) {
      if (hiddenCaptureItems?.includes(action)) continue;
      const icon = menuIcons?.['@' + action];
      actions.push({
        label: labels[action],
        icon: icon ? categoryIcons[icon] : captureItemIcons[action],
        select: () => onCaptureItem?.(action),
      });
    }
  }
  const hasMenu = !blocked && actions.length > 1;
  const edge = launcherStyle === 'edge';
  const useFlowLayout = edge || !!anchorRef || inFlow || hasMenu || !!panel;
  const open = hasMenu && menuFocus !== null;
  const drawer =
    launcherFormDisplay({ launcherStyle, formDisplay }) === 'drawer'
      ? launcherSide({ launcherStyle, edgeSide, position })
      : undefined;
  const drawerOpen = !!drawer && open && !panel;
  const [isHovered, setIsHovered] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipShift, setTooltipShift] = useState(0);
  const localRef = useRef<HTMLDivElement>(null);
  const wrapperRef = anchorRef ?? localRef;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const showingPanel = useRef(false);
  useLayoutEffect(() => {
    if (showingPanel.current && !panel) buttonRef.current?.focus({ preventScroll: true });
    showingPanel.current = !!panel;
  }, [panel]);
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
    if (!isHovered || open || blocked) {
      setTooltipVisible(false);
      return;
    }
    const timer = setTimeout(() => setTooltipVisible(true), LAUNCHER_TOOLTIP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isHovered, open, blocked]);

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

  const iconSizePx = toPx(buttonIconSize, buttonSizeUnit);

  // Get the icon component
  const IconComponent = open ? X : AVAILABLE_ICONS.find((i) => i.value === buttonIcon)?.icon;

  const tooltipBelow = edge ? edgePosition !== 'lower' : position.startsWith('top');
  const { vertical, horizontal } = edge
    ? { vertical: 'top', horizontal: edgeSide }
    : splitPosition(position);
  const alignment = edgeTabPosition(edgePosition);
  const edgeStyle = edge && !inFlow ? { top: alignment, translate: '0 -' + alignment } : undefined;
  const previewOffsetX = Math.min(offsetX, MAX_PREVIEW_OFFSET_PX);
  const previewOffsetY = Math.min(offsetY, MAX_PREVIEW_OFFSET_PX);
  const positionStyle = {
    top: vertical === 'top' ? `${previewOffsetY}px` : `calc(100% - ${previewOffsetY}px)`,
    left: horizontal === 'left' ? `${previewOffsetX}px` : `calc(100% - ${previewOffsetX}px)`,
    maxWidth: `calc(100% - ${previewOffsetX}px)`,
  };

  const overlay =
    panel ??
    (hasMenu && (
      <LauncherMenuPreview
        actions={actions}
        colors={menuColors && (launcherColorVars(menuColors, isDarkMode) as CSSProperties)}
        id={menuId}
        locale={locale}
        origin={edge ? `${horizontal} ${alignment}` : `${vertical} ${horizontal}`}
        initialFocus={menuFocus}
        trigger={buttonRef}
        onDismiss={dismiss}
        drawer={drawer}
        sheet={sheet}
        surface={drawerSurface}
      />
    ));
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
        'rounded-[inherit]',
        !anchorRef && 'relative min-h-[inherit]',
        anchorRef && 'pointer-events-none absolute inset-0 min-w-0',
        anchorRef && (open || panel ? 'z-10' : tooltipVisible && 'z-5'),
        useFlowLayout && 'flex gap-[12px]',
        edge && (inFlow ? 'items-center' : 'items-start'),
        edge && horizontal === 'right' && 'flex-row-reverse',
        useFlowLayout && !edge && (vertical === 'top' ? 'flex-col' : 'flex-col-reverse'),
        useFlowLayout && !edge && (horizontal === 'left' ? 'items-start' : 'items-end')
      )}
      style={{
        ...launcherColorVars(colors, isDarkMode),
        ...(useFlowLayout &&
          !edge && {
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
        {!edge && marginHighlights.x > 0 && (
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
        {!edge && marginHighlights.y > 0 && (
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
        className={cn(
          drawerOpen && (edge && !sheet ? 'z-20' : 'opacity-0'),
          useFlowLayout
            ? 'pointer-events-auto relative flex max-w-full shrink-0 transition-[margin] duration-300 motion-reduce:transition-none'
            : cn(
                'absolute inline-block w-max transition-[top,left,translate] duration-300 ease-in-out motion-reduce:transition-none',
                horizontal !== 'left' && '-translate-x-full',
                vertical !== 'top' && '-translate-y-full'
              )
        )}
        style={{
          ...(useFlowLayout ? edgeStyle : positionStyle),
          ...(drawerOpen &&
            edge &&
            !sheet && {
              [horizontal === 'right' ? 'marginRight' : 'marginLeft']:
                'min(560px, calc(100% - 44px))',
            }),
        }}
      >
        {/* Radii mirror the widget's own launcher, which does not use the Admin Console radius scale */}
        <button
          ref={buttonRef}
          disabled={blocked && !panel}
          aria-label={
            buttonText ||
            (open ? labels.close : (launcherFormLabel(forms, locale) ?? labels.launcher))
          }
          aria-haspopup={hasMenu ? 'menu' : undefined}
          aria-controls={open ? menuId : undefined}
          aria-expanded={hasMenu ? open : undefined}
          type="button"
          className={cn(
            'inline-flex cursor-pointer items-center justify-center gap-2 border-none text-sm font-medium',
            'bg-(--launcher-bg) text-(--launcher-fg) shadow-[0_4px_12px_rgb(0_0_0/0.15)]',
            'hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover)',
            'focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:focus-ring',
            'transition-[background-color,color,scale,box-shadow] duration-200',
            edge
              ? [
                  'flex-col min-w-11 px-2 py-3',
                  horizontal === 'right' ? 'rounded-l-[8px]' : 'rounded-r-[8px]',
                ]
              : buttonShape === 'round'
                ? 'rounded-full p-(--launcher-padding)'
                : 'rounded-[8px] px-5 py-3',
            hasMenu && 'min-h-[44px] min-w-[44px]',
            useFlowLayout && 'max-w-full wrap-anywhere',
            !edge &&
              enableHoverScaleEffect &&
              !open &&
              'duration-300 hover:scale-110 hover:shadow-[0_8px_20px_rgb(0_0_0/0.25)]'
          )}
          style={{ '--launcher-padding': `${iconSizePx / 2}px` } as CSSProperties}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          onClick={() => {
            if (panel) onClosePanel?.();
            else if (open) dismiss();
            else if (hasMenu) setMenuFocus('first');
            else actions[0].select();
          }}
          onKeyDown={(event) => {
            if (!hasMenu) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setMenuFocus(event.key === 'ArrowUp' ? 'last' : 'first');
            }
          }}
        >
          {IconComponent && <IconComponent size={iconSizePx} strokeWidth={buttonIconStroke} />}
          {buttonText && (
            <span
              className={edge ? '[writing-mode:vertical-rl] max-h-[134px] truncate' : undefined}
            >
              {buttonText}
            </span>
          )}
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
      {edge && overlay && !drawerOpen ? (
        <div className="relative flex min-w-0 max-h-[calc(100%-2rem)]" style={edgeStyle}>
          {overlay}
        </div>
      ) : (
        overlay
      )}
    </div>
  );
}

export function WidgetLauncherPreview({
  forms,
  value,
  mode,
  locale = 'en',
  capture = { enableLiveAnnotation: true, enableScreenRecording: false },
  captureItems,
  tabLabel,
  ...flow
}: PreviewFlow & {
  value: ProfileLauncher;
  tabLabel?: string;
  mode?: 'light' | 'dark';
  locale?: LocaleCode;
  capture?: Pick<GlobalScreenshotSettings, 'enableScreenRecording' | 'enableLiveAnnotation'>;
}) {
  const builtin = launcherFormLabel(forms, locale) ?? TOOLTIP_BUILTIN_PREVIEW[locale];
  if (!value.visible) return null;
  return (
    <LauncherPreview
      key={String(value.showCaptureItems)}
      {...value}
      {...flow}
      forms={forms}
      captureItems={captureItems ?? availableCaptureItems(forms, capture)}
      locale={locale}
      theme={mode ?? value.theme}
      buttonText={
        resolveForPreview(value.buttonText, null, locale) ||
        (value.launcherStyle === 'edge' ? (tabLabel ?? edgeTabLabel(forms, locale)) : null)
      }
      tooltipText={resolveForPreview(value.tooltipText, { [locale]: builtin }, locale) ?? builtin}
    />
  );
}
