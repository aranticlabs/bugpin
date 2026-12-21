import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { cn } from '../lib/utils';

export type DrawerSide = 'left' | 'right';

export interface SurfaceDisplay {
  drawer?: DrawerSide;
  /** Skips the entry animation when the drawer is already on screen, such as after its menu. */
  enter?: boolean;
}

interface WidgetSurfaceProps extends SurfaceDisplay {
  size: 'sm' | 'lg';
  panel: JSX.HTMLAttributes<HTMLDivElement>;
  overlayClass?: string;
  children: ComponentChildren;
}

// Below 768 px, matching the mobile launcher, dialogs and drawers open as a bottom sheet.
const SHEET = 'max-md:max-w-none max-md:rounded-b-none max-md:rounded-t-lg';

export function WidgetSurface({
  drawer,
  enter: enterOnMount = true,
  size,
  panel,
  overlayClass,
  children,
}: WidgetSurfaceProps) {
  // Later changes must not restart the entry animation on a surface that is already open.
  const [enter] = useState(enterOnMount);
  const large = size === 'lg';
  const overlay = drawer
    ? cn(
        'fixed inset-0 z-overlay flex bg-black/25 max-md:items-end',
        drawer === 'left' ? 'justify-start' : 'justify-end'
      )
    : 'fixed inset-0 z-overlay flex items-center justify-center bg-black/50 p-5 max-md:items-end max-md:p-0';
  const box = drawer
    ? cn(
        // Every drawer shares one width, so a form replacing the menu keeps the same edge.
        'relative flex h-full min-h-0 w-full max-w-[560px] flex-col bg-background border-solid border-border shadow-2xl max-md:border-0 max-md:border-t',
        large
          ? 'overflow-hidden max-md:h-[92dvh]'
          : 'overflow-y-auto max-md:h-auto max-md:max-h-[92dvh]',
        drawer === 'left' ? 'border-r' : 'border-l',
        enter &&
          (drawer === 'left'
            ? 'animate-[bugpin-drawer-left_0.3s_ease-out]'
            : 'animate-[bugpin-drawer-right_0.3s_ease-out]'),
        enter && 'max-md:animate-[bugpin-sheet_0.3s_ease-out]'
      )
    : cn(
        'relative flex w-full flex-col bg-background border border-solid border-border shadow-lg animate-[slideUp_0.2s_ease-out]',
        large
          ? 'max-w-3xl h-[810px] max-h-[calc(100vh-40px)] min-h-0 overflow-hidden rounded max-md:h-[92dvh] max-md:max-h-[92dvh]'
          : 'max-w-md max-h-[calc(100vh-40px)] overflow-y-auto rounded-lg max-md:max-h-[92dvh]'
      );
  const { class: panelClass, ...rest } = panel;
  return (
    <div class={cn(overlay, enter && 'animate-[fadeIn_0.2s_ease-out]', overlayClass)}>
      <div {...rest} class={cn(box, SHEET, typeof panelClass === 'string' && panelClass)}>
        {children}
      </div>
    </div>
  );
}
