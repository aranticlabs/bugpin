import { publicCategories, type CategorySettings } from '@shared/categories';
import { launcherFormLabel } from '@shared/launcher-forms';
import { SUPPORTED_LOCALES, type LocaleCode, type LocalizedString } from '@shared/types';
import { cn } from '../../../lib/utils';
import { buildPerLocalePreview } from '../../../lib/localizedPreview';
import { LocalizedTextEditor } from '../../i18n/LocalizedTextEditor';
import { Button } from '../../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { SettingRow, SettingRowPair } from '../../ui/setting-row';
import { Switch } from '../../ui/switch';
import { TOOLTIP_BUILTIN_PREVIEW } from './constants';
import type { LauncherFieldsProps } from './fields';

interface LauncherBehaviorFieldsProps extends LauncherFieldsProps {
  categories?: CategorySettings;
  isProjectLayer: boolean;
  globalTooltipText: LocalizedString | null;
  onPreviewLocaleChange?: (locale: LocaleCode) => void;
  tooltipTextError?: string;
}

function ResetButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 px-2 text-xs text-muted-foreground"
      onClick={onClick}
      aria-label={label}
    >
      Reset
    </Button>
  );
}

export function LauncherBehaviorFields({
  categories,
  value,
  effective,
  onChange,
  disabled,
  isProjectLayer,
  globalTooltipText,
  onPreviewLocaleChange,
  tooltipTextError,
}: LauncherBehaviorFieldsProps) {
  const forms = categories && publicCategories(categories);
  const builtin = Object.fromEntries(
    SUPPORTED_LOCALES.map((code) => [
      code,
      launcherFormLabel(forms, code) ?? TOOLTIP_BUILTIN_PREVIEW[code],
    ])
  );
  function behaviorDescription(
    key: 'enableHoverScaleEffect' | 'enableQuickActions',
    description: string
  ) {
    if (!isProjectLayer) return description;
    if (value[key] === undefined)
      return `Uses the project default (${effective[key] ? 'on' : 'off'}).`;
    return `${effective[key] ? 'On' : 'Off'} for this project.`;
  }

  return (
    <>
      <SettingRow
        label="Theme"
        htmlFor="widget-theme"
        description="Auto follows the page's color scheme."
        controlClassName="@sm:w-56"
      >
        <Select
          value={effective.theme}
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

      <SettingRow
        label="Quick Actions"
        htmlFor="enable-quick-actions"
        description={behaviorDescription(
          'enableQuickActions',
          'Show available forms and capture shortcuts together in the launcher menu.'
        )}
      >
        <div className="flex items-center gap-2">
          {isProjectLayer && !disabled && value.enableQuickActions !== undefined && (
            <ResetButton
              label="Reset Quick Actions to the project default"
              onClick={() => onChange({ ...value, enableQuickActions: undefined })}
            />
          )}
          <Switch
            id="enable-quick-actions"
            checked={effective.enableQuickActions}
            onCheckedChange={(checked) => onChange({ ...value, enableQuickActions: checked })}
            disabled={disabled}
          />
        </div>
      </SettingRow>

      <SettingRowPair>
        <SettingRow
          label="Hover Scale Effect"
          htmlFor="enable-hover-scale-effect"
          description={behaviorDescription(
            'enableHoverScaleEffect',
            'Grow the button slightly when hovering over it.'
          )}
        >
          <div className="flex items-center gap-2">
            {isProjectLayer && !disabled && value.enableHoverScaleEffect !== undefined && (
              <ResetButton
                label="Reset hover scale effect to the project default"
                onClick={() => onChange({ ...value, enableHoverScaleEffect: undefined })}
              />
            )}
            <Switch
              id="enable-hover-scale-effect"
              checked={effective.enableHoverScaleEffect}
              onCheckedChange={(checked) => onChange({ ...value, enableHoverScaleEffect: checked })}
              disabled={disabled}
            />
          </div>
        </SettingRow>

        <SettingRow
          label="Show Tooltip"
          htmlFor="enable-tooltip"
          description="Show a tooltip when hovering over the button."
        >
          <div className="flex items-center gap-2">
            {isProjectLayer && !disabled && value.tooltipEnabled !== undefined && (
              <ResetButton
                label="Reset tooltip to the project default"
                onClick={() =>
                  onChange({ ...value, tooltipEnabled: undefined, tooltipText: undefined })
                }
              />
            )}
            <Switch
              id="enable-tooltip"
              checked={effective.tooltipEnabled}
              onCheckedChange={(checked) => onChange({ ...value, tooltipEnabled: checked })}
              disabled={disabled}
            />
          </div>
        </SettingRow>
      </SettingRowPair>

      <div
        aria-disabled={!effective.tooltipEnabled || undefined}
        inert={!effective.tooltipEnabled}
        className={cn('py-3', !effective.tooltipEnabled && 'section-disabled')}
      >
        <LocalizedTextEditor
          layer={isProjectLayer ? 'project' : 'global'}
          value={value.tooltipText}
          onChange={(next) => onChange({ ...value, tooltipText: next })}
          label="Tooltip Text"
          helpText="Text shown in the tooltip on hover. Toggle the switch to override the tooltip text."
          builtInPreview={
            isProjectLayer ? buildPerLocalePreview(globalTooltipText, builtin) : builtin
          }
          disabled={disabled}
          onActiveLocaleChange={onPreviewLocaleChange}
          englishRequired={false}
          error={tooltipTextError}
        />
      </div>
    </>
  );
}
