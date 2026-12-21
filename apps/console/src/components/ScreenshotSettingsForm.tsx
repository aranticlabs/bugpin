import { ExternalLink } from 'lucide-react';
import { SettingsNumberInput } from './SettingsNumberInput';
import { Switch } from './ui/switch';
import { SettingRow, SettingRows } from './ui/setting-row';
import type { ProfileCapture } from '@shared/widget-profiles';

interface ScreenshotSettingsFormProps {
  value: ProfileCapture;
  onChange: (value: ProfileCapture) => void;
  disabled?: boolean;
}

export function ScreenshotSettingsForm({
  value,
  onChange,
  disabled = false,
}: ScreenshotSettingsFormProps) {
  return (
    <SettingRows>
      <SettingRow
        label="Maximum Screenshot Size"
        htmlFor="max-screenshot-size"
        description="Per captured screenshot. Between 1 and 50 MB."
        controlClassName="@sm:w-28"
      >
        <SettingsNumberInput
          id="max-screenshot-size"
          min={1}
          max={50}
          value={value.maxScreenshotSize}
          onChange={(sizeMb) => onChange({ ...value, maxScreenshotSize: sizeMb })}
          disabled={disabled}
        />
      </SettingRow>

      <SettingRow
        label="Use Screen Capture API"
        htmlFor="use-screen-capture-api"
        description={
          <>
            Pixel-perfect screenshots for sites that load fonts or stylesheets from other domains
            (CDNs, Google Fonts, WordPress, Wix), including embedded videos, canvas and WebGL. The
            browser asks the reporter for permission before each screenshot. Screen recordings are
            not affected.{' '}
            <a
              href="https://docs.bugpin.io/widget/configuration#screen-capture-api"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              View documentation
              <ExternalLink className="h-3 w-3" />
            </a>
          </>
        }
      >
        <Switch
          id="use-screen-capture-api"
          checked={value.useScreenCaptureAPI}
          onCheckedChange={(checked) => onChange({ ...value, useScreenCaptureAPI: checked })}
          disabled={disabled}
        />
      </SettingRow>
    </SettingRows>
  );
}
