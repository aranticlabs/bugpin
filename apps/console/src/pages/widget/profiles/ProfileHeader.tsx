import { useLayoutEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  enabledPurposes,
  type WidgetProfile,
  type WidgetProfileSummary,
} from '@shared/widget-profiles';
import type { Project } from '@shared/types';
import { useProfileProject } from '../../../hooks/useWidgetProfiles';
import { Button } from '../../../components/ui/button';
import {
  ProfileErrorMessage,
  ProjectProfileSelect,
  profilesPath,
  purposeLabels,
  type BeforeChange,
} from './ProfileControls';
import { Badge } from '../../../components/ui/badge';
import { Input } from '../../../components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { ApiKeyDialog } from '../../../components/project/ProjectDialogs';
import { NewProfileDialog } from './NewProfileDialog';

function Install({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const details = useProfileProject(open ? projectId : undefined);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={details.isFetching}
      >
        Install snippet
      </Button>
      {open && details.data && (
        <ApiKeyDialog
          open
          onOpenChange={setOpen}
          apiKey={details.data.apiKey}
          projectName={details.data.name}
        />
      )}
      {open && <ProfileErrorMessage error={details.error} />}
    </>
  );
}

export function ProfileHeader({
  project,
  profile,
  profiles,
  summary,
  onNameChange,
  busy,
  beforeChange,
}: {
  project?: Project;
  profile: WidgetProfile;
  profiles: WidgetProfileSummary[];
  summary: WidgetProfileSummary;
  onNameChange: (name: string) => void;
  busy: boolean;
  beforeChange: BeforeChange;
}) {
  const navigate = useNavigate();
  const active = enabledPurposes(profile.config);
  const [dialog, setDialog] = useState<'new' | 'duplicate'>();
  return (
    <>
      {dialog && (
        <NewProfileDialog
          profiles={profiles}
          duplicate={dialog === 'duplicate' ? summary : undefined}
          assignToProjectId={dialog === 'new' ? project?.id : undefined}
          onClose={() => setDialog(undefined)}
          onCreated={(created) => {
            setDialog(undefined);
            if (dialog === 'duplicate') navigate(profilesPath + '/' + created.id);
          }}
        />
      )}
      {project ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Widget profile</h2>
          <div className="max-w-md">
            <ProjectProfileSelect
              profiles={profiles}
              project={project}
              value={project.widgetProfileId ?? null}
              beforeChange={beforeChange}
              onCreate={() => setDialog('new')}
              disabled={busy}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            Global default follows future changes. Select a name to pin it. Assignments save
            immediately. Edits affect every project using this profile.
          </p>
        </div>
      ) : (
        <Link to={profilesPath} className="text-sm underline">
          All profiles
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ProfileName
          name={profile.name}
          disabled={busy}
          onChange={onNameChange}
          onDuplicate={() => beforeChange(() => setDialog('duplicate'))}
        />
        <div className="flex flex-wrap items-center gap-2">
          {summary.isDefault && <Badge>Global default</Badge>}
          {active.map((p) => (
            <Badge key={p} variant="secondary">
              {purposeLabels[p]}
            </Badge>
          ))}
        </div>
        {project && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Install projectId={project.id} />
          </div>
        )}
      </div>
    </>
  );
}

function ProfileName({
  name,
  disabled,
  onChange,
  onDuplicate,
}: {
  name: string;
  disabled: boolean;
  onChange: (name: string) => void;
  onDuplicate: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const original = useRef(name);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const renaming = useRef(false);
  useLayoutEffect(() => {
    if (editing) input.current?.focus();
    else if (refocus.current) trigger.current?.focus();
    refocus.current = false;
  }, [editing]);
  function finish(restore = false) {
    if (restore) onChange(original.current);
    refocus.current = true;
    setEditing(false);
  }
  if (editing) {
    return (
      <Input
        ref={input}
        aria-label="Profile name"
        className="h-9 max-w-full px-2 text-xl font-semibold md:text-xl"
        style={{ width: `${Math.min(Math.max(name.length, 12), 40) + 3}ch` }}
        value={name}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            finish();
          }
          if (event.key === 'Escape') {
            event.stopPropagation();
            finish(true);
          }
        }}
      />
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <h2
        className={
          'min-w-0 text-xl font-semibold wrap-anywhere' + (name ? '' : ' text-muted-foreground')
        }
      >
        {name || 'Untitled profile'}
      </h2>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Profile actions"
            disabled={disabled}
          >
            <MoreVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            // The rename field takes focus, so the menu must not hand it back to its trigger.
            if (renaming.current) event.preventDefault();
            renaming.current = false;
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              original.current = name;
              renaming.current = true;
              setEditing(true);
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDuplicate}>Duplicate</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
