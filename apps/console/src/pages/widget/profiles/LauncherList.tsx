import {
  defaultWidgetProfileConfig,
  enabledPurposes,
  type ProfileLauncher,
  type WidgetPurpose,
} from '@shared/widget-profiles';
import { cn } from '../../../lib/utils';
import { Button } from '../../../components/ui/button';
import { Switch } from '../../../components/ui/switch';
import { launchers } from './ProfilePreview';
import type { ProfileFieldsProps } from './ProfileForms';

const defaults = defaultWidgetProfileConfig();
const shortPurpose: Record<WidgetPurpose, string> = { reports: 'Reports', feedback: 'Feedback' };

function launcherName(value: ProfileLauncher, purposes: WidgetPurpose[]) {
  if (purposes.length === 2) return 'Shared launcher';
  return shortPurpose[purposes[0]] + (value.launcherStyle === 'edge' ? ' tab' : ' button');
}

function launcherDetail(value: ProfileLauncher) {
  if (!value.visible) return 'Hidden · opens from your site';
  if (value.launcherStyle === 'edge')
    return 'Edge tab · ' + (value.edgeSide === 'left' ? 'left' : 'right') + ' side';
  return 'Floating · ' + value.position.replace('-', ' ');
}

function Swatch({ value }: { value: ProfileLauncher }) {
  const edge = value.launcherStyle === 'edge';
  return (
    <span
      aria-hidden="true"
      className={cn(
        'shrink-0',
        edge
          ? cn('mx-2 h-8 w-3', value.edgeSide === 'left' ? 'rounded-r-md' : 'rounded-l-md')
          : 'size-7 rounded-full'
      )}
      style={{ backgroundColor: value.lightButtonColor }}
    />
  );
}

export function LauncherList({
  config,
  onChange,
  purpose,
  onSelect,
}: ProfileFieldsProps & { purpose: WidgetPurpose; onSelect: (purpose: WidgetPurpose) => void }) {
  const both = enabledPurposes(config).length === 2;
  const items = launchers(config);
  const separate = items.length === 2;
  const { reports, feedback } = config;

  function setVisible(purposes: WidgetPurpose[], visible: boolean) {
    if (purposes.length === 2) {
      onChange({ ...config, combinedLauncher: { ...config.combinedLauncher, visible } });
    } else {
      const p = purposes[0];
      onChange({ ...config, [p]: { ...config[p], launcher: { ...config[p].launcher, visible } } });
    }
  }

  function separateLaunchers() {
    const { launcher } = feedback;
    // A feedback launcher still at its defaults would sit on top of the report button, so it starts as an edge tab.
    const untouched =
      !launcher.launcherStyle &&
      launcher.position === defaults.feedback.launcher.position &&
      launcher.buttonOffsetX === defaults.feedback.launcher.buttonOffsetX &&
      launcher.buttonOffsetY === defaults.feedback.launcher.buttonOffsetY;
    onChange({
      ...config,
      launcherMode: 'separate',
      ...(untouched && {
        feedback: { ...feedback, launcher: { ...launcher, launcherStyle: 'edge' } },
      }),
    });
  }

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Launchers" className="grid gap-2 sm:grid-cols-2">
        {items.map(({ value, purposes }) => {
          const name = launcherName(value, purposes);
          const selected = separate && purposes[0] === purpose;
          const label = (
            <>
              <Swatch value={value} />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{name}</span>
                <span className="block text-xs text-muted-foreground first-letter:uppercase">
                  {launcherDetail(value)}
                </span>
              </span>
            </>
          );
          return (
            <div
              key={purposes.join()}
              className={cn(
                'flex items-center gap-3 rounded-lg border bg-background p-3 transition-colors',
                selected && 'border-primary ring-1 ring-primary',
                !value.visible && 'bg-muted/40'
              )}
            >
              {separate ? (
                <button
                  type="button"
                  aria-pressed={selected}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-left focus-visible:focus-ring"
                  onClick={() => onSelect(purposes[0])}
                >
                  {label}
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-3">{label}</div>
              )}
              <Switch
                aria-label={'Show ' + name}
                checked={value.visible}
                onCheckedChange={(visible) => setVisible(purposes, visible)}
              />
            </div>
          );
        })}
      </div>
      {both && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() =>
              separate ? onChange({ ...config, launcherMode: 'combined' }) : separateLaunchers()
            }
          >
            {separate ? 'Merge into one launcher' : '+ Separate launcher for Feedback'}
          </Button>
          {separate && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch
                checked={!!config.combineOnMobile}
                disabled={!reports.launcher.visible || !feedback.launcher.visible}
                onCheckedChange={(combineOnMobile) => onChange({ ...config, combineOnMobile })}
              />
              Use one launcher on mobile
            </label>
          )}
        </div>
      )}
    </div>
  );
}
