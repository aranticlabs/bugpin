import { localizeCategory, type CategoryItem } from '@shared/categories';
import { launcherFormLabel } from '@shared/launcher-forms';
import { CategoryIcon } from '../../categories/CategoryDialog';
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { FileText, Image, MousePointerClick, Video } from 'lucide-react';
import type { GlobalScreenshotSettings, LocaleCode } from '@shared/types';
import { cn } from '../../../lib/utils';
import { QUICK_ACTION_LABELS } from './constants';

export type PreviewCapture = Pick<
  GlobalScreenshotSettings,
  'enableScreenRecording' | 'enableLiveAnnotation'
>;

interface QuickActionsPreviewProps {
  forms?: CategoryItem[];
  id: string;
  locale: LocaleCode;
  capture: PreviewCapture;
  origin: string;
  initialFocus: 'first' | 'last' | null;
  trigger: RefObject<HTMLButtonElement | null>;
  onDismiss: () => void;
}

export function QuickActionsPreview({
  forms,
  id,
  locale,
  capture,
  origin,
  initialFocus,
  trigger,
  onDismiss,
}: QuickActionsPreviewProps) {
  const menu = useRef<HTMLDivElement>(null);
  const labels = QUICK_ACTION_LABELS[locale];
  const actions = [
    ...(forms && (forms.length > 1 || launcherFormLabel(forms, locale))
      ? forms.map((item) => ({ label: localizeCategory(item, locale).label, icon: FileText, item }))
      : [{ label: labels.report, icon: FileText, item: undefined }]),
    ...(forms?.every((c) => c.fields.media === 'hidden')
      ? []
      : [
          { label: labels.screenshot, icon: Image },
          ...(capture.enableLiveAnnotation
            ? [{ label: labels.live, icon: MousePointerClick }]
            : []),
          ...(capture.enableScreenRecording ? [{ label: labels.recording, icon: Video }] : []),
        ]),
  ];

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
      if (menu.current && !path.includes(menu.current)) onDismiss();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [initialFocus, trigger, onDismiss]);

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
        'grid max-h-96 overflow-y-auto w-[192px] max-w-full gap-px rounded-[15px] bg-(--launcher-bg) p-[5px] text-(--launcher-fg) shadow-lg',
        initialFocus
          ? 'motion-safe:animate-[bugpin-actions_140ms_ease-out]'
          : 'pointer-events-none opacity-0'
      )}
      style={{ transformOrigin: origin }}
    >
      {actions.map((action, index) => {
        const { label, icon: Icon } = action;
        return (
          <button
            key={index}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={close}
            onKeyDown={(event) => navigate(event, index)}
            className="flex min-h-11 min-w-0 cursor-pointer items-center gap-[11px] rounded-[10px] px-3 text-left text-sm font-medium hover:bg-(--launcher-bg-hover) hover:text-(--launcher-fg-hover) focus-visible:bg-(--launcher-bg-hover) focus-visible:text-(--launcher-fg-hover) focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-current"
          >
            {'item' in action && action.item ? (
              <CategoryIcon item={action.item} />
            ) : (
              <Icon size={18} className="shrink-0" />
            )}
            <span className="wrap-anywhere">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
