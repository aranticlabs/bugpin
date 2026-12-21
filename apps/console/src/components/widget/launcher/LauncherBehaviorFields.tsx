import { type CategoryItem } from '@shared/categories';
import { launcherFormLabel } from '@shared/launcher-forms';
import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import { cn } from '../../../lib/utils';
import { LocalizedTextEditor } from '../../i18n/LocalizedTextEditor';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { SettingRow, SettingRowPair } from '../../ui/setting-row';
import { Switch } from '../../ui/switch';
import { TOOLTIP_BUILTIN_PREVIEW } from './constants';
import type { LauncherFieldsProps } from './fields';

interface LauncherBehaviorFieldsProps extends LauncherFieldsProps {
  forms?: CategoryItem[];
  onPreviewLocaleChange?: (locale: LocaleCode) => void;
  tooltipTextError?: string;
}

export function LauncherBehaviorFields({
  forms,
  value,
  onChange,
  disabled,
  onPreviewLocaleChange,
  tooltipTextError,
}: LauncherBehaviorFieldsProps) {
  const builtin = Object.fromEntries(
    SUPPORTED_LOCALES.map((code) => [
      code,
      launcherFormLabel(forms, code) ?? TOOLTIP_BUILTIN_PREVIEW[code],
    ])
  );

  return (
    <>
      <SettingRow
        label="Theme"
        htmlFor="widget-theme"
        description="Auto follows the page's color scheme."
        controlClassName="@sm:w-56"
      >
        <Select
          value={value.theme}
          onValueChange={(val) => onChange({ ...value, theme: val as 'auto' | 'light' | 'dark' })}
          disabled={disabled}
        >
          <SelectTrigger id="widget-theme" className="w-full">
            <SelectValue placeholder="Select theme" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Auto (Detect from page)</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="dark">Dark</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>

      <SettingRowPair>
        <SettingRow
          label="Hover Scale Effect"
          htmlFor="enable-hover-scale-effect"
          description="Grow the button slightly when hovering over it."
        >
          <div className="flex items-center gap-2">
            <Switch
              id="enable-hover-scale-effect"
              checked={value.launcherStyle !== 'edge' && value.enableHoverScaleEffect}
              onCheckedChange={(checked) => onChange({ ...value, enableHoverScaleEffect: checked })}
              disabled={disabled || value.launcherStyle === 'edge'}
            />
          </div>
        </SettingRow>

        <SettingRow
          label="Show Tooltip"
          htmlFor="enable-tooltip"
          description="Show a tooltip when hovering over the button."
        >
          <div className="flex items-center gap-2">
            <Switch
              id="enable-tooltip"
              checked={value.tooltipEnabled}
              onCheckedChange={(checked) => onChange({ ...value, tooltipEnabled: checked })}
              disabled={disabled}
            />
          </div>
        </SettingRow>
      </SettingRowPair>

      <div
        aria-disabled={!value.tooltipEnabled || undefined}
        inert={!value.tooltipEnabled}
        className={cn('py-3', !value.tooltipEnabled && 'section-disabled')}
      >
        <LocalizedTextEditor
          value={value.tooltipText}
          onChange={(next) =>
            onChange({
              ...value,
              tooltipText: next,
              absentTexts: value.absentTexts?.filter((key) => key !== 'tooltipText'),
            })
          }
          label="Tooltip Text"
          helpText="Text shown in the tooltip on hover. Toggle the switch to override the tooltip text."
          builtInPreview={builtin}
          disabled={disabled}
          onActiveLocaleChange={onPreviewLocaleChange}
          englishRequired={false}
          error={tooltipTextError}
        />
      </div>
    </>
  );
}
