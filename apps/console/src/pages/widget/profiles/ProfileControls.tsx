import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import { Checkbox } from '../../../components/ui/checkbox';
import {
  WIDGET_PURPOSES,
  type WidgetPurpose,
  type WidgetProfileIssue,
  type WidgetProfileSummary,
  type WidgetProfileUsage,
} from '@shared/widget-profiles';
import { issueMessage, purposeLabels } from '../../../lib/widgetProfileIssues';
import { useAssignWidgetProfile, useProfileCatalogs } from '../../../hooks/useWidgetProfiles';
import { apiErrorMessage } from '../../../lib/apiError';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '../../../components/ui/select';

export const profilesPath = '/settings/widget/profiles';
export { purposeLabels } from '../../../lib/widgetProfileIssues';
export const projectPath = (id: string) => '/projects/' + id + '?tab=widget';

type ProfileError = {
  response?: { status?: number; data?: { issues?: WidgetProfileIssue[]; error?: string } };
};
export function staleProfile(error: unknown) {
  const response = (error as ProfileError)?.response;
  return response?.status === 409 && response.data?.error === 'WIDGET_PROFILE_STALE';
}
function ProfileIssues({ issues }: { issues: WidgetProfileIssue[] }) {
  const { data } = useProfileCatalogs();
  const catalogs = data ? [data.global, ...Object.values(data.projects)] : [];
  return issues.map((issue, i) => <p key={i}>{issueMessage(issue, catalogs)}</p>);
}

export function ProfileErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  const issues = (error as ProfileError).response?.data?.issues;
  return (
    <div role="alert" className="text-sm text-destructive wrap-anywhere">
      {issues?.length ? (
        <ProfileIssues issues={issues} />
      ) : (
        apiErrorMessage(error, 'Could not complete the widget profile request.')
      )}
    </div>
  );
}

export function ProfileSelect({
  profiles,
  value,
  onChange,
  label,
  disabled,
  onCreate,
}: {
  profiles: WidgetProfileSummary[];
  value: string | null;
  onChange: (id: string | null) => void;
  label: string;
  disabled?: boolean;
  onCreate?: () => void;
}) {
  const current = profiles.find((p) => p.isDefault);
  return (
    <Select
      disabled={disabled}
      value={value === null ? 'inherit' : 'pin:' + value}
      onValueChange={(v) => {
        if (v === 'create') onCreate?.();
        else if (v) onChange(v === 'inherit' ? null : v.slice(4));
      }}
    >
      <SelectTrigger aria-label={label} className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="inherit">Global default ({current?.name})</SelectItem>
        {profiles.map((p) => (
          <SelectItem key={p.id} value={'pin:' + p.id}>
            {p.name}
          </SelectItem>
        ))}
        {onCreate && <SelectItem value="create">New profile…</SelectItem>}
      </SelectContent>
    </Select>
  );
}

export type BeforeChange = (action: () => void) => void;
export function ProjectProfileSelect({
  profiles,
  project,
  value,
  beforeChange,
  onCreate,
  disabled,
}: {
  profiles: WidgetProfileSummary[];
  project: { id: string; name: string; licenseLocked?: boolean };
  value: string | null;
  beforeChange?: BeforeChange;
  onCreate?: () => void;
  disabled?: boolean;
}) {
  const assign = useAssignWidgetProfile(project.id);
  function perform(action: () => void) {
    if (beforeChange) beforeChange(action);
    else action();
  }
  return (
    <div className="min-w-0 space-y-1">
      <ProfileSelect
        profiles={profiles}
        label={'Widget profile for ' + project.name}
        value={value}
        onChange={(id) => perform(() => assign.mutate(id))}
        disabled={disabled || assign.isPending || project.licenseLocked}
        onCreate={onCreate ? () => perform(onCreate) : undefined}
      />
      <ProfileErrorMessage error={assign.error} />
    </div>
  );
}

export function Usage({ usage }: { usage: WidgetProfileUsage[] }) {
  if (!usage.length) return <p className="text-sm font-medium">Used by 0 projects</p>;
  return <ProjectUsagePopover usage={usage} />;
}

function ProjectUsagePopover({ usage }: { usage: WidgetProfileUsage[] }) {
  const [open, setOpen] = useState(false);
  const hoverOnly = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const firstProject = useRef<HTMLAnchorElement>(null);
  const label = `Used by ${usage.length} ${usage.length === 1 ? 'project' : 'projects'}`;

  function cancelTimer() {
    window.clearTimeout(timer.current);
  }
  useEffect(() => cancelTimer, []);

  function leave() {
    cancelTimer();
    if (hoverOnly.current) timer.current = window.setTimeout(() => setOpen(false), 200);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        cancelTimer();
        if (next) hoverOnly.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        className="w-fit rounded-sm text-sm font-medium underline decoration-dotted decoration-muted-foreground underline-offset-4 hover:text-primary focus-visible:focus-ring"
        onPointerEnter={(event) => {
          cancelTimer();
          if (open || event.pointerType !== 'mouse') return;
          timer.current = window.setTimeout(() => {
            hoverOnly.current = true;
            setOpen(true);
          }, 150);
        }}
        onPointerLeave={leave}
        onClick={(event) => {
          if (open && hoverOnly.current) {
            event.preventDefault();
            hoverOnly.current = false;
            firstProject.current?.focus();
          }
        }}
      >
        {label}
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        side="top"
        align="start"
        collisionPadding={12}
        className="max-h-[min(20rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-1 text-sm"
        onPointerEnter={cancelTimer}
        onPointerLeave={leave}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!hoverOnly.current) firstProject.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (hoverOnly.current) event.preventDefault();
        }}
      >
        <ul>
          {usage.map((project, index) => (
            <li key={project.projectId}>
              <Link
                ref={index === 0 ? firstProject : undefined}
                className="flex min-h-9 items-center justify-between gap-3 rounded-sm px-2 py-1.5 hover:bg-accent focus-visible:focus-ring"
                to={projectPath(project.projectId)}
              >
                <span className="min-w-0 wrap-anywhere">{project.projectName}</span>{' '}
                <span className="text-xs text-muted-foreground">
                  {project.assignment === 'inherited' ? 'Inherited' : 'Pinned'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function PurposeChoices({
  value,
  onChange,
}: {
  value: WidgetPurpose[];
  onChange: (purposes: WidgetPurpose[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      {WIDGET_PURPOSES.map((p) => (
        <label key={p} className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={value.includes(p)}
            onCheckedChange={(checked) =>
              onChange(checked ? [...value, p] : value.filter((item) => item !== p))
            }
          />
          {purposeLabels[p]}
        </label>
      ))}
    </div>
  );
}
