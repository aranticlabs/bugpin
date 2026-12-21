import { ThemeColorPicker, type ColorMode } from '../../ThemeColorPicker';
import type { LauncherFieldsProps } from './fields';

interface LauncherColorsSectionProps extends LauncherFieldsProps {
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
}

export function LauncherColorsSection({
  value,
  onChange,
  disabled,
  colorMode,
  onColorModeChange,
}: LauncherColorsSectionProps) {
  return (
    <ThemeColorPicker
      value={{
        lightButtonColor: value.lightButtonColor,
        lightTextColor: value.lightTextColor,
        lightButtonHoverColor: value.lightButtonHoverColor,
        lightTextHoverColor: value.lightTextHoverColor,
        darkButtonColor: value.darkButtonColor,
        darkTextColor: value.darkTextColor,
        darkButtonHoverColor: value.darkButtonHoverColor,
        darkTextHoverColor: value.darkTextHoverColor,
      }}
      onChange={(colors) => onChange({ ...value, ...colors })}
      disabled={disabled}
      buttonColorLabel="Button Color"
      textColorLabel="Text/Icon Color"
      mode={colorMode}
      onModeChange={onColorModeChange}
    />
  );
}
