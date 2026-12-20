import { localizeCategory, type CategoryItem } from './categories';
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

export function launcherFormLabel(forms: CategoryItem[] | undefined, locale: LocaleCode) {
  if (!forms?.length) return;
  if (forms.length === 1) {
    const item = forms[0];
    return item.id === 'bug-report' && item.label === 'Bug Report'
      ? undefined
      : localizeCategory(item, locale).label;
  }
  return labels[locale][forms.some((item) => item.preset === 'bug-report') ? 0 : 1];
}
