import { localizeCategory, type CategoryItem } from '@shared/categories';
import { launcherFormLabel } from '@shared/launcher-forms';
import { FileText, Image, MousePointerClick, Video, X } from 'lucide-preact';
import type { ComponentChildren, FunctionComponent, JSX, RefObject } from 'preact';
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Icon } from './Icon.js';
import { cn } from '../lib/utils';
import { useEffectiveTheme } from '../hooks/use-effective-theme.js';
import { useLocale } from '../hooks/use-locale.js';
import { t } from '../i18n/index.js';
import { resolveLauncherText } from '../i18n/resolve-launcher-text.js';
import type { LauncherTextBundle } from '../config.js';
import { computeTooltipShift, LAUNCHER_TOOLTIP_DELAY_MS } from '@shared/tooltip-position.js';

interface WidgetLauncherButtonProps {
  categories?: CategoryItem[];
  onCategory?: (id: string) => void;
  invitation?: ComponentChildren;
  position: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  buttonText: LauncherTextBundle;
  buttonShape: 'round' | 'rectangle';
  buttonIcon: string | null;
  buttonIconSize: number;
  buttonIconStroke: number;
  buttonOffsetX: number;
  buttonOffsetY: number;
  buttonSizeUnit: 'px' | 'rem';
  theme: 'auto' | 'light' | 'dark';
  lightButtonColor: string;
  lightTextColor: string;
  lightButtonHoverColor: string;
  lightTextHoverColor: string;
  darkButtonColor: string;
  darkTextColor: string;
  darkButtonHoverColor: string;
  darkTextHoverColor: string;
  enableHoverScaleEffect: boolean;
  tooltipEnabled: boolean;
  tooltipText: LauncherTextBundle;
  hasPendingRecording?: boolean;
  launcherRef?: RefObject<HTMLButtonElement>;
  enableQuickActions?: boolean;
  onClick: () => void;
  onScreenshot?: () => void;
  onLiveAnnotation?: () => void;
  onRecording?: () => void;
}

// rem resolves against the host page's root font size, even inside the Shadow DOM.
// The safe-area inset is 0 unless the host page opts in with viewport-fit=cover.
function getPositionStyle(
  position: WidgetLauncherButtonProps['position'],
  offsetX: number,
  offsetY: number,
  unit: WidgetLauncherButtonProps['buttonSizeUnit']
): Record<string, string> {
  const [vertical, horizontal] = position.split('-');
  return {
    [vertical]: `calc(${offsetY}${unit} + env(safe-area-inset-${vertical}, 0px))`,
    [horizontal]: `calc(${offsetX}${unit} + env(safe-area-inset-${horizontal}, 0px))`,
  };
}

