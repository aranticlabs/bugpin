import { Lock } from 'lucide-react';
import { type DiagnosticSettings } from '@shared/types';
import { Switch } from './ui/switch';
import { SettingRow, SettingRows } from './ui/setting-row';

type DiagnosticKey = keyof DiagnosticSettings;

interface DiagnosticsSettingsFormProps {
  value: DiagnosticSettings;
  onChange: (value: DiagnosticSettings) => void;
  euPrivacyMode?: boolean;
  disabled?: boolean;
}

export function DiagnosticsSettingsForm({
  value,
  onChange,
  euPrivacyMode = false,
  disabled = false,
}: DiagnosticsSettingsFormProps) {
  const options: { key: DiagnosticKey; label: string; description: string }[] = [
    {
      key: 'activityCapture',
      label: 'User activity trail',
      description: euPrivacyMode
        ? 'Disabled for every project by EU Privacy Mode.'
        : 'Button, link, and other interactive actions. Typed values are not recorded.',
    },
    {
      key: 'consoleCapture',
      label: 'Console output',
      description: 'Browser errors and warnings captured while the widget is active.',
    },
    {
      key: 'networkCapture',
      label: 'Network failures',
      description: 'Failed request URLs, methods, and response statuses.',
    },
    {
      key: 'storageKeysCapture',
      label: 'Storage key names',
      description: 'Cookie and browser-storage key names only. Off by default.',
    },
  ];

  return (
    <SettingRows>
      {options.map((option) => {
        const lockedByPrivacy = option.key === 'activityCapture' && euPrivacyMode;
        return (
          <SettingRow
            key={option.key}
            label={option.label}
            htmlFor={`diagnostic-${option.key}`}
            description={
              lockedByPrivacy ? (
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {option.description}
                </span>
              ) : (
                option.description
              )
            }
          >
            <Switch
              id={`diagnostic-${option.key}`}
              checked={lockedByPrivacy ? false : value[option.key]}
              disabled={disabled || lockedByPrivacy}
              onCheckedChange={(checked) => onChange({ ...value, [option.key]: checked })}
            />
          </SettingRow>
        );
      })}
    </SettingRows>
  );
}
