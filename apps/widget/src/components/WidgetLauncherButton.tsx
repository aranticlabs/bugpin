import { localizeCategory, type CategoryItem } from '@shared/categories';
import {
  edgeTabLabel,
  edgeTabPosition,
  launcherColorVars,
  launcherFormDisplay,
  launcherFormLabel,
  launcherShifts,
  launcherSide,
} from '@shared/launcher-forms';
import { FileText, Image, MousePointerClick, Video, X, type LucideIcon } from 'lucide-preact';
import {
  Fragment,
  type ComponentChildren,
  type FunctionComponent,
  type JSX,
  type RefObject,
} from 'preact';
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Icon } from './Icon.js';
import { WidgetSurface } from './WidgetSurface.js';
import { cn } from '../lib/utils';
import { useEffectiveTheme } from '../hooks/use-effective-theme.js';
import { useLocale } from '../hooks/use-locale.js';
import { t } from '../i18n/index.js';
import { resolveLauncherText } from '../i18n/resolve-launcher-text.js';
import type { PublicWidgetLauncher } from '@shared/widget-profile-config';
import type { LocaleCode } from '@shared/types';
import { computeTooltipShift, LAUNCHER_TOOLTIP_DELAY_MS } from '@shared/tooltip-position.js';

interface WidgetLauncherButtonProps extends Omit<
  PublicWidgetLauncher,
  'visible' | 'showCaptureItems'
> {
  hidden?: boolean;
  otherLauncher?: RefObject<HTMLButtonElement>;
  menuId?: string;
  menuOpen?: boolean;
  onMenu?: (open: boolean) => void;
  categories?: CategoryItem[];
  onCategory?: (item: CategoryItem) => void;
  invitation?: ComponentChildren;
  hasPendingRecording?: boolean;
  launcherRef?: RefObject<HTMLButtonElement>;
  showCaptureItems?: boolean;
  onClick: () => void;
  onScreenshot?: () => void;
  onLiveAnnotation?: () => void;
  onRecording?: () => void;
}

