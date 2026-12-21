import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import { LOCALE_LABELS } from '../i18n/LocalizedTextEditor';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { SettingRow } from '../ui/setting-row';

interface CorrespondenceLanguageProps {
  value: LocaleCode | null;
  onChange: (value: LocaleCode | null) => void;
  globalLanguage?: LocaleCode;
}

export function CorrespondenceLanguage({
  value,
  onChange,
  globalLanguage,
}: CorrespondenceLanguageProps) {
  return (
    <SettingRow
      label="Correspondence Language"
      htmlFor="correspondence-language"
      description="Fallback for reporter emails when neither a reporter preference nor a submission language is available."
      controlClassName="@sm:w-64"
    >
      <Select
        value={value ?? 'inherit'}
        onValueChange={(next) => {
          if (globalLanguage && next === 'inherit') onChange(null);
          const locale = SUPPORTED_LOCALES.find((code) => code === next);
          if (locale) onChange(locale);
        }}
      >
        <SelectTrigger id="correspondence-language" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {globalLanguage && (
            <SelectItem value="inherit">
              Global default ({LOCALE_LABELS[globalLanguage]})
            </SelectItem>
          )}
          {SUPPORTED_LOCALES.map((code) => (
            <SelectItem key={code} value={code}>
              {LOCALE_LABELS[code]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
