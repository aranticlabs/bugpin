import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Plus, RotateCcw } from 'lucide-react';
import {
  ANY_TRANSITION_SOURCE,
  STATUS_CATEGORIES,
  STATUS_CATEGORY_LABELS,
  WORKFLOW_ID_PATTERN,
  cloneDefaultWorkflowSettings,
  slugifyWorkflowId,
  type StatusCategory,
  type WorkflowLayout,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowUsageCounts,
} from '@shared/workflow';
import { STATUS_ICON_MAP, WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { WorkflowDiagram, type WorkflowLayoutUpdate } from './WorkflowDiagram';
import { canBeInitialStatus, dropOrphanedPositions, keepDraftPositions } from './workflowGraph';
import {
  ColorPicker,
  RowActions,
  SortableItemList,
  canonical,
} from '../settings/ItemEditorControls';
import { StatusIconPicker } from './WorkflowEditorControls';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { workflowKeys } from '../../hooks/useWorkflow';
import { apiErrorMessage } from '../../lib/apiError';
import { toast } from 'sonner';
import { sameValue } from '../../lib/changedFields';
import { cn } from '../../lib/utils';

const STATUS_ROW_GRID = 'grid-cols-[minmax(0,1fr)_6rem_4.5rem_4.5rem]';

/** Moves the initial status to the first usable one when it was archived or stopped counting as Open */
function withValidInitialStatus(workflow: WorkflowSettings): WorkflowSettings {
  const initial = workflow.statuses.find((status) => status.id === workflow.initialStatusId);
  if (initial && canBeInitialStatus(initial)) return workflow;
  const replacement = workflow.statuses.find(canBeInitialStatus);
  return replacement ? { ...workflow, initialStatusId: replacement.id } : workflow;
}

const CATEGORY_DESCRIPTIONS: Record<StatusCategory, string> = {
  open: 'Still needs work. New reports start here.',
  resolved: 'Fixed. Records when and by whom, and counts as resolved.',
  closed: 'Done without a fix. Reporters can no longer reply.',
};

interface StatusModalState {
  index: number | null;
  draft: WorkflowStatus;
}

interface PendingDelete {
  index: number;
  label: string;
  details: string[];
  usageCount: number;
}

const LABEL_MAX_LENGTH = 60;
const ID_MAX_LENGTH = 48;

function stripLayoutPositions(workflow: WorkflowSettings) {
  const { startPosition: _startPosition, ...rest } = workflow;
  return {
    ...rest,
    statuses: workflow.statuses.map(({ position: _position, ...status }) => status),
  };
}

function sameWorkflow(a: WorkflowSettings, b: WorkflowSettings): boolean {
  return sameValue(canonical(stripLayoutPositions(a)), canonical(stripLayoutPositions(b)));
}

/** The diagram reads coordinates from the workflow, so the separately stored layout is applied */
function withLayout(workflow: WorkflowSettings, layout: WorkflowLayout): WorkflowSettings {
  const startPosition = layout.startPosition ?? workflow.startPosition;
  return {
    ...workflow,
    ...(startPosition ? { startPosition } : {}),
    statuses: workflow.statuses.map((status) => {
      const position = layout.statusPositions[status.id] ?? status.position;
      return position ? { ...status, position } : status;
    }),
  };
}

function mergeLayout(layout: WorkflowLayout, update: WorkflowLayoutUpdate): WorkflowLayout {
  return {
    ...(update.startPosition || layout.startPosition
      ? { startPosition: update.startPosition ?? layout.startPosition }
      : {}),
    statusPositions: { ...layout.statusPositions, ...(update.statusPositions ?? {}) },
  };
}

function useWorkflowUsage(projectId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: workflowKeys.usage(projectId),
    queryFn: async () =>
      (
        await api.get('/settings/workflow/usage', {
          params: projectId ? { projectId } : undefined,
        })
      ).data.usage as WorkflowUsageCounts,
    staleTime: 30_000,
  });
}