export const WidgetLauncherButton: FunctionComponent<WidgetLauncherButtonProps> = ({
  invitation,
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
  tooltipEnabled,
  tooltipText,
  hasPendingRecording = false,
  launcherRef,
  categories,
  onCategory,
  enableQuickActions = false,
  onClick,
  onScreenshot,
  onLiveAnnotation,
  onRecording,
}) => {
  const activeLocale = useLocale();
  const [isHovered, setIsHovered] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipShift, setTooltipShift] = useState(0);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const internalRef = useRef<HTMLButtonElement>(null);
  const buttonRef = launcherRef ?? internalRef;
  const menuRef = useRef<HTMLDivElement>(null);
  const [initialFocus, setInitialFocus] = useState<'first' | 'last' | null>(null);
  const formActions =
    enableQuickActions && categories && categories.length > 1 && onCategory
      ? categories.map(
          (item) =>
            [
              item.icon,
              localizeCategory(item, activeLocale).label,
              () => onCategory(item.id),
            ] as const
        )
      : undefined;
  const hasMenu =
    enableQuickActions && !!(formActions || onScreenshot || onLiveAnnotation || onRecording);
  const expanded = hasMenu && initialFocus !== null;
  const effectiveTheme = useEffectiveTheme(theme);
  const isDarkMode = effectiveTheme === 'dark';
  const resolvedButtonText = resolveLauncherText(
    buttonText.project,
    buttonText.global,
    activeLocale,
    buttonText.builtin?.[activeLocale] ?? null
  );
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
    if (!hasMenu) setInitialFocus(null);
    const menu = menuRef.current;
    const wrapper = menu?.parentElement;
    if (!menu || !wrapper) return;
    menu.querySelector<HTMLButtonElement>(`button:${initialFocus}-child`)?.focus();
    const dismissOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(wrapper)) setInitialFocus(null);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [hasMenu, initialFocus]);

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

  const launcherVars = {
    '--launcher-bg': isDarkMode ? darkButtonColor : lightButtonColor,
    '--launcher-bg-hover': isDarkMode ? darkButtonHoverColor : lightButtonHoverColor,
    '--launcher-fg': isDarkMode ? darkTextColor : lightTextColor,
    '--launcher-fg-hover': isDarkMode ? darkTextHoverColor : lightTextHoverColor,
  };
  const ariaLabel =
    resolvedButtonText || (expanded ? t('launcher.closeMenu') : (formLabel ?? t('aria.launcher')));
  const tooltipBelow = position.startsWith('top');
  const [vertical, horizontal] = position.split('-');
  const offsets = getPositionStyle(position, buttonOffsetX, buttonOffsetY, buttonSizeUnit);
  const iconSize = `${buttonIconSize}${buttonSizeUnit}`;

  return (
    <div
      class="fixed z-top"
      style={{ ...offsets, ...launcherVars }}
      onKeyDown={hasMenu ? handleKeyDown : undefined}
    >
      <button
        ref={buttonRef}
        class={cn(
          'group/launcher relative flex items-center justify-center gap-2 border-none text-sm font-medium cursor-pointer shadow-lg transition-all duration-200',
          'bg-(--launcher-bg) text-(--launcher-fg) hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover)',
          buttonShape === 'round' ? 'rounded-full' : 'rounded-lg px-5 py-3',
          enableHoverScaleEffect && !expanded && 'hover:scale-110 hover:shadow-xl active:scale-105'
        )}
        style={
          buttonShape === 'round'
            ? { padding: `${buttonIconSize / 2}${buttonSizeUnit}` }
            : undefined
        }
        onClick={hasMenu ? () => setInitialFocus(expanded ? null : 'first') : onClick}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        aria-label={ariaLabel}
        aria-haspopup={hasMenu ? 'menu' : undefined}
        aria-expanded={hasMenu ? expanded : undefined}
        aria-controls={expanded ? 'bugpin-quick-actions' : undefined}
      >
        {expanded ? (
          <X size={iconSize} strokeWidth={buttonIconStroke} />
        ) : (
          buttonIcon && <Icon name={buttonIcon} size={iconSize} strokeWidth={buttonIconStroke} />
        )}
        {resolvedButtonText && <span>{resolvedButtonText}</span>}
        {hasPendingRecording && (
          <span
            data-testid="bugpin-pending-recording"
            class="absolute top-0 right-0 w-3 h-3 rounded-full bg-destructive border-2 border-solid border-(--launcher-bg) group-hover/launcher:border-(--launcher-bg-hover) group-focus-visible/launcher:border-(--launcher-bg-hover)"
            aria-hidden="true"
          />
        )}
      </button>

      {invitation && (
        <div
          hidden={expanded}
          class="absolute overflow-y-auto rounded-lg shadow-lg"
          style={{
            [horizontal]: 0,
            [vertical]: 'calc(100% + 12px)',
            width: `min(320px, 100vw - ${offsets[horizontal]} - 8px)`,
            maxHeight: `calc(100dvh - ${offsets[vertical]} - 100% - 20px)`,
          }}
        >
          {invitation}
        </div>
      )}
      {expanded && (
        <div
          ref={menuRef}
          id="bugpin-quick-actions"
          role="menu"
          aria-label={t('launcher.quickActions')}
          class="absolute grid gap-px overflow-y-auto rounded-[15px] p-[5px] shadow-lg bg-(--launcher-bg) text-(--launcher-fg) animate-[bugpin-actions_140ms_ease-out]"
          style={{
            [horizontal]: 0,
            [vertical]: 'calc(100% + 12px)',
            transformOrigin: `${vertical} ${horizontal}`,
            width: `min(192px, 100vw - ${offsets[horizontal]} - 4px)`,
            maxHeight: `calc(100dvh - ${offsets[vertical]} - 100% - 16px)`,
          }}
        >
          {(
            [
              ...(formActions ?? [[FileText, formLabel ?? t('launcher.report'), onClick] as const]),
              // Share the existing singular feature names across the launcher and dialog.
              [Image, t('screenshot.alt'), onScreenshot],
              [MousePointerClick, t('dialog.tabs.liveAnnotation'), onLiveAnnotation],
              [Video, t('launcher.recording'), onRecording],
            ] as const
          ).map(
            ([ActionIcon, label, action]) =>
              action && (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onFocus={(event) => {
                    event.currentTarget.tabIndex = 0;
                  }}
                  onBlur={(event) => {
                    event.currentTarget.tabIndex = -1;
                  }}
                  class="flex items-center min-h-11 gap-[11px] px-3 rounded-[10px] cursor-pointer text-left text-sm font-medium wrap-anywhere hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:outline-2 focus-visible:-outline-offset-3"
                  onClick={() => {
                    setInitialFocus(null);
                    action();
                  }}
                >
                  {typeof ActionIcon === 'string' ? (
                    <Icon name={ActionIcon} size={18} class="shrink-0" />
                  ) : (
                    <ActionIcon size={18} class="shrink-0" />
                  )}
                  <span>{label}</span>
                </button>
              )
          )}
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
  );
};
