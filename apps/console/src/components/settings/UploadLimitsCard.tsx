import type { UploadLimits } from '@shared/widget-profiles';
import { UPLOAD_LIMIT_FIELDS, validUploadLimit } from '../../lib/uploadLimits';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { SettingRow, SettingRows } from '../ui/setting-row';
import { SettingsCard } from '../ui/settings-card';
import { Switch } from '../ui/switch';

interface UploadLimitsCardProps {
  limits: UploadLimits;
  onChange: (key: keyof UploadLimits, value: number) => void;
  project?: {
    overrides: Partial<UploadLimits>;
    onInherit: (key: keyof UploadLimits) => void;
  };
}

export function UploadLimitsCard({ limits, onChange, project }: UploadLimitsCardProps) {
  return (
    <SettingsCard
      title="Upload Limits"
      description={
        <>
          The widget and Reporter Portal share these limits across reports and feedback.
          {project && ' Turn on Custom to override a global limit for this project.'}
        </>
      }
    >
      <SettingRows>
        {UPLOAD_LIMIT_FIELDS.map(({ key, label, min, max }) => {
          const id = 'upload-' + key;
          const value = project?.overrides[key] ?? limits[key];
          const inherited = !!project && project.overrides[key] === undefined;
          const invalid = !validUploadLimit(value, min, max);
          return (
            <SettingRow
              key={key}
              label={label + ' (MB)'}
              htmlFor={id}
              description={
                key === 'maxVideoUploadMbPerDay'
                  ? 'Total per project per day. Set to 0 for no daily limit.'
                  : 'Per file, up to ' + max + ' MB.'
              }
            >
              <div className="flex items-center gap-3">
                {project && (
                  <Label className="flex items-center gap-2 text-sm font-normal text-muted-foreground">
                    Custom
                    <Switch
                      aria-label={'Use custom ' + label.toLowerCase()}
                      checked={!inherited}
                      onCheckedChange={(checked) =>
                        checked ? onChange(key, limits[key]) : project.onInherit(key)
                      }
                    />
                  </Label>
                )}
                <Input
                  className="w-28"
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={min}
                  max={max}
                  step={1}
                  disabled={inherited}
                  value={Number.isNaN(value) ? '' : value}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? id + '-error' : undefined}
                  onChange={(event) => onChange(key, event.currentTarget.valueAsNumber)}
                />
              </div>
              {invalid && (
                <p id={id + '-error'} className="text-xs text-destructive">
                  Enter a whole number from {min} to {max}.
                </p>
              )}
            </SettingRow>
          );
        })}
      </SettingRows>
    </SettingsCard>
  );
}