export function useSaveWorkflowLayout(projectId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (update: WorkflowLayoutUpdate) =>
      (
        await api.put('/settings/workflow/layout', {
          ...update,
          ...(projectId ? { projectId } : {}),
        })
      ).data.layout as WorkflowLayout,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: projectId ? workflowKeys.project(projectId) : workflowKeys.all,
      });
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Failed to save diagram layout')),
  });
}

export interface WorkflowEditorProps {
  saved: WorkflowSettings;
  layout: WorkflowLayout;
  /** Scopes report usage counts to one project's reports */
  projectId?: string;
  /** Shows the workflow without allowing edits, for a project that inherits the global one */
  readOnly?: boolean;
  /** Shown next to the tabs, e.g. to switch a project between inherited and custom */
  toolbar?: ReactNode;
  onSave: (draft: WorkflowSettings) => Promise<WorkflowSettings>;
  onSaveLayout: (update: WorkflowLayoutUpdate) => void;
}

export function WorkflowEditor({
  saved,
  layout: savedLayout,
  projectId,
  readOnly = false,
  toolbar,
  onSave,
  onSaveLayout,
}: WorkflowEditorProps) {
  const [draft, setDraft] = useState<WorkflowSettings>(saved);
  // The saved workflow the draft started from. A newer saved workflow replaces a draft without
  // edits, and an inherited workflow, which has no draft of its own, always follows it.
  const [baseline, setBaseline] = useState<WorkflowSettings>(saved);
  if (saved !== baseline) {
    setBaseline(saved);
    if (readOnly || sameWorkflow(draft, baseline)) setDraft(saved);
  }
  const [layout, setLayout] = useState<WorkflowLayout>(savedLayout);
  const [editor, setEditor] = useState<StatusModalState | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const { data: usage } = useWorkflowUsage(projectId, !readOnly);

  useEffect(() => {
    setLayout((current) => keepDraftPositions(savedLayout, current, saved));
  }, [savedLayout, saved]);

  // A status that was discarded or deleted must not hand its position to a later status
  // that reuses the ID.
  useEffect(() => {
    setLayout((current) => dropOrphanedPositions(current, draft, saved));
  }, [draft, saved]);

  const isDirty = !readOnly && !sameWorkflow(draft, saved);

  const diagramWorkflow = useMemo(() => withLayout(draft, layout), [draft, layout]);

  const handleLayoutChange = useCallback(
    (update: WorkflowLayoutUpdate) => {
      setLayout((current) => mergeLayout(current, update));
      if (!readOnly) onSaveLayout(update);
    },
    [onSaveLayout, readOnly]
  );

  const handleSave = async () => {
    const updated = await onSave(draft);
    setDraft(updated);
  };

  const handleDiscard = () => {
    setDraft(saved);
  };

  const handleResetDefaults = () => {
    setDraft(cloneDefaultWorkflowSettings());
    setConfirmReset(false);
  };

  const usageFor = (id: string): number => {
    if (!usage) return 0;
    return Object.prototype.hasOwnProperty.call(usage.statuses, id) ? (usage.statuses[id] ?? 0) : 0;
  };

  const requestDelete = (index: number) => {
    const status = draft.statuses[index];
    if (!status) return;
    const { label, id } = status;
    const details: string[] = [];
    const transitions = draft.transitions.filter((t) => t.from === id || t.to === id).length;
    if (transitions > 0)
      details.push(`${transitions} transition${transitions === 1 ? '' : 's'} will be removed.`);
    if (draft.initialStatusId === id) {
      details.push('It is the initial status, so another Open status becomes the initial one.');
    }
    // Usage counts reflect saved reports, so a status added in this draft is never in use.
    const usageCount = saved.statuses.some((item) => item.id === id) ? usageFor(id) : 0;
    setPendingDelete({ index, label, details, usageCount });
  };

  const applyDelete = (index: number) => {
    setDraft((c) => {
      const status = c.statuses[index];
      if (!status) return c;
      const nextStatuses = c.statuses.filter((_, idx) => idx !== index);
      const nextInitial =
        c.initialStatusId === status.id
          ? (nextStatuses.find((s) => !s.archived && s.category === 'open')?.id ??
            c.initialStatusId)
          : c.initialStatusId;
      return {
        ...c,
        statuses: nextStatuses,
        initialStatusId: nextInitial,
        transitions: c.transitions.filter((t) => t.from !== status.id && t.to !== status.id),
      };
    });
  };

  const openNewStatus = () => {
    setIdTouched(false);
    setEditorError(null);
    setEditor({
      index: null,
      draft: {
        id: '',
        label: '',
        category: 'open',
        color: 'blue',
        icon: 'circle-dot',
      },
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

    const existingIds = draft.statuses.filter((_, idx) => idx !== editor.index).map((s) => s.id);
    const id =
      editor.index === null
        ? editor.draft.id.trim() || slugifyWorkflowId(label, existingIds)
        : editor.draft.id;
    if (!WORKFLOW_ID_PATTERN.test(id)) {
      setEditorError('ID must use lowercase letters, numbers, hyphens, or underscores.');
      return;
    }
    if (existingIds.includes(id)) {
      setEditorError(`Status ID "${id}" already exists.`);
      return;
    }
    const nextItem: WorkflowStatus = { ...editor.draft, id, label };
    setDraft((current) => {
      if (editor.index === null) {
        const transitionId = slugifyWorkflowId(
          `any_to_${id}`,
          current.transitions.map((t) => t.id)
        );
        return {
          ...current,
          statuses: [...current.statuses, nextItem],
          transitions: [
            ...current.transitions,
            { id: transitionId, from: ANY_TRANSITION_SOURCE, to: id, label: 'From any' },
          ],
        };
      }
      return withValidInitialStatus({
        ...current,
        statuses: current.statuses.map((item, idx) => (idx === editor.index ? nextItem : item)),
      });
    });
    setEditor(null);
  };

  return (
    <div className="space-y-6">
      {!readOnly && (
        <UnsavedChangesGuard
          isDirty={isDirty}
          onSave={() => handleSave().catch(() => false)}
          onDiscard={handleDiscard}
        />
      )}

      <Tabs defaultValue="diagram" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="max-w-full overflow-x-auto">
            <TabsList>
              <TabsTrigger value="diagram">Diagram</TabsTrigger>
              <TabsTrigger value="statuses">Statuses</TabsTrigger>
            </TabsList>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {toolbar}
            {!readOnly && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw className="mr-1.5 size-3.5" />
                Reset to defaults
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <TabsContent value="diagram" className="mt-0">
            <WorkflowDiagram
              workflow={diagramWorkflow}
              readOnly={readOnly}
              onChange={setDraft}
              onLayoutChange={handleLayoutChange}
              onDeleteStatus={requestDelete}
              onAddStatus={openNewStatus}
              onEditStatus={(index) => {
                const status = draft.statuses[index];
                if (!status) return;
                setIdTouched(true);
                setEditorError(null);
                setEditor({ index, draft: { ...status } });
              }}
            />
          </TabsContent>

          <TabsContent value="statuses" inert={readOnly} className="max-w-4xl inert:opacity-70">
            <SettingsCard
              title="Statuses"
              description="Define the workflow states reports move through. Their order is the column order on the Kanban board and applies to status pickers, filters and sorting. Archive a status to hide it from pickers without affecting existing reports."
              action={
                <Button type="button" size="sm" onClick={openNewStatus}>
                  <Plus className="mr-1.5 size-4" />
                  Add Status
                </Button>
              }
            >
              <div className="flex items-center gap-2 px-3 pb-2 text-xs font-medium text-muted-foreground">
                <span className="w-8 shrink-0" />
                <div className={cn('grid min-w-0 flex-1 gap-3', STATUS_ROW_GRID)}>
                  <span>Status</span>
                  <span className="flex items-center gap-1">
                    Counts as
                    <TooltipProvider delayDuration={200}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:focus-ring"
                            aria-label="What Counts as means"
                          >
                            <Info className="size-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-72 space-y-1.5 text-left">
                          <p>Tells BugPin what a status means, whatever its name.</p>
                          {STATUS_CATEGORIES.map((category) => (
                            <p key={category}>
                              <span className="font-medium">
                                {STATUS_CATEGORY_LABELS[category]}:
                              </span>{' '}
                              {CATEGORY_DESCRIPTIONS[category]}
                            </p>
                          ))}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </span>
                  <span>On Board</span>
                  <span>In Portal</span>
                </div>
                <span className="w-[6.5rem] shrink-0" />
              </div>
              <SortableItemList
                items={draft.statuses}
                readOnly={readOnly}
                onReorder={(statuses) => setDraft((current) => ({ ...current, statuses }))}
              >
                {(status, index) => {
                  const Icon = STATUS_ICON_MAP[status.icon];
                  return (
                    <>
                      <div
                        className={cn('grid min-w-0 flex-1 items-center gap-3', STATUS_ROW_GRID)}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Icon
                            className={cn('size-4 shrink-0', WORKFLOW_COLOR_TEXT[status.color])}
                          />
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="font-medium text-sm">{status.label}</span>
                            <span className="font-mono text-xs text-muted-foreground">
                              {status.id}
                            </span>
                            {status.archived && (
                              <Badge variant="outline" className="text-xs">
                                Archived
                              </Badge>
                            )}
                          </div>
                        </div>
                        <div>
                          <Badge variant="secondary" className="text-xs">
                            {STATUS_CATEGORY_LABELS[status.category]}
                          </Badge>
                        </div>
                        <Switch
                          checked={!status.archived && !status.hiddenFromBoard}
                          disabled={readOnly || status.archived}
                          aria-label={`Show ${status.label} on the board`}
                          onCheckedChange={(checked) =>
                            setDraft((c) => ({
                              ...c,
                              statuses: c.statuses.map((item, idx) =>
                                idx === index
                                  ? { ...item, hiddenFromBoard: !checked || undefined }
                                  : item
                              ),
                            }))
                          }
                        />
                        <Switch
                          checked={!status.archived && !status.hiddenFromPortal}
                          disabled={readOnly || status.archived}
                          aria-label={`Show ${status.label} in the Reporter Portal`}
                          onCheckedChange={(checked) =>
                            setDraft((c) => ({
                              ...c,
                              statuses: c.statuses.map((item, idx) =>
                                idx === index
                                  ? { ...item, hiddenFromPortal: !checked || undefined }
                                  : item
                              ),
                            }))
                          }
                        />
                      </div>
                      <RowActions
                        label={status.label}
                        archived={status.archived}
                        onEdit={() => {
                          setIdTouched(true);
                          setEditorError(null);
                          setEditor({ index, draft: { ...status } });
                        }}
                        onToggleArchive={() =>
                          setDraft((c) =>
                            withValidInitialStatus({
                              ...c,
                              statuses: c.statuses.map((item, idx) =>
                                idx === index
                                  ? { ...item, archived: !item.archived || undefined }
                                  : item
                              ),
                            })
                          )
                        }
                        onDelete={() => requestDelete(index)}
                      />
                    </>
                  );
                }}
              </SortableItemList>
            </SettingsCard>
          </TabsContent>
        </div>
      </Tabs>

      <Dialog open={editor !== null} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent className="max-w-lg">
          {editor && (
            <>
              <DialogHeader>
                <DialogTitle>{editor.index === null ? 'Add' : 'Edit'} Status</DialogTitle>
                <DialogDescription>
                  Changes take effect across the Admin Console after you save.
                </DialogDescription>
              </DialogHeader>

              <DialogBody contentClassName="space-y-4 py-1">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="workflow-item-label">Label</Label>
                    <Input
                      id="workflow-item-label"
                      value={editor.draft.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        setEditor((current) => {
                          if (!current) return null;
                          const nextDraft = { ...current.draft, label };
                          if (current.index === null && !idTouched) {
                            nextDraft.id = slugifyWorkflowId(
                              label,
                              draft.statuses.map((s) => s.id)
                            );
                          }
                          return { ...current, draft: nextDraft };
                        });
                      }}
                      placeholder="e.g. QA Review"
                      maxLength={LABEL_MAX_LENGTH}
                      autoFocus
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="workflow-item-id">ID</Label>
                    <Input
                      id="workflow-item-id"
                      className="font-mono"
                      value={editor.draft.id}
                      disabled={editor.index !== null}
                      onChange={(e) => {
                        setIdTouched(true);
                        const id = e.target.value.toLowerCase();
                        setEditor((current) =>
                          current ? { ...current, draft: { ...current.draft, id } } : null
                        );
                      }}
                      placeholder="qa_review"
                      maxLength={ID_MAX_LENGTH}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="workflow-status-category">Counts as</Label>
                  <Select
                    value={editor.draft.category}
                    onValueChange={(value) =>
                      setEditor((current) =>
                        current
                          ? {
                              ...current,
                              draft: { ...current.draft, category: value as StatusCategory },
                            }
                          : null
                      )
                    }
                  >
                    <SelectTrigger id="workflow-status-category">
                      <SelectValue>{STATUS_CATEGORY_LABELS[editor.draft.category]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {STATUS_CATEGORIES.map((category) => (
                        <SelectItem key={category} value={category}>
                          <span className="flex flex-col">
                            <span>{STATUS_CATEGORY_LABELS[category]}</span>
                            <span className="text-xs text-muted-foreground">
                              {CATEGORY_DESCRIPTIONS[category]}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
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
                  <StatusIconPicker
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
                    <Label htmlFor="workflow-status-on-board">Show on board</Label>
                    <p className="text-xs text-muted-foreground">
                      Gives this status its own column on the Kanban board.
                    </p>
                  </div>
                  <Switch
                    id="workflow-status-on-board"
                    checked={!editor.draft.archived && !editor.draft.hiddenFromBoard}
                    disabled={editor.draft.archived}
                    onCheckedChange={(checked) =>
                      setEditor((current) =>
                        current
                          ? {
                              ...current,
                              draft: { ...current.draft, hiddenFromBoard: !checked || undefined },
                            }
                          : null
                      )
                    }
                  />
                </div>

                <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="workflow-status-in-portal">Show in Reporter Portal</Label>
                    <p className="text-xs text-muted-foreground">
                      Gives this status its own column and tab in the Reporter Portal.
                    </p>
                  </div>
                  <Switch
                    id="workflow-status-in-portal"
                    checked={!editor.draft.archived && !editor.draft.hiddenFromPortal}
                    disabled={editor.draft.archived}
                    onCheckedChange={(checked) =>
                      setEditor((current) =>
                        current
                          ? {
                              ...current,
                              draft: {
                                ...current.draft,
                                hiddenFromPortal: !checked || undefined,
                              },
                            }
                          : null
                      )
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
                  {editor.index === null ? 'Add' : 'Apply'}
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
                <AlertDialogTitle>Delete status "{pendingDelete.label}"?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2">
                    {pendingDelete.usageCount > 0 ? (
                      <p>
                        {pendingDelete.usageCount} report{pendingDelete.usageCount === 1 ? '' : 's'}{' '}
                        {pendingDelete.usageCount === 1 ? 'uses' : 'use'} it, so it cannot be
                        deleted. Archive it instead to hide it from pickers.
                      </p>
                    ) : (
                      <p>No reports use it. The deletion takes effect when you save.</p>
                    )}
                    {pendingDelete.usageCount === 0 && pendingDelete.details.length > 0 && (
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
                {pendingDelete.usageCount > 0 ? (
                  <AlertDialogAction
                    onClick={() => {
                      const { index } = pendingDelete;
                      setDraft((c) =>
                        withValidInitialStatus({
                          ...c,
                          statuses: c.statuses.map((item, idx) =>
                            idx === index ? { ...item, archived: true } : item
                          ),
                        })
                      );
                    }}
                  >
                    Archive
                  </AlertDialogAction>
                ) : (
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => applyDelete(pendingDelete.index)}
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
            <AlertDialogTitle>Reset statuses and transitions to the defaults?</AlertDialogTitle>
            <AlertDialogDescription>
              Custom statuses and transitions are replaced by the built-in ones. Nothing changes
              until you save, and saving fails if reports still use a removed status.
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