export const WidgetLauncherButton: FunctionComponent<WidgetLauncherButtonProps> = ({
  hidden,
  otherLauncher,
  menuId = 'bugpin-launcher-menu',
  menuOpen,
  onMenu,
  invitation,
  position,
  launcherStyle,
  edgeSide = 'right',
  edgePosition,
  formDisplay,
  quickRate: _quickRate,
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
  enableHoverScaleEffect,
  tooltipEnabled,
  tooltipText,
  hasPendingRecording = false,
  launcherRef,
  categories,
  onCategory,
  showCaptureItems = false,
  onClick,
  onScreenshot,
  onLiveAnnotation,
  onRecording,
  ...colors
}) => {
  const activeLocale = useLocale();
  const [isHovered, setIsHovered] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipShift, setTooltipShift] = useState(0);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const internalRef = useRef<HTMLButtonElement>(null);
  const buttonRef = launcherRef ?? internalRef;
  const menuRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [initialFocus, updateFocus] = useState<'first' | 'last' | null>(null);
  function setInitialFocus(focus: 'first' | 'last' | null) {
    updateFocus(focus);
    onMenu?.(focus !== null);
  }
  const menuItems = launcherMenuItems({
    locale: activeLocale,
    categories,
    menuIcons,
    onCategory,
    onReport: onClick,
    onScreenshot,
    onLiveAnnotation,
    onRecording,
  });
  const hasMenu =
    showCaptureItems &&
    !!(
      (onCategory && categories && categories.length > 1) ||
      onScreenshot ||
      onLiveAnnotation ||
      onRecording
    );
  const expanded = hasMenu && (menuOpen ?? initialFocus !== null);
  const effectiveTheme = useEffectiveTheme(theme);
  const isDarkMode = effectiveTheme === 'dark';
  const edge = launcherStyle === 'edge';
  const drawer = launcherFormDisplay({ launcherStyle, formDisplay }) === 'drawer';
  const drawerOpen = drawer && expanded;
  const resolvedButtonText =
    resolveLauncherText(
      buttonText.project,
      buttonText.global,
      activeLocale,
      buttonText.builtin?.[activeLocale] ?? null
    ) ||
    (edge && edgeTabLabel(categories, activeLocale));
  const formLabel = launcherFormLabel(categories, activeLocale);
  const tooltipBuiltinForActive = formLabel ?? tooltipText.builtin?.[activeLocale] ?? null;
  const resolvedTooltipText =
    resolveLauncherText(
      tooltipText.project,
      tooltipText.global,
      activeLocale,
      tooltipBuiltinForActive
    ) ??
    formLabel ??
    t('tooltip.launcher');

  useLayoutEffect(() => {
    if (!expanded) updateFocus(null);
    const menu = menuRef.current;
    const root = wrapper.current;
    if (!menu || !root) return;
    menu.querySelector<HTMLButtonElement>(`button:${initialFocus ?? 'first'}-child`)?.focus();
    const dismissOutside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(root) && !(drawerRef.current && path.includes(drawerRef.current)))
        setInitialFocus(null);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [expanded, initialFocus]);

  function handleKeyDown(event: JSX.TargetedKeyboardEvent<HTMLDivElement>) {
    const { key, target } = event;
    const menu = menuRef.current;
    const arrow = key === 'ArrowDown' || key === 'ArrowUp';
    if (arrow && !menu) {
      setInitialFocus(key === 'ArrowDown' ? 'first' : 'last');
    } else if (menu && (arrow || key === 'Home' || key === 'End')) {
      const items = Array.from(menu.querySelectorAll('button'));
      const index = items.findIndex((item) => item === target);
      const last = items.length - 1;
      if (key === 'Home') items[0].focus();
      if (key === 'End') items[last].focus();
      if (key === 'ArrowUp') (items[index - 1] ?? items[last]).focus();
      if (key === 'ArrowDown') (items[index + 1] ?? items[0]).focus();
    } else if (menu && key === 'Escape') {
      setInitialFocus(null);
      buttonRef.current?.focus();
    } else if (menu && drawerOpen && key === 'Tab') {
      // The drawer is modal, so Tab moves between its close button and the menu.
      const close = drawerRef.current?.querySelector<HTMLButtonElement>('[data-drawer-close]');
      if (target === close) menu.querySelector<HTMLButtonElement>('button')?.focus();
      else close?.focus();
    } else {
      // Keep the focused item mounted until the browser has moved focus.
      if (menu && key === 'Tab') {
        setTimeout(() => {
          if (menuRef.current === menu) setInitialFocus(null);
        }, 0);
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  useEffect(() => {
    if (!isHovered || expanded) {
      setTooltipVisible(false);
      return;
    }
    const timer = setTimeout(() => setTooltipVisible(true), LAUNCHER_TOOLTIP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isHovered, expanded]);

  // Shift the tooltip sideways so it stays inside the window.
  useEffect(() => {
    if (tooltipVisible && tooltipRef.current && buttonRef.current) {
      const tooltip = tooltipRef.current;
      const button = buttonRef.current;

      // Wait a frame so the tooltip has been laid out before measuring it
      requestAnimationFrame(() => {
        const buttonRect = button.getBoundingClientRect();
        setTooltipShift(
          computeTooltipShift(
            buttonRect.left + buttonRect.width / 2,
            tooltip.getBoundingClientRect().width,
            0,
            window.innerWidth
          )
        );
      });
    }
  }, [tooltipVisible, resolvedTooltipText]);

  const ariaLabel =
    resolvedButtonText || (expanded ? t('launcher.closeMenu') : (formLabel ?? t('aria.launcher')));
  const [vertical, horizontal] = edge ? ['top', edgeSide] : position.split('-');
  const alignment = edgeTabPosition(edgePosition);
  useLayoutEffect(() => {
    const target = wrapper.current;
    const other = otherLauncher?.current;
    if (!other || !target) return;
    const anchor = hidden ? target.firstElementChild : target;
    if (!anchor) return;
    const shift = '--bugpin-launcher-shift';
    const first = other.parentElement;
    const reset = () => {
      first?.style.removeProperty(shift);
      target.style.removeProperty(shift);
    };
    const place = () => {
      reset();
      const offsets = launcherShifts(
        other.getBoundingClientRect(),
        anchor.getBoundingClientRect(),
        0,
        window.innerHeight,
        vertical === 'bottom',
        hidden
      );
      if (!offsets) return;
      if (offsets[0]) first?.style.setProperty(shift, offsets[0] + 'px');
      target.style.setProperty(shift, offsets[1] + 'px');
    };
    place();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    observer?.observe(anchor);
    observer?.observe(other);
    window.addEventListener('resize', place);
    return () => {
      reset();
      observer?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [
    otherLauncher,
    position,
    edge,
    edgeSide,
    edgePosition,
    buttonOffsetX,
    buttonOffsetY,
    buttonSizeUnit,
    hidden,
  ]);
  const tooltipBelow = edge ? edgePosition !== 'lower' : vertical === 'top';
  const offset = (side: string, value: number) =>
    `calc(${value}${buttonSizeUnit} + env(safe-area-inset-${side}, 0px))`;
  const x = offset(horizontal, edge ? 0 : buttonOffsetX);
  const drawerSide = launcherSide({ launcherStyle, edgeSide, position });
  const y = edge ? alignment : offset(vertical, buttonOffsetY);
  const anchorY = alignment.replace('%', 'dvh');
  const panelStyle = edge
    ? {
        [horizontal]: 'calc(100% + 12px)',
        top: hidden ? alignment : `calc(${alignment} - var(--bugpin-launcher-shift, 0px))`,
        translate: hidden
          ? '0 -' + alignment
          : `0 clamp(8px - ${anchorY}, var(--bugpin-launcher-shift, 0px) - ${alignment}, 100dvh - ${anchorY} - 100% - 8px)`,
        maxHeight: 'calc(100dvh - 32px)',
        maxWidth: `calc(100vw - ${x} - 100% - 20px)`,
      }
    : {
        [horizontal]: 0,
        [vertical]: 'calc(100% + 12px)',
        maxHeight: `calc(100dvh - ${y} - 100% - 20px ${tooltipBelow ? '-' : '+'} var(--bugpin-launcher-shift, 0px))`,
      };
  const iconSize = `${buttonIconSize}${buttonSizeUnit}`;

  return (
    <>
      {drawerOpen && (
        <WidgetSurface
          drawer={drawerSide}
          size="sm"
          panel={{
            ref: drawerRef,
            id: menuId,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': menuId + '-title',
            onKeyDown: handleKeyDown,
            class: 'p-5',
          }}
        >
          <div class="flex items-center justify-between gap-3">
            <h1 id={menuId + '-title'}>{t('launcher.choose')}</h1>
            <button
              type="button"
              data-drawer-close
              aria-label={t('aria.close')}
              class="inline-flex h-9 w-9 items-center justify-center rounded border-none bg-transparent text-foreground cursor-pointer hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setInitialFocus(null);
                buttonRef.current?.focus();
              }}
            >
              <X size={20} />
            </button>
          </div>
          <div
            ref={menuRef}
            role="menu"
            aria-labelledby={menuId + '-title'}
            class="mt-4 flex flex-col gap-2"
          >
            {menuItems.map(({ icon, label, description, action, divider }) => (
              <Fragment key={label}>
                {divider && <div role="separator" class="my-1 h-px bg-border" />}
                <MenuItem
                  class="flex items-start gap-3 p-3 rounded border border-solid border-border bg-transparent text-left text-foreground cursor-pointer hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setInitialFocus(null);
                    action();
                  }}
                >
                  <span aria-hidden="true" class="shrink-0 text-primary">
                    <LauncherMenuIcon icon={icon} size={22} />
                  </span>
                  <span class="min-w-0 break-words">
                    <span class="block text-sm font-medium">{label}</span>
                    {description && (
                      <span class="block text-sm text-muted-foreground">{description}</span>
                    )}
                  </span>
                </MenuItem>
              </Fragment>
            ))}
          </div>
        </WidgetSurface>
      )}
      <div
        ref={wrapper}
        class={cn(
          'fixed z-top',
          drawerOpen && edge && 'bugpin-drawer-shift',
          drawerOpen && !edge && 'opacity-0 pointer-events-none'
        )}
        style={{
          [vertical]: y,
          [horizontal]: edge ? `calc(var(--bugpin-drawer-offset, 0px) + ${x})` : x,
          transition: edge ? `${horizontal} 0.3s ease-out` : undefined,
          translate: edge
            ? `0 calc(var(--bugpin-launcher-shift, 0px) - ${alignment})`
            : '0 var(--bugpin-launcher-shift, 0px)',
          ...launcherColorVars(colors, isDarkMode),
          zIndex: !expanded && onMenu && !invitation ? 2147483646 : undefined,
        }}
        onKeyDown={hasMenu ? handleKeyDown : undefined}
      >
        {!hidden && (
          <button
            ref={buttonRef}
            class={cn(
              'group/launcher relative flex items-center justify-center gap-2 border-none text-sm font-medium cursor-pointer shadow-lg transition-all duration-200',
              'bg-(--launcher-bg) text-(--launcher-fg) hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover)',
              edge
                ? [
                    'flex-col min-w-11 px-2 py-3',
                    horizontal === 'right' ? 'rounded-l-lg' : 'rounded-r-lg',
                  ]
                : buttonShape === 'round'
                  ? 'rounded-full'
                  : 'rounded-lg px-5 py-3',
              !edge &&
                enableHoverScaleEffect &&
                !expanded &&
                'hover:scale-110 hover:shadow-xl active:scale-105'
            )}
            style={
              !edge && buttonShape === 'round'
                ? { padding: `${buttonIconSize / 2}${buttonSizeUnit}` }
                : undefined
            }
            onClick={hasMenu ? () => setInitialFocus(expanded ? null : 'first') : onClick}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            aria-label={ariaLabel}
            aria-haspopup={hasMenu ? 'menu' : undefined}
            aria-expanded={hasMenu ? expanded : undefined}
            aria-controls={expanded ? menuId : undefined}
          >
            {expanded ? (
              <X size={iconSize} strokeWidth={buttonIconStroke} />
            ) : (
              buttonIcon && (
                <Icon name={buttonIcon} size={iconSize} strokeWidth={buttonIconStroke} />
              )
            )}
            {resolvedButtonText && (
              <span
                class={
                  edge
                    ? '[writing-mode:vertical-rl] max-h-[min(160px,50dvh-72px)] truncate'
                    : undefined
                }
              >
                {resolvedButtonText}
              </span>
            )}
            {hasPendingRecording && (
              <span
                data-testid="bugpin-pending-recording"
                class="absolute top-0 right-0 w-3 h-3 rounded-full bg-destructive border-2 border-solid border-(--launcher-bg) group-hover/launcher:border-(--launcher-bg-hover) group-focus-visible/launcher:border-(--launcher-bg-hover)"
                aria-hidden="true"
              />
            )}
          </button>
        )}

        {invitation && (
          <div
            hidden={expanded}
            class="absolute overflow-y-auto rounded-lg shadow-lg"
            style={{
              ...panelStyle,
              width: `min(320px, 100vw - ${x} - 8px)`,
            }}
          >
            {invitation}
          </div>
        )}
        {expanded && !drawer && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={t('launcher.choose')}
            class="absolute grid gap-px overflow-y-auto rounded-[15px] p-[5px] shadow-lg bg-(--launcher-bg) text-(--launcher-fg) animate-[bugpin-actions_140ms_ease-out]"
            style={{
              ...panelStyle,
              ...(menuColors && launcherColorVars(menuColors, isDarkMode)),
              transformOrigin: `${horizontal} ${edge ? alignment : vertical}`,
              width: `min(224px, 100vw - ${x} - 4px)`,
            }}
          >
            {menuItems.map(({ icon, label, action }) => (
              <MenuItem
                class="flex items-center min-h-11 gap-[11px] px-3 rounded-[10px] cursor-pointer text-left text-sm font-medium wrap-anywhere hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:outline-2 focus-visible:-outline-offset-3"
                onClick={() => {
                  setInitialFocus(null);
                  action();
                }}
              >
                <LauncherMenuIcon icon={icon} size={18} />
                <span>{label}</span>
              </MenuItem>
            ))}
          </div>
        )}

        {!invitation && !expanded && tooltipEnabled && resolvedTooltipText && tooltipVisible && (
          <div
            ref={tooltipRef}
            role="tooltip"
            class={cn(
              'absolute left-1/2 translate-x-[calc(-50%+var(--tooltip-shift))] px-3 py-1.5 text-xs rounded w-max max-w-[min(90vw,384px)] wrap-anywhere pointer-events-none z-top opacity-0 animate-[bugpin-tooltip-fade-in_0.2s_ease-in-out_forwards] shadow-md bg-(--launcher-bg) text-(--launcher-fg)',
              tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
            )}
            style={{ '--tooltip-shift': `${tooltipShift}px` }}
          >
            {resolvedTooltipText}
          </div>
        )}
      </div>
    </>
  );
};

