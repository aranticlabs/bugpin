import { localizeCategory, type CategoryItem } from './categories';
import { categoryFormText } from './category-form-text';
import type { ProfileLauncher } from './widget-profiles';
import type { LocaleCode } from './types';

const labels: Record<LocaleCode, [string, string]> = {
  en: ['Report a bug or give feedback', 'Share feedback'],
  de: ['Fehler melden oder Feedback geben', 'Feedback geben'],
  fr: ['Signaler un bug ou donner un avis', 'Donner un avis'],
  nl: ['Meld een bug of geef feedback', 'Geef feedback'],
  es: ['Informar de un error o dar tu opinión', 'Dar tu opinión'],
  it: ['Segnala un bug o lascia un commento', 'Lascia un commento'],
  ja: ['不具合の報告・フィードバック', 'フィードバックを送る'],
  'pt-BR': ['Relatar um erro ou dar feedback', 'Dar feedback'],
  zh: ['报告错误或提供反馈', '提供反馈'],
};

export function edgeTabLabel(forms: CategoryItem[] | undefined, locale: LocaleCode) {
  const text = categoryFormText[locale];
  return forms?.length && forms.every((item) => item.destination === 'reports')
    ? text.destinationReports
    : text.destinationFeedback;
}

type LauncherPlacement = Pick<
  ProfileLauncher,
  'launcherStyle' | 'formDisplay' | 'edgeSide' | 'position'
>;

// Edge tabs default to a drawer and floating buttons to a dialog until a display is chosen.
export function launcherFormDisplay({ launcherStyle, formDisplay }: Partial<LauncherPlacement>) {
  return formDisplay ?? (launcherStyle === 'edge' ? 'drawer' : 'dialog');
}

export function launcherSide({ launcherStyle, edgeSide, position }: Partial<LauncherPlacement>) {
  if (launcherStyle === 'edge') return edgeSide ?? 'right';
  return position?.endsWith('left') ? 'left' : 'right';
}

export function edgeTabPosition(position: ProfileLauncher['edgePosition']) {
  return position === 'upper' ? '25%' : position === 'lower' ? '75%' : '50%';
}

interface LauncherBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Prefer moving only the second launcher. When neither side has room, move
// the pair just far enough to keep the second one inside the available height.
export function launcherShifts(
  first: LauncherBounds,
  second: LauncherBounds,
  top: number,
  bottom: number,
  preferAbove: boolean,
  hidden = false
): [number, number] | undefined {
  if (
    first.right <= second.left ||
    second.right <= first.left ||
    first.bottom + 8 <= second.top ||
    second.bottom + 8 <= first.top
  )
    return undefined;
  const below = first.bottom + 8 - second.top;
  const above = first.top - 8 - second.bottom;
  if (hidden) return [0, preferAbove ? above : below];
  const overflow = second.bottom + below - bottom;
  if (second.top + above >= top && (preferAbove || overflow > 0)) return [0, above];
  const lift = Math.min(Math.max(0, overflow), Math.max(0, first.top - top));
  return [-lift, below - lift];
}

export function launcherFormLabel(forms: CategoryItem[] | undefined, locale: LocaleCode) {
  if (!forms?.length) return;
  if (forms.length === 1) {
    const item = forms[0];
    return item.id === 'bug-report' && item.label === 'Bug Report'
      ? undefined
      : localizeCategory(item, locale).label;
  }
  if (forms.every((item) => item.destination === 'reports')) {
    return categoryFormText[locale].destinationReports;
  }
  return labels[locale][forms.some((item) => item.destination === 'reports') ? 0 : 1];
}

export function launcherColorVars(
  colors: NonNullable<ProfileLauncher['menuColors']>,
  dark: boolean
) {
  return {
    '--launcher-bg': dark ? colors.darkButtonColor : colors.lightButtonColor,
    '--launcher-fg': dark ? colors.darkTextColor : colors.lightTextColor,
    '--launcher-bg-hover': dark ? colors.darkButtonHoverColor : colors.lightButtonHoverColor,
    '--launcher-fg-hover': dark ? colors.darkTextHoverColor : colors.lightTextHoverColor,
  };
}

export function isCompactRating({
  preset,
  destination,
  fields,
}: Pick<CategoryItem, 'preset' | 'destination' | 'fields'>) {
  return (
    preset === 'rating' &&
    destination === 'feedback' &&
    fields.rating === 'required' &&
    fields.title === 'hidden' &&
    fields.priority === 'hidden' &&
    fields.media === 'hidden'
  );
}

export const LAUNCHER_CAPTURE_ITEMS = ['screenshot', 'live', 'recording'] as const;
export type LauncherCaptureItem = (typeof LAUNCHER_CAPTURE_ITEMS)[number];

export function availableCaptureItems(
  forms: CategoryItem[] | undefined,
  capture: {
    enableScreenshot?: boolean;
    enableLiveAnnotation: boolean;
    enableScreenRecording: boolean;
  }
): LauncherCaptureItem[] {
  const actions: LauncherCaptureItem[] = [];
  if (!forms || forms.some((item) => item.fields.media !== 'hidden')) {
    if (capture.enableScreenshot !== false) actions.push('screenshot');
    if (capture.enableLiveAnnotation) actions.push('live');
    if (capture.enableScreenRecording) actions.push('recording');
  }
  return actions;
}
