import { useState } from 'react';
import { categoryFormText } from '@shared/category-form-text';
import { useTheme } from '../../../contexts/ThemeContext';
import { Link, useNavigate } from 'react-router-dom';
import { Bug, MessageSquareHeart, Plus } from 'lucide-react';
import { cn } from '../../../lib/utils';
import type { WidgetProfileSummary, WidgetPurpose } from '@shared/widget-profiles';
import {
  useDefaultWidgetProfile,
  useDeleteWidgetProfile,
  useProfileCatalogs,
  useProfileProjects,
  useWidgetProfiles,
} from '../../../hooks/useWidgetProfiles';
import { Button } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { SettingsCard } from '../../../components/ui/settings-card';
import { SettingsLoadingCard } from '../../../components/settings/ItemEditorControls';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../../components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/ui/table';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { WidgetLauncherPreview } from '../../../components/WidgetLauncherButtonSettingsForm';
import { NewProfileDialog } from './NewProfileDialog';
import {
  ProfileErrorMessage,
  ProfileSelect,
  ProjectProfileSelect,
  Usage,
  profilesPath,
  projectPath,
  purposeLabels,
} from './ProfileControls';
import { launchers } from './ProfilePreview';
import { formOptions } from './ProfileForms';

function ChangeProfileDialog({
  profile,
  profiles,
  remove,
  onClose,
}: {
  profile: WidgetProfileSummary;
  profiles: WidgetProfileSummary[];
  remove: boolean;
  onClose: () => void;
}) {
  const [replacement, setReplacement] = useState<string | null>(null);
  const deletion = useDeleteWidgetProfile();
  const change = useDefaultWidgetProfile();
  const busy = deletion.isPending || change.isPending;
  const affected = remove
    ? [
        ...profile.usage.map((project) => project.projectName),
        ...(profile.deletedPinNames ?? []).map((name) => name + ' (deleted)'),
      ]
    : profiles.flatMap((p) =>
        p.usage.filter((u) => u.assignment === 'inherited').map((u) => u.projectName)
      );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {remove
              ? 'Delete ' + profile.name + '?'
              : 'Use ' + profile.name + ' as the global default?'}
          </DialogTitle>
          <DialogDescription>
            {remove
              ? affected.length
                ? 'Choose a replacement for every assigned project.'
                : 'This permanently deletes the profile.'
              : 'All inheriting projects will switch. Pinned projects keep their profiles.'}
          </DialogDescription>
        </DialogHeader>
        {!!affected.length && <p className="text-sm wrap-anywhere">{affected.join(', ')}</p>}
        {remove && !!affected.length && (
          <ProfileSelect
            profiles={profiles.filter((p) => p.id !== profile.id)}
            value={replacement}
            onChange={setReplacement}
            label="Reassign projects"
          />
        )}
        <ProfileErrorMessage error={deletion.error ?? change.error} />
        <DialogFooter>
          <Button disabled={busy} variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            variant={remove ? 'destructive' : 'default'}
            onClick={() =>
              remove
                ? deletion.mutate(
                    { id: profile.id, reassignTo: affected.length ? replacement : undefined },
                    { onSuccess: onClose }
                  )
                : change.mutate(profile.id, { onSuccess: onClose })
            }
          >
            {remove ? 'Delete profile' : 'Use as default'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const purposeStyles = {
  reports: {
    icon: Bug,
    background: 'bg-sky-500/6 dark:bg-sky-400/10',
    accent: 'bg-sky-500/12 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200',
  },
  feedback: {
    icon: MessageSquareHeart,
    background: 'bg-violet-500/6 dark:bg-violet-400/10',
    accent: 'bg-violet-500/12 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200',
  },
};

function ProfileCardPreview({
  profile,
  items,
  choices,
}: {
  profile: WidgetProfileSummary;
  items: ReturnType<typeof launchers>;
  choices: Record<WidgetPurpose, ReturnType<typeof formOptions>>;
}) {
  const { resolvedTheme } = useTheme();
  return (
    <div role="group" aria-label={profile.name + ' preview'} className="overflow-hidden rounded-lg">
      {items.map(({ value, purposes }) => {
        const edge = value.launcherStyle === 'edge';
        const left = edge ? value.edgeSide === 'left' : value.position.endsWith('left');
        return (
          <div
            key={purposes.join()}
            className={cn(
              'flex min-h-32 flex-wrap',
              purposes.length === 2
                ? 'bg-linear-to-b from-sky-500/6 to-violet-500/6 dark:from-sky-400/10 dark:to-violet-400/10'
                : purposeStyles[purposes[0]].background,
              !edge && value.position.startsWith('top') && 'flex-wrap-reverse',
              left && 'flex-row-reverse'
            )}
          >
            <div className="flex min-w-0 flex-1 basis-48 flex-col justify-center gap-3 p-4">
              {purposes.map((purpose) => {
                const { icon: Icon, accent } = purposeStyles[purpose];
                const { categoryIds, defaultCategoryId } = profile[purpose].forms;
                return (
                  <div key={purpose} className="flex items-start gap-3">
                    <span
                      className={cn('grid size-10 shrink-0 place-items-center rounded-lg', accent)}
                    >
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold">{purposeLabels[purpose]}</p>
                      <p className="text-foreground/70">
                        {categoryIds
                          .map(
                            (id) =>
                              (choices[purpose].get(id)?.label ?? id) +
                              (defaultCategoryId === id ? ' (default)' : '')
                          )
                          .join(', ')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            {value.visible ? (
              <div
                inert
                aria-hidden="true"
                className={cn(
                  'max-w-full',
                  edge ? 'self-center' : 'self-end',
                  left ? 'mr-auto' : 'ml-auto'
                )}
              >
                <WidgetLauncherPreview
                  inFlow
                  tabLabel={
                    purposes.includes('feedback')
                      ? categoryFormText.en.destinationFeedback
                      : categoryFormText.en.destinationReports
                  }
                  mode={value.theme === 'auto' ? resolvedTheme : value.theme}
                  value={{ ...value, showCaptureItems: false }}
                />
              </div>
            ) : (
              <p className="self-center p-4 text-muted-foreground">Launcher hidden</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function cardOrder(profile: WidgetProfileSummary) {
  return profile.isDefault ? 0 : profile.enabledPurposes.length;
}

export function ProfilesLibrary() {
  const list = useWidgetProfiles();
  const projectList = useProfileProjects();
  const catalogs = useProfileCatalogs();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<
    | { action: 'new' }
    | { action: 'duplicate' | 'delete' | 'default'; profile: WidgetProfileSummary }
  >();
  const close = () => setDialog(undefined);
  const error = list.error ?? projectList.error ?? catalogs.error;
  if (error) return <ProfileErrorMessage error={error} />;
  if (!list.data || !projectList.data || !catalogs.data) return <SettingsLoadingCard />;
  const profiles = list.data;
  const cards = [...profiles].sort((a, b) => cardOrder(a) - cardOrder(b));
  const projects = projectList.data;
  const choices = {
    reports: formOptions(catalogs.data, projects, 'reports'),
    feedback: formOptions(catalogs.data, projects, 'feedback'),
  };
  const pins = new Map(
    profiles.flatMap((p) =>
      p.usage.filter((u) => u.assignment === 'pinned').map((u) => [u.projectId, p.id] as const)
    )
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value="" onValueChange={(path) => navigate(path)}>
          <SelectTrigger className="w-72 max-w-full" aria-label="Jump to profile or project">
            <SelectValue placeholder="Jump to profile or project" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Profiles</SelectLabel>
              {profiles.map((p) => (
                <SelectItem key={p.id} value={profilesPath + '/' + p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>Projects</SelectLabel>
              {projects.map((p) => (
                <SelectItem key={p.id} value={projectPath(p.id)}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button onClick={() => setDialog({ action: 'new' })}>
          <Plus /> New profile
        </Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
        {cards.map((p) => {
          const items = launchers(p);
          const origin = projects.find((project) => project.id === p.createdFromProjectId);
          const path = profilesPath + '/' + p.id;
          return (
            <SettingsCard
              key={p.id}
              title={p.name}
              className="flex min-w-0 flex-col wrap-anywhere [&_[role=heading]]:leading-snug"
              badge={p.isDefault ? <Badge>Global default</Badge> : null}
              contentClassName="flex flex-1 flex-col gap-4 text-sm"
            >
              <ProfileCardPreview profile={p} items={items} choices={choices} />
              <p className="text-muted-foreground">
                {p.enabledPurposes.length === 1
                  ? 'Single launcher'
                  : p.launcherMode === 'combined'
                    ? 'Combined launcher'
                    : 'Separate launchers'}{' '}
                · {items.filter((item) => item.value.visible).length} visible · Invitations{' '}
                {p.invitationsEnabled && p.enabledPurposes.includes('feedback') ? 'on' : 'off'}
              </p>
              {origin && (
                <p className="text-sm text-muted-foreground">Created from {origin.name}</p>
              )}
              <Usage usage={p.usage} />
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" asChild>
                  <Link to={path}>Edit</Link>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog({ action: 'duplicate', profile: p })}
                >
                  Duplicate
                </Button>
                {!p.isDefault && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDialog({ action: 'default', profile: p })}
                    >
                      Use as default
                    </Button>
                    <Button
                      size="sm"
                      variant="outline-destructive"
                      className="ml-auto"
                      onClick={() => setDialog({ action: 'delete', profile: p })}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </SettingsCard>
          );
        })}
      </div>
      <SettingsCard
        title="Projects"
        description="Choose Global default to follow future changes. Choosing a name pins that profile, even if it is the current default."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Widget profile</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {projects.map((project) => (
              <TableRow key={project.id}>
                <TableCell>
                  <Link className="underline" to={projectPath(project.id)}>
                    {project.name}
                  </Link>
                </TableCell>
                <TableCell className="min-w-56">
                  <ProjectProfileSelect
                    project={project}
                    profiles={profiles}
                    value={pins.get(project.id) ?? null}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SettingsCard>
      {dialog &&
        (dialog.action === 'new' || dialog.action === 'duplicate' ? (
          <NewProfileDialog
            profiles={profiles}
            duplicate={dialog.action === 'duplicate' ? dialog.profile : undefined}
            onClose={close}
            onCreated={(p) => {
              close();
              navigate(profilesPath + '/' + p.id);
            }}
          />
        ) : (
          <ChangeProfileDialog
            profile={dialog.profile}
            profiles={profiles}
            remove={dialog.action === 'delete'}
            onClose={close}
          />
        ))}
    </>
  );
}
