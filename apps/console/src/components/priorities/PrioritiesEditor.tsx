import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, RotateCcw } from 'lucide-react';
import {
  PRIORITY_ICONS,
  cloneDefaultPrioritySettings,
  getVisiblePriorities,
  type PriorityIcon,
  type PriorityItem,
  type PrioritySettings,
  type PriorityUsageCounts,
} from '@shared/priorities';
import { WORKFLOW_ID_PATTERN, slugifyItemId, type WorkflowColor } from '@shared/item-primitives';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { PRIORITY_ICON_MAP } from '../report/ReportStatusPriority';
import {
  ColorPicker,
  RowActions,
  SortableItemList,
  canonical,
} from '../settings/ItemEditorControls';
import { api } from '../../api/client';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { SettingsCard } from '../ui/settings-card';
import { Switch } from '../ui/switch';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { prioritiesKeys } from '../../hooks/usePriorities';
import { sameValue } from '../../lib/changedFields';
import { cn } from '../../lib/utils';

const LABEL_MAX_LENGTH = 60;
const ID_MAX_LENGTH = 48;

interface PriorityModalState {
  editingId: string | null;
  draft: PriorityItem;
  isDefault: boolean;
}

interface PendingDelete {
  id: string;
  label: string;
  details: string[];
}