export interface LauncherMenuItem {
  icon: string | LucideIcon;
  label: string;
  description?: string;
  action: () => void;
  divider?: boolean;
}

export function launcherMenuItems({
  locale,
  categories,
  menuIcons,
  onCategory,
  onReport,
  onScreenshot,
  onLiveAnnotation,
  onRecording,
}: {
  locale: LocaleCode;
  categories?: CategoryItem[];
  menuIcons?: PublicWidgetLauncher['menuIcons'];
  onCategory?: (item: CategoryItem) => void;
  onReport?: () => void;
  onScreenshot?: () => void;
  onLiveAnnotation?: () => void;
  onRecording?: () => void;
}): LauncherMenuItem[] {
  const forms: LauncherMenuItem[] =
    categories?.length && onCategory
      ? categories.map((item) => {
          const text = localizeCategory(item, locale);
          return {
            icon: typeof menuIcons?.[item.id] === 'string' ? menuIcons[item.id] : item.icon,
            label: text.label,
            description: text.description,
            action: () => onCategory(item),
          };
        })
      : onReport
        ? [
            {
              icon: FileText,
              label: launcherFormLabel(categories, locale) ?? t('launcher.report'),
              action: onReport,
            },
          ]
        : [];
  const capture: [string | LucideIcon, string, (() => void) | undefined][] = [
    [menuIcons?.['@screenshot'] ?? Image, t('screenshot.alt'), onScreenshot],
    [menuIcons?.['@live'] ?? MousePointerClick, t('dialog.tabs.liveAnnotation'), onLiveAnnotation],
    [menuIcons?.['@recording'] ?? Video, t('launcher.recording'), onRecording],
  ];
  const captureItems = capture.flatMap(([icon, label, action]) =>
    action ? [{ icon, label, action }] : []
  );
  return [
    ...forms,
    ...captureItems.map((item, index) => ({ ...item, divider: index === 0 && !!forms.length })),
  ];
}

export function LauncherMenuIcon({
  icon: ItemIcon,
  size,
}: {
  icon: string | LucideIcon;
  size: number;
}) {
  return typeof ItemIcon === 'string' ? (
    <Icon name={ItemIcon} size={size} />
  ) : (
    <ItemIcon size={size} />
  );
}

// Menu items use a roving tab stop: only the focused item is reachable with Tab.
function MenuItem(props: JSX.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      type="button"
      role="menuitem"
      tabIndex={-1}
      onFocus={(event) => {
        event.currentTarget.tabIndex = 0;
      }}
      onBlur={(event) => {
        event.currentTarget.tabIndex = -1;
      }}
    />
  );
}
