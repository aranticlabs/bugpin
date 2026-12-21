import {
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { X, type LucideIcon } from 'lucide-react';
import type { LocaleCode } from '@shared/types';
import { cn } from '../../../lib/utils';
import { LAUNCHER_MENU_LABELS } from './constants';

export interface PreviewAction {
  label: string;
  description?: string;
  icon: LucideIcon;
  select: (fromDrawer?: boolean) => void;
}

interface LauncherMenuPreviewProps {
  actions: PreviewAction[];
  id: string;
  locale: LocaleCode;
  colors?: CSSProperties;
  origin: string;
  initialFocus: 'first' | 'last' | null;
  trigger: RefObject<HTMLButtonElement | null>;
  onDismiss: () => void;
  drawer?: 'left' | 'right';
  sheet?: boolean;
  surface?: CSSProperties;
}

export function LauncherMenuPreview({
  actions,
  id,
  locale,
  colors,
  origin,
  initialFocus,
  trigger,
  onDismiss,
  drawer,
  sheet,
  surface,
}: LauncherMenuPreviewProps) {
  const menu = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const labels = LAUNCHER_MENU_LABELS[locale];

  useLayoutEffect(() => {
    if (!initialFocus) return;
    const items = menu.current?.querySelectorAll('button');
    items?.[initialFocus === 'last' ? items.length - 1 : 0]?.focus({ preventScroll: true });
  }, [initialFocus]);

  useEffect(() => {
    if (!initialFocus) return;
    function dismissOutside(event: PointerEvent) {
      const path = event.composedPath();
      if (trigger.current && path.includes(trigger.current)) return;
      const inside = (drawer ? panel : menu).current;
      if (inside && !path.includes(inside)) onDismiss();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [initialFocus, trigger, onDismiss, drawer]);

  function close() {
    onDismiss();
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = actions.length;
    const destinations: Record<string, number> = {
      ArrowDown: (index + 1) % count,
      ArrowUp: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    };
    if (destinations[event.key] !== undefined) {
      event.preventDefault();
      menu.current?.querySelectorAll('button')[destinations[event.key]]?.focus();
    }
  }

  if (drawer) {
    if (!initialFocus) return null;
    const titleId = id + '-title';
    return (
      <div
        className={cn(
          'pointer-events-auto absolute inset-0 z-10 flex overflow-hidden rounded-[inherit] bg-black/25 motion-safe:animate-in motion-safe:fade-in-0',
          sheet ? 'items-end' : drawer === 'left' ? 'justify-start' : 'justify-end'
        )}
      >
        <div
          ref={panel}
          role="dialog"
          aria-labelledby={titleId}
          style={surface}
          className={cn(
            'flex flex-col gap-3 overflow-y-auto border-border bg-background p-4 text-sm text-foreground shadow-2xl motion-safe:animate-in motion-safe:duration-300',
            sheet
              ? 'max-h-[92%] w-full rounded-t-lg border-t motion-safe:slide-in-from-bottom'
              : drawer === 'left'
                ? 'h-full w-[min(560px,calc(100%-44px))] border-r motion-safe:slide-in-from-left'
                : 'h-full w-[min(560px,calc(100%-44px))] border-l motion-safe:slide-in-from-right'
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 id={titleId} className="min-w-0 text-base font-medium wrap-anywhere">
              {labels.menu}
            </h3>
            <button
              type="button"
              aria-label={labels.close}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-[color-mix(in_srgb,var(--foreground)_6%,var(--background))] focus-visible:focus-ring"
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
          <div ref={menu} id={id} role="menu" aria-labelledby={titleId} className="grid gap-2">
            {actions.map((action, index) => {
              const { label, description, icon: Icon } = action;
              return (
                <button
                  key={index}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    close();
                    action.select(true);
                  }}
                  onKeyDown={(event) => navigate(event, index)}
                  className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-left hover:bg-[color-mix(in_srgb,var(--foreground)_6%,var(--background))] focus-visible:focus-ring"
                >
                  <Icon size={20} className="shrink-0 text-primary" />
                  <span className="min-w-0 wrap-anywhere">
                    <span className="block font-medium">{label}</span>
                    {description && (
                      <span className="block text-muted-foreground">{description}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Keep wrapped rows in flow while closed. Transitioning visibility under reduced motion
  // would leave the items hidden when the layout effect tries to focus them.
  return (
    <div
      ref={menu}
      id={id}
      role="menu"
      aria-label={labels.menu}
      aria-hidden={!initialFocus}
      inert={!initialFocus}
      className={cn(
        'grid max-h-96 overflow-y-auto w-[224px] max-w-full gap-px rounded-[15px] bg-(--launcher-bg) p-[5px] text-(--launcher-fg) shadow-lg',
        initialFocus
          ? 'pointer-events-auto motion-safe:animate-[bugpin-actions_140ms_ease-out]'
          : 'pointer-events-none opacity-0'
      )}
      style={{ ...colors, transformOrigin: origin }}
    >
      {actions.map((action, index) => {
        const { label, icon: Icon } = action;
        return (
          <button
            key={index}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              close();
              action.select();
            }}
            onKeyDown={(event) => navigate(event, index)}
            className="flex min-h-11 min-w-0 cursor-pointer items-center gap-[11px] rounded-[10px] px-3 text-left text-sm font-medium hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-current"
          >
            <Icon size={18} className="shrink-0" />
            <span className="wrap-anywhere">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
