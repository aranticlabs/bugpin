import { cn } from '../lib/utils';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import type { NotificationDefaultSettings } from '@shared/types';

interface NotificationSettingsFormProps {
  value: Partial<NotificationDefaultSettings>;
  onChange: (value: Partial<NotificationDefaultSettings>) => void;
  globalSettings?: {
    notifications: NotificationDefaultSettings;
  };
  disabled?: boolean;
  showCustomToggle?: boolean;
  useCustomSettings?: boolean;
  onCustomToggle?: (enabled: boolean) => void;
}

export function NotificationSettingsForm({
  value,
  onChange,
  globalSettings,
  disabled = false,
  showCustomToggle = false,
  useCustomSettings = true,
  onCustomToggle,
}: NotificationSettingsFormProps) {
  const effectiveEmailEnabled =
    value.emailEnabled ?? globalSettings?.notifications.emailEnabled ?? true;
  const effectiveNotifyOnNewReport =
    value.notifyOnNewReport ?? globalSettings?.notifications.notifyOnNewReport ?? true;
  const effectiveNotifyOnStatusChange =
    value.notifyOnStatusChange ?? globalSettings?.notifications.notifyOnStatusChange ?? true;
  const effectiveNotifyOnPriorityChange =
    value.notifyOnPriorityChange ?? globalSettings?.notifications.notifyOnPriorityChange ?? true;
  const effectiveNotifyOnAssignment =
    value.notifyOnAssignment ?? globalSettings?.notifications.notifyOnAssignment ?? true;
  const effectiveNotifyOnReporterReply =
    value.notifyOnReporterReply ?? globalSettings?.notifications.notifyOnReporterReply ?? true;
  const effectiveNotifyOnDeletion =
    value.notifyOnDeletion ?? globalSettings?.notifications.notifyOnDeletion ?? true;

  return (
    <div className="space-y-4">
      {/* Use Custom Notifications Toggle */}
      {showCustomToggle && (
        <div className="flex items-center justify-between gap-4 pb-3 border-b">
          <div className="space-y-0.5">
            <Label htmlFor="use-custom-notifications" className="text-sm font-medium">
              Use Custom Notifications
            </Label>
            <p className="text-xs text-muted-foreground">
              Enable individual notification defaults for this project
            </p>
          </div>
          <Switch
            id="use-custom-notifications"
            checked={useCustomSettings}
            onCheckedChange={(checked) => {
              onCustomToggle?.(checked);
              if (!checked) {
                // Reset to undefined when switching to global defaults
                onChange({
                  emailEnabled: undefined,
                  notifyOnNewReport: undefined,
                  notifyOnStatusChange: undefined,
                  notifyOnPriorityChange: undefined,
                  notifyOnAssignment: undefined,
                  notifyOnDeletion: undefined,
                  notifyOnNewFeedback: undefined,
                  notifyOnReporterReply: undefined,
                });
              }
            }}
          />
        </div>
      )}

      {/* Notification Settings - collapsed when custom toggle is off */}
      {(!showCustomToggle || useCustomSettings) && (
        <>
          {/* Email Notifications */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="default-email-enabled" className="text-sm font-normal">
                Email Notifications
              </Label>
              <p className="text-xs text-muted-foreground">Enable email notifications by default</p>
            </div>
            <Switch
              id="default-email-enabled"
              checked={effectiveEmailEnabled}
              onCheckedChange={(checked) => onChange({ ...value, emailEnabled: checked })}
              disabled={disabled}
            />
          </div>

          <div
            aria-disabled={!effectiveEmailEnabled || undefined}
            inert={!effectiveEmailEnabled}
            className={cn('space-y-4', !effectiveEmailEnabled && 'section-disabled')}
          >
            {/* New Reports */}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-new-report" className="text-sm font-normal">
                  New Reports
                </Label>
                <p className="text-xs text-muted-foreground">Notify on new reports</p>
              </div>
              <Switch
                id="default-new-report"
                checked={effectiveNotifyOnNewReport}
                onCheckedChange={(checked) => onChange({ ...value, notifyOnNewReport: checked })}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-new-feedback" className="text-sm font-normal">
                  New feedback
                </Label>
                <p className="text-xs text-muted-foreground">Include ratings without comments</p>
              </div>
              <Switch
                id="default-new-feedback"
                checked={
                  value.notifyOnNewFeedback ??
                  globalSettings?.notifications.notifyOnNewFeedback ??
                  false
                }
                onCheckedChange={(checked) => onChange({ ...value, notifyOnNewFeedback: checked })}
                disabled={disabled}
              />
            </div>

            {/* Status Changes */}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-status-change" className="text-sm font-normal">
                  Status Changes
                </Label>
                <p className="text-xs text-muted-foreground">Notify on status changes</p>
              </div>
              <Switch
                id="default-status-change"
                checked={effectiveNotifyOnStatusChange}
                onCheckedChange={(checked) => onChange({ ...value, notifyOnStatusChange: checked })}
                disabled={disabled}
              />
            </div>

            {/* Priority Changes */}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-priority-change" className="text-sm font-normal">
                  Priority Changes
                </Label>
                <p className="text-xs text-muted-foreground">Notify on priority changes</p>
              </div>
              <Switch
                id="default-priority-change"
                checked={effectiveNotifyOnPriorityChange}
                onCheckedChange={(checked) =>
                  onChange({ ...value, notifyOnPriorityChange: checked })
                }
                disabled={disabled}
              />
            </div>

            {/* Assignments */}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-assignment" className="text-sm font-normal">
                  Assignments
                </Label>
                <p className="text-xs text-muted-foreground">Notify on assignments</p>
              </div>
              <Switch
                id="default-assignment"
                checked={effectiveNotifyOnAssignment}
                onCheckedChange={(checked) => onChange({ ...value, notifyOnAssignment: checked })}
                disabled={disabled}
              />
            </div>

            {/* Deletions */}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-deletion" className="text-sm font-normal">
                  Deletions
                </Label>
                <p className="text-xs text-muted-foreground">Notify when reports are deleted</p>
              </div>
              <Switch
                id="default-deletion"
                checked={effectiveNotifyOnDeletion}
                onCheckedChange={(checked) => onChange({ ...value, notifyOnDeletion: checked })}
                disabled={disabled}
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="default-reporter-reply" className="text-sm font-normal">
                  Reporter replies
                </Label>
                <p className="text-xs text-muted-foreground">
                  Notify when reporters reply or submit reports
                </p>
              </div>
              <Switch
                id="default-reporter-reply"
                checked={effectiveNotifyOnReporterReply}
                onCheckedChange={(checked) =>
                  onChange({ ...value, notifyOnReporterReply: checked })
                }
                disabled={disabled}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