function PriorityIconPicker({
  value,
  color,
  onChange,
}: {
  value: PriorityIcon;
  color: WorkflowColor;
  onChange: (icon: PriorityIcon) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Priority icon">
      {PRIORITY_ICONS.map((iconKey) => {
        const Icon = PRIORITY_ICON_MAP[iconKey];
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

/** Moves the default priority to the first usable one when it was archived */
function withValidDefaultPriority(config: PrioritySettings): PrioritySettings {
  const current = config.priorities.find((priority) => priority.id === config.defaultPriorityId);
  if (current && !current.archived) return config;
  const replacement = getVisiblePriorities(config)[0];
  return replacement ? { ...config, defaultPriorityId: replacement.id } : config;
}

function samePriorities(a: PrioritySettings, b: PrioritySettings): boolean {
  return sameValue(canonical(a), canonical(b));
}

function usePriorityUsage(projectId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: prioritiesKeys.usage(projectId),
    queryFn: async () =>
      (
        await api.get('/settings/priorities/usage', {
          params: projectId ? { projectId } : undefined,
        })
      ).data.usage as PriorityUsageCounts,
    staleTime: 30_000,
  });
}

export interface PrioritiesEditorProps {
  saved: PrioritySettings;
  /** Scopes report usage counts to one project's reports */
  projectId?: string;
  /** Shows the priorities without allowing edits, for a project that inherits the global ones */
  readOnly?: boolean;
  /** Shown in the card action row, e.g. to switch a project between inherited and custom */
  toolbar?: ReactNode;
  onSave: (draft: PrioritySettings) => Promise<PrioritySettings>;
}

export function PrioritiesEditor({
  saved,
  projectId,
  readOnly = false,
  toolbar,
  onSave,
}: PrioritiesEditorProps) {
  const [draft, setDraft] = useState<PrioritySettings>(saved);
  const [baseline, setBaseline] = useState<PrioritySettings>(saved);
  if (saved !== baseline) {
    setBaseline(saved);
    if (readOnly || samePriorities(draft, baseline)) setDraft(saved);
  }
  const [editor, setEditor] = useState<PriorityModalState | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const {
    data: usage,
    isPending: usageLoading,
    isError: usageFailed,
  } = usePriorityUsage(projectId, !readOnly);

  const isDirty = !readOnly && !samePriorities(draft, saved);

  const handleSave = async () => {
    const updated = await onSave(draft);
    setDraft(updated);
  };

  const handleDiscard = () => {
    setDraft(saved);
  };

  const handleResetDefaults = () => {
    setDraft(cloneDefaultPrioritySettings());
    setConfirmReset(false);
  };

  const usageFor = (id: string): number => {
    if (!usage) return 0;
    return Object.prototype.hasOwnProperty.call(usage.priorities, id)
      ? (usage.priorities[id] ?? 0)
      : 0;
  };

  const requestDelete = (id: string) => {
    const priority = draft.priorities.find((item) => item.id === id);
    if (!priority) return;
    const details: string[] = [];
    if (draft.defaultPriorityId === priority.id) {
      details.push('It is the default priority, so another priority becomes the default.');
    }
    setPendingDelete({ id: priority.id, label: priority.label, details });
  };

  const applyDelete = (id: string) => {
    setDraft((c) => {
      const nextPriorities = c.priorities.filter((item) => item.id !== id);
      return {
        ...c,
        priorities: nextPriorities,
        defaultPriorityId:
          c.defaultPriorityId === id
            ? (getVisiblePriorities({ ...c, priorities: nextPriorities })[0]?.id ??
              c.defaultPriorityId)
            : c.defaultPriorityId,
      };
    });
  };

  const openNewPriority = () => {
    setIdTouched(false);
    setEditorError(null);
    setEditor({
      editingId: null,
      draft: {
        id: '',
        label: '',
        color: 'amber',
        icon: 'signal-medium',
      },
      isDefault: false,
    });
  };

  const saveEditor = () => {
    if (!editor) return;
    setEditorError(null);
    const label = editor.draft.label.trim();
    if (!label) {
      setEditorError('Label is required.');
      return;
    }

    if (editor.editingId !== null && !draft.priorities.some((p) => p.id === editor.editingId)) {
      setEditorError('This priority no longer exists. Close the dialog and try again.');
      return;
    }

    const existingIds = draft.priorities.filter((p) => p.id !== editor.editingId).map((p) => p.id);
    const id =
      editor.editingId === null
        ? editor.draft.id.trim() || slugifyItemId(label, existingIds)
        : editor.editingId;
    if (!WORKFLOW_ID_PATTERN.test(id)) {
      setEditorError('ID must use lowercase letters, numbers, hyphens, or underscores.');
      return;
    }
    if (existingIds.includes(id)) {
      setEditorError(`Priority ID "${id}" already exists.`);
      return;
    }
    const nextItem: PriorityItem = { ...editor.draft, id, label };
    const setAsDefault = !nextItem.archived && editor.isDefault;
    setDraft((current) => ({
      ...current,
      priorities:
        editor.editingId === null
          ? [...current.priorities, nextItem]
          : current.priorities.map((item) => (item.id === editor.editingId ? nextItem : item)),
      ...(setAsDefault ? { defaultPriorityId: id } : {}),
    }));
    setEditor(null);
  };

  const isCurrentDefaultPriority =
    editor !== null && editor.editingId !== null && draft.defaultPriorityId === editor.editingId;

  const pendingDeleteSaved = pendingDelete
    ? saved.priorities.some((item) => item.id === pendingDelete.id)
    : false;
  const pendingDeleteUsageCount = !pendingDelete
    ? 0
    : !pendingDeleteSaved
      ? 0
      : usage
        ? usageFor(pendingDelete.id)
        : null;

  return (
    <div className="max-w-4xl space-y-4">
      {!readOnly && (
        <UnsavedChangesGuard
          isDirty={isDirty}
          onSave={() => handleSave().catch(() => false)}
          onDiscard={handleDiscard}
        />
      )}

      {(toolbar || !readOnly) && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {toolbar}
          {!readOnly && (
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmReset(true)}>
              <RotateCcw className="mr-1.5 size-3.5" />
              Reset to defaults
            </Button>
          )}
        </div>
      )}

      <div inert={readOnly} className="inert:opacity-70">
        <SettingsCard
          title="Priorities"
          description="Ordered from most urgent to least urgent. This order is used when sorting reports by priority."
          action={
            <Button type="button" size="sm" onClick={openNewPriority}>
              <Plus className="mr-1.5 size-4" />
              Add Priority
            </Button>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Label htmlFor="default-priority" className="text-sm">
              Default priority
            </Label>
            <Select
              value={draft.defaultPriorityId}
              onValueChange={(value) => setDraft((c) => ({ ...c, defaultPriorityId: value }))}
            >
              <SelectTrigger id="default-priority" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getVisiblePriorities(draft).map((priority) => (
                  <SelectItem key={priority.id} value={priority.id}>
                    {priority.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              Used when a report is submitted without a priority.
            </span>
          </div>
          <SortableItemList
            items={draft.priorities}
            readOnly={readOnly}
            onReorder={(priorities) => setDraft((current) => ({ ...current, priorities }))}
          >
            {(priority) => {
              const Icon = PRIORITY_ICON_MAP[priority.icon];
              return (
                <>
                  <div className="flex min-w-0 items-center gap-3">
                    <Icon className={cn('size-4 shrink-0', WORKFLOW_COLOR_TEXT[priority.color])} />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{priority.label}</span>
                      <span className="font-mono text-xs text-muted-foreground">{priority.id}</span>
                      {draft.defaultPriorityId === priority.id && (
                        <Badge variant="secondary" className="text-xs">
                          Default
                        </Badge>
                      )}
                      {priority.archived && (
                        <Badge variant="outline" className="text-xs">
                          Archived
                        </Badge>
                      )}
                    </div>
                  </div>
                  <RowActions
                    label={priority.label}
                    archived={priority.archived}
                    onEdit={() => {
                      setIdTouched(true);
                      setEditorError(null);
                      setEditor({
                        editingId: priority.id,
                        draft: { ...priority },
                        isDefault: draft.defaultPriorityId === priority.id,
                      });
                    }}
                    onToggleArchive={() =>
                      setDraft((c) =>
                        withValidDefaultPriority({
                          ...c,
                          priorities: c.priorities.map((item) =>
                            item.id === priority.id
                              ? { ...item, archived: !item.archived || undefined }
                              : item
                          ),
                        })
                      )
                    }
                    onDelete={() => requestDelete(priority.id)}
                  />
                </>
              );
            }}
          </SortableItemList>
        </SettingsCard>
      </div>

      <Dialog open={editor !== null} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent className="max-w-lg">
          {editor && (
            <>
              <DialogHeader>
                <DialogTitle>{editor.editingId === null ? 'Add' : 'Edit'} Priority</DialogTitle>
                <DialogDescription>
                  Changes take effect across the Admin Console after you save.
                </DialogDescription>
              </DialogHeader>

              <DialogBody contentClassName="space-y-4 py-1">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="priority-item-label">Label</Label>
                    <Input
                      id="priority-item-label"
                      value={editor.draft.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        setEditor((current) => {
                          if (!current) return null;
                          const nextDraft = { ...current.draft, label };
                          if (current.editingId === null && !idTouched) {
                            nextDraft.id = slugifyItemId(
                              label,
                              draft.priorities.map((p) => p.id)
                            );
                          }
                          return { ...current, draft: nextDraft };
                        });
                      }}
                      placeholder="e.g. Blocker"
                      maxLength={LABEL_MAX_LENGTH}
                      autoFocus
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="priority-item-id">ID</Label>
                    <Input
                      id="priority-item-id"
                      className="font-mono"
                      value={editor.draft.id}
                      disabled={editor.editingId !== null}
                      onChange={(e) => {
                        setIdTouched(true);
                        const id = e.target.value.toLowerCase();
                        setEditor((current) =>
                          current ? { ...current, draft: { ...current.draft, id } } : null
                        );
                      }}
                      placeholder="blocker"
                      maxLength={ID_MAX_LENGTH}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Color</Label>
                  <ColorPicker
                    value={editor.draft.color}
                    onChange={(color) =>
                      setEditor((current) =>
                        current ? { ...current, draft: { ...current.draft, color } } : null
                      )
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label>Icon</Label>
                  <PriorityIconPicker
                    value={editor.draft.icon}
                    color={editor.draft.color}
                    onChange={(icon) =>
                      setEditor((current) =>
                        current ? { ...current, draft: { ...current.draft, icon } } : null
                      )
                    }
                  />
                </div>

                <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="priority-default">Default priority</Label>
                    <p className="text-xs text-muted-foreground">
                      {editor.draft.archived
                        ? 'Archived priorities cannot be the default. Restore it first.'
                        : isCurrentDefaultPriority
                          ? 'Used when a report is submitted without a priority. Pick another priority to change the default.'
                          : 'Used when a report is submitted without a priority.'}
                    </p>
                  </div>
                  <Switch
                    id="priority-default"
                    checked={!editor.draft.archived && editor.isDefault}
                    disabled={editor.draft.archived || isCurrentDefaultPriority}
                    onCheckedChange={(checked) =>
                      setEditor((current) => (current ? { ...current, isDefault: checked } : null))
                    }
                  />
                </div>

                {editorError && (
                  <p role="alert" className="text-sm text-destructive">
                    {editorError}
                  </p>
                )}
              </DialogBody>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditor(null)}>
                  Cancel
                </Button>
                <Button type="button" onClick={saveEditor}>
                  {editor.editingId === null ? 'Add' : 'Apply'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          {pendingDelete && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete priority "{pendingDelete.label}"?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2">
                    {pendingDeleteUsageCount !== null && pendingDeleteUsageCount > 0 ? (
                      <p>
                        {pendingDeleteUsageCount} report{pendingDeleteUsageCount === 1 ? '' : 's'}{' '}
                        {pendingDeleteUsageCount === 1 ? 'uses' : 'use'} it, so it cannot be
                        deleted. Archive it instead to hide it from pickers.
                      </p>
                    ) : pendingDeleteUsageCount === null && usageLoading ? (
                      <p>Checking whether any reports use it...</p>
                    ) : pendingDeleteUsageCount === null && usageFailed ? (
                      <p>
                        Could not check whether any reports use it. The deletion takes effect when
                        you save, and saving fails if reports still use it.
                      </p>
                    ) : (
                      <p>No reports use it. The deletion takes effect when you save.</p>
                    )}
                    {(pendingDeleteUsageCount === 0 ||
                      (pendingDeleteUsageCount === null && usageFailed)) &&
                      pendingDelete.details.length > 0 && (
                        <ul className="list-disc space-y-1 pl-5">
                          {pendingDelete.details.map((detail) => (
                            <li key={detail}>{detail}</li>
                          ))}
                        </ul>
                      )}
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                {pendingDeleteUsageCount !== null && pendingDeleteUsageCount > 0 ? (
                  <AlertDialogAction
                    onClick={() => {
                      const { id } = pendingDelete;
                      setDraft((c) =>
                        withValidDefaultPriority({
                          ...c,
                          priorities: c.priorities.map((item) =>
                            item.id === id ? { ...item, archived: true } : item
                          ),
                        })
                      );
                    }}
                  >
                    Archive
                  </AlertDialogAction>
                ) : (
                  <AlertDialogAction
                    disabled={pendingDeleteUsageCount === null && usageLoading}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => applyDelete(pendingDelete.id)}
                  >
                    Delete
                  </AlertDialogAction>
                )}
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset priorities to the defaults?</AlertDialogTitle>
            <AlertDialogDescription>
              Custom priorities are replaced by the built-in ones. Nothing changes until you save,
              and saving fails if reports still use a removed priority.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleResetDefaults}>Reset</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
