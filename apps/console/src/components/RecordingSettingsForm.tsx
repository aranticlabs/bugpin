import { ExternalLink, Info } from 'lucide-react';
import {
  estimateRecordingSizeMb,
  RECORDING_QUALITIES,
  RECORDING_QUALITY_PRESETS,
  RECORDING_QUALITY_LABELS,
  type RecordingQuality,
} from '@shared/recording-quality';
import { cn } from '../lib/utils';
import { Alert, AlertDescription } from './ui/alert';
import { Switch } from './ui/switch';
import { SettingRow, SettingRows } from './ui/setting-row';
import { SettingsNumberInput } from './SettingsNumberInput';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import type { ProfileCapture } from '@shared/widget-profiles';

function qualityLabel(quality: RecordingQuality): string {
  const { height, frameRate } = RECORDING_QUALITY_PRESETS[quality];
  const sizePerMinute = Math.round(estimateRecordingSizeMb(quality, 60));
  return `${RECORDING_QUALITY_LABELS[quality]} (${height}p, ${frameRate} fps, about ${sizePerMinute} MB per minute)`;
}

interface RecordingSettingsFormProps {
  value: ProfileCapture;
  onChange: (value: ProfileCapture) => void;
  maxVideoUploadSizeMb?: number;
  disabled?: boolean;
}

export function RecordingSettingsForm({
  value,
  onChange,
  maxVideoUploadSizeMb,
  disabled = false,
}: RecordingSettingsFormProps) {
  const recordingOff = !value.enableScreenRecording;
  const fieldsDisabled = disabled || recordingOff;
  const dimmed = recordingOff && 'section-disabled';

  const estimatedSizeMb = Math.round(
    estimateRecordingSizeMb(value.recordingQuality, value.maxRecordingDurationSeconds)
  );

  return (
    <div className="space-y-4">
      <SettingRows>
        <SettingRow
          label="Enable Screen Recording"
          htmlFor="enable-screen-recording"
          description="Let reporters record and attach their screen from the widget."
        >
          <Switch
            id="enable-screen-recording"
            checked={value.enableScreenRecording}
            onCheckedChange={(checked) =>
              onChange({
                ...value,
                enableScreenRecording: checked,
                ...(checked ? {} : { allowRecordingMicrophone: false }),
              })
            }
            disabled={disabled}
          />
        </SettingRow>

        <SettingRow
          label="Video Quality"
          htmlFor="recording-quality"
          description="Higher quality is sharper and smoother, but creates larger files."
          className={cn(dimmed)}
          controlClassName="@sm:w-96"
        >
          <Select
            value={value.recordingQuality}
            onValueChange={(quality) =>
              onChange({ ...value, recordingQuality: quality as RecordingQuality })
            }
            disabled={fieldsDisabled}
          >
            <SelectTrigger id="recording-quality" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RECORDING_QUALITIES.map((quality) => (
                <SelectItem key={quality} value={quality}>
                  {qualityLabel(quality)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>

        <SettingRow
          label="Maximum Recording Duration"
          htmlFor="max-recording-duration"
          description="Recordings stop after this many seconds. Between 10 and 600 seconds."
          className={cn(dimmed)}
          controlClassName="@sm:w-28"
        >
          <SettingsNumberInput
            id="max-recording-duration"
            min={10}
            max={600}
            value={value.maxRecordingDurationSeconds}
            onChange={(seconds) => onChange({ ...value, maxRecordingDurationSeconds: seconds })}
            disabled={fieldsDisabled}
          />
        </SettingRow>
        <SettingRow
          label="Allow Microphone Recording"
          htmlFor="allow-recording-microphone"
          description="Reporters still choose for each recording."
          className={cn(dimmed)}
        >
          <Switch
            id="allow-recording-microphone"
            checked={value.allowRecordingMicrophone}
            onCheckedChange={(checked) => onChange({ ...value, allowRecordingMicrophone: checked })}
            disabled={fieldsDisabled}
          />
        </SettingRow>
      </SettingRows>

      {value.enableScreenRecording &&
        maxVideoUploadSizeMb !== undefined &&
        estimatedSizeMb > maxVideoUploadSizeMb && (
          <p className="text-xs text-warning">
            A full-length recording at this quality is about {estimatedSizeMb} MB, above the{' '}
            {maxVideoUploadSizeMb} MB upload limit. Recordings stop early when they reach the limit.
          </p>
        )}

      <Alert
        aria-disabled={recordingOff || undefined}
        inert={recordingOff}
        className={cn('border-primary/20 bg-primary/10', recordingOff && 'section-disabled')}
      >
        <Info className="h-4 w-4" />
        <AlertDescription>
          Your reverse proxy must accept uploads up to the configured video size and allow enough
          time for slower uploads.{' '}
          <a
            href="https://docs.bugpin.io/installation/reverse-proxy"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline"
          >
            Reverse proxy guide <ExternalLink className="h-3 w-3" />
          </a>
        </AlertDescription>
      </Alert>
    </div>
  );
}
