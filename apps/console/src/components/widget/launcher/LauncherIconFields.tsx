import type { CategoryItem } from '@shared/categories';
import { edgeTabLabel } from '@shared/launcher-forms';
import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import { LocalizedTextEditor } from '../../i18n/LocalizedTextEditor';
import { Input } from '../../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { SettingRow, SettingRowPair } from '../../ui/setting-row';
import { AVAILABLE_ICONS } from './constants';
import { clampSizeOnBlur, type LauncherFieldsProps } from './fields';
import { SIZE_RANGES, describeRange, parseSize } from './sizing';

interface LauncherIconFieldsProps extends LauncherFieldsProps {
  forms?: CategoryItem[];
  onPreviewLocaleChange?: (locale: LocaleCode) => void;
  buttonTextError?: string;
}

export function LauncherIconFields(props: LauncherIconFieldsProps) {
  const { value, onChange, disabled, onPreviewLocaleChange, buttonTextError } = props;
  const edge = value.launcherStyle === 'edge';
  const sizeUnit = value.buttonSizeUnit;
  const iconRange = SIZE_RANGES.icon[sizeUnit];

  return (
    <>
      <SettingRowPair>
        <SettingRow
          label="Icon Size"
          htmlFor="widget-icon-size"
          description={describeRange('icon', sizeUnit)}
          controlClassName="@sm:w-56"
        >
          <Input
            id="widget-icon-size"
            type="number"
            min={iconRange.min}
            max={iconRange.max}
            step={iconRange.step}
            value={value.buttonIconSize}
            onChange={(e) =>
              onChange({
                ...value,
                buttonIconSize: parseSize(e.target.value) ?? value.buttonIconSize,
              })
            }
            onBlur={() => clampSizeOnBlur(props, 'buttonIconSize', 'icon')}
            disabled={disabled}
          />
        </SettingRow>
        <SettingRow
          label="Icon Stroke Width"
          htmlFor="widget-icon-stroke"
          description="1 to 3."
          controlClassName="@sm:w-56"
        >
          <Input
            id="widget-icon-stroke"
            type="number"
            min="1"
            max="3"
            step="0.5"
            value={value.buttonIconStroke}
            onChange={(e) =>
              onChange({
                ...value,
                buttonIconStroke: parseFloat(e.target.value) || value.buttonIconStroke,
              })
            }
            disabled={disabled}
          />
        </SettingRow>
      </SettingRowPair>

      <SettingRow
        label="Button Icon"
        htmlFor="widget-button-icon"
        description="Optional icon shown on the button."
        controlClassName="@sm:w-56"
      >
        <Select
          value={value.buttonIcon ?? 'none'}
          onValueChange={(val) => onChange({ ...value, buttonIcon: val === 'none' ? null : val })}
          disabled={disabled}
        >
          <SelectTrigger id="widget-button-icon" className="w-full">
            <SelectValue placeholder="Select icon" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No Icon</SelectItem>
            {AVAILABLE_ICONS.map((iconOption) => {
              const IconComponent = iconOption.icon;
              return (
                <SelectItem key={iconOption.value} value={iconOption.value}>
                  <div className="flex items-center gap-2">
                    <IconComponent className="h-4 w-4" />
                    <span>{iconOption.label}</span>
                  </div>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </SettingRow>

      <div className="py-3">
        <LocalizedTextEditor
          value={value.buttonText}
          onChange={(next) =>
            onChange({
              ...value,
              buttonText: next,
              absentTexts: value.absentTexts?.filter((key) => key !== 'buttonText'),
            })
          }
          label={edge ? 'Tab label' : 'Button Text'}
          builtInPreview={
            edge
              ? Object.fromEntries(
                  SUPPORTED_LOCALES.map((locale) => [locale, edgeTabLabel(props.forms, locale)])
                )
              : undefined
          }
          helpText={
            edge
              ? 'The tab always displays a label. Keep custom labels short.'
              : 'Leave empty to show only an icon. Toggle the switch to add a text.'
          }
          disabled={disabled}
          onActiveLocaleChange={onPreviewLocaleChange}
          error={buttonTextError}
        />
      </div>
    </>
  );
}
