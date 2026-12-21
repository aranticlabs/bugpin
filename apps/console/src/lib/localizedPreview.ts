import type { LocaleCode, LocalizedString } from '@shared/types';
export type BuiltinTexts = Partial<Record<LocaleCode, string>>;
export function resolveForPreview(
  value: LocalizedString | null,
  builtin: BuiltinTexts | null,
  locale: LocaleCode
) {
  return value?.[locale] || value?.en || builtin?.[locale] || builtin?.en || null;
}
