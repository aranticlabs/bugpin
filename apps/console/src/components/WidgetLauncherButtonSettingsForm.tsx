import type { ProfileLauncher } from '@shared/widget-profiles';
import type { CategoryItem } from '@shared/categories';
import { SettingRows } from './ui/setting-row';
import type { ColorMode } from './ThemeColorPicker';
import type { LocaleCode } from '@shared/types';
import { LauncherPlacementFields } from './widget/launcher/LauncherPlacementFields';
import { LauncherIconFields } from './widget/launcher/LauncherIconFields';
import { LauncherBehaviorFields } from './widget/launcher/LauncherBehaviorFields';
import { LauncherColorsSection } from './widget/launcher/LauncherColorsSection';

export { WidgetLauncherPreview } from './widget/launcher/LauncherPreview';

interface ButtonSettingsFormProps {
  forms?: CategoryItem[];
  value: ProfileLauncher;
  onChange: (value: ProfileLauncher) => void;

  disabled?: boolean;
  onPreviewLocaleChange?: (locale: LocaleCode) => void;
  buttonTextError?: string;
  tooltipTextError?: string;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  part?: 'general' | 'colors';
}

export function WidgetLauncherButtonSettingsForm({
  forms,
  value,
  onChange,
  disabled = false,
  onPreviewLocaleChange,
  buttonTextError,
  tooltipTextError,
  colorMode,
  onColorModeChange,
  part = 'general',
}: ButtonSettingsFormProps) {
  const fields = {
    value,
    onChange,
    disabled,
  };

  if (part === 'colors') {
    return (
      <LauncherColorsSection
        {...fields}
        colorMode={colorMode}
        onColorModeChange={onColorModeChange}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SettingRows>
        <LauncherPlacementFields {...fields} />
        <LauncherIconFields
          forms={forms}
          {...fields}
          onPreviewLocaleChange={onPreviewLocaleChange}
          buttonTextError={buttonTextError}
        />
        <LauncherBehaviorFields
          forms={forms}
          {...fields}
          onPreviewLocaleChange={onPreviewLocaleChange}
          tooltipTextError={tooltipTextError}
        />
      </SettingRows>
    </div>
  );
}
