import {
  WORKFLOW_STATUS_ICONS,
  type WorkflowColor,
  type WorkflowStatusIcon,
} from '@shared/workflow';
import { STATUS_ICON_MAP, WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { cn } from '../../lib/utils';

export function StatusIconPicker({
  value,
  color,
  onChange,
}: {
  value: WorkflowStatusIcon;
  color: WorkflowColor;
  onChange: (icon: WorkflowStatusIcon) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Status icon">
      {WORKFLOW_STATUS_ICONS.map((iconKey) => {
        const Icon = STATUS_ICON_MAP[iconKey];
        return (
          <button
            key={iconKey}
            type="button"
            role="radio"
            aria-checked={value === iconKey}
            aria-label={iconKey}
            onClick={() => onChange(iconKey)}
            className={cn(
              'flex size-8 items-center justify-center rounded-md border transition-colors',
              value === iconKey ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
            )}
          >
            <Icon className={cn('size-4', WORKFLOW_COLOR_TEXT[color])} />
          </button>
        );
      })}
    </div>
  );
}
