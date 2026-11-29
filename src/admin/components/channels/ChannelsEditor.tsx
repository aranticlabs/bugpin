import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, RotateCcw } from 'lucide-react';
import {
  cloneDefaultChannelSettings,
  type ChannelItem,
  type ChannelSettings,
  type ChannelUsageCounts,
} from '@shared/channels';
import { WORKFLOW_ID_PATTERN, slugifyItemId } from '@shared/item-primitives';
import { WORKFLOW_COLOR_BG } from '@shared-ui/lib/status';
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
import { SettingsCard } from '../ui/settings-card';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { channelsKeys } from '../../hooks/useChannels';
import { sameValue } from '../../lib/changedFields';
import { cn } from '../../lib/utils';

const LABEL_MAX_LENGTH = 60;
const ID_MAX_LENGTH = 48;

interface ChannelModalState {
  editingId: string | null;
  draft: ChannelItem;
}

interface PendingDelete {
  id: string;
  label: string;
}

function sameChannels(a: ChannelSettings, b: ChannelSettings): boolean {
  return sameValue(canonical(a), canonical(b));
}

function useChannelUsage(projectId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: channelsKeys.usage(projectId),
    queryFn: async () =>
      (
        await api.get('/settings/channels/usage', {
          params: projectId ? { projectId } : undefined,
        })
      ).data.usage as ChannelUsageCounts,
    staleTime: 30_000,
  });
}

export interface ChannelsEditorProps {
  saved: ChannelSettings;
  /** Scopes report usage counts to one project's reports */
  projectId?: string;
  /** Shows the channels without allowing edits, for a project that inherits the global ones */
  readOnly?: boolean;
  /** Shown in the action row, e.g. to switch a project between inherited and custom */
  toolbar?: ReactNode;
  onSave: (draft: ChannelSettings) => Promise<ChannelSettings>;
}

export function ChannelsEditor({
  saved,
  projectId,
  readOnly = false,
  toolbar,
  onSave,
}: ChannelsEditorProps) {
  const [draft, setDraft] = useState<ChannelSettings>(saved);
  const [baseline, setBaseline] = useState<ChannelSettings>(saved);
  if (saved !== baseline) {
    setBaseline(saved);
    if (readOnly || sameChannels(draft, baseline)) setDraft(saved);
  }
  const [editor, setEditor] = useState<ChannelModalState | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const {
    data: usage,
    isPending: usageLoading,
    isError: usageFailed,
  } = useChannelUsage(projectId, !readOnly);

  const isDirty = !readOnly && !sameChannels(draft, saved);

  const handleSave = async () => {
    const updated = await onSave(draft);
    setDraft(updated);
  };

  const handleDiscard = () => {
    setDraft(saved);
  };

  const handleResetDefaults = () => {
    setDraft(cloneDefaultChannelSettings());
    setConfirmReset(false);
  };

  const usageFor = (id: string): number => {
    if (!usage) return 0;
    return Object.prototype.hasOwnProperty.call(usage.channels, id) ? (usage.channels[id] ?? 0) : 0;
  };

  const requestDelete = (id: string) => {
    const channel = draft.channels.find((item) => item.id === id);
    if (!channel) return;
    setPendingDelete({ id: channel.id, label: channel.label });
  };

  const applyDelete = (id: string) => {
    setDraft((c) => ({ ...c, channels: c.channels.filter((item) => item.id !== id) }));
  };

  const openNewChannel = () => {
    setIdTouched(false);
    setEditorError(null);
    setEditor({
      editingId: null,
      draft: {
        id: '',
        label: '',
        color: 'sky',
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

    if (editor.editingId !== null && !draft.channels.some((c) => c.id === editor.editingId)) {
      setEditorError('This channel no longer exists. Close the dialog and try again.');
      return;
    }

    const existingIds = draft.channels.filter((c) => c.id !== editor.editingId).map((c) => c.id);
    const id =
      editor.editingId === null
        ? editor.draft.id.trim() || slugifyItemId(label, existingIds)
        : editor.editingId;
    if (!WORKFLOW_ID_PATTERN.test(id)) {
      setEditorError('ID must use lowercase letters, numbers, hyphens, or underscores.');
      return;
    }
    if (existingIds.includes(id)) {
      setEditorError(`Channel ID "${id}" already exists.`);
      return;
    }
    const nextItem: ChannelItem = { ...editor.draft, id, label };
    setDraft((current) => ({
      ...current,
      channels:
        editor.editingId === null
          ? [...current.channels, nextItem]
          : current.channels.map((item) => (item.id === editor.editingId ? nextItem : item)),
    }));
    setEditor(null);
  };

  const pendingDeleteSaved = pendingDelete
    ? saved.channels.some((item) => item.id === pendingDelete.id)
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
          title="Channels"
          description="Source channels available when creating a manual report in the Admin Console."
          action={
            <Button type="button" size="sm" onClick={openNewChannel}>
              <Plus className="mr-1.5 size-4" />
              Add Channel
            </Button>
          }
        >
          {draft.channels.length === 0 ? (
            <p className="rounded-md border border-dashed py-8 text-center text-sm text-muted-foreground">
              No channels configured. Add a channel to tag manual reports by source.
            </p>
          ) : (
            <SortableItemList
              items={draft.channels}
              readOnly={readOnly}
              onReorder={(channels) => setDraft((current) => ({ ...current, channels }))}
            >
              {(channel) => (
                <>
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        'size-2.5 rounded-full shrink-0',
                        WORKFLOW_COLOR_BG[channel.color]
                      )}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{channel.label}</span>
                      <span className="font-mono text-xs text-muted-foreground">{channel.id}</span>
                      {channel.archived && (
                        <Badge variant="outline" className="text-xs">
                          Archived
                        </Badge>
                      )}
                    </div>
                  </div>
                  <RowActions
                    label={channel.label}
                    archived={channel.archived}
                    onEdit={() => {
                      setIdTouched(true);
                      setEditorError(null);
                      setEditor({ editingId: channel.id, draft: { ...channel } });
                    }}
                    onToggleArchive={() =>
                      setDraft((c) => ({
                        ...c,
                        channels: c.channels.map((item) =>
                          item.id === channel.id
                            ? { ...item, archived: !item.archived || undefined }
                            : item
                        ),
                      }))
                    }
                    onDelete={() => requestDelete(channel.id)}
                  />
                </>
              )}
            </SortableItemList>
          )}
        </SettingsCard>
      </div>

      <Dialog open={editor !== null} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent className="max-w-lg">
          {editor && (
            <>
              <DialogHeader>
                <DialogTitle>{editor.editingId === null ? 'Add' : 'Edit'} Channel</DialogTitle>
                <DialogDescription>
                  Changes take effect across the Admin Console after you save.
                </DialogDescription>
              </DialogHeader>

              <DialogBody contentClassName="space-y-4 py-1">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="channel-item-label">Label</Label>
                    <Input
                      id="channel-item-label"
                      value={editor.draft.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        setEditor((current) => {
                          if (!current) return null;
                          const nextDraft = { ...current.draft, label };
                          if (current.editingId === null && !idTouched) {
                            nextDraft.id = slugifyItemId(
                              label,
                              draft.channels.map((c) => c.id)
                            );
                          }
                          return { ...current, draft: nextDraft };
                        });
                      }}
                      placeholder="e.g. Slack"
                      maxLength={LABEL_MAX_LENGTH}
                      autoFocus
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="channel-item-id">ID</Label>
                    <Input
                      id="channel-item-id"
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
                      placeholder="slack"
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
                <AlertDialogTitle>Delete channel "{pendingDelete.label}"?</AlertDialogTitle>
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
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                {pendingDeleteUsageCount !== null && pendingDeleteUsageCount > 0 ? (
                  <AlertDialogAction
                    onClick={() => {
                      const { id } = pendingDelete;
                      setDraft((c) => ({
                        ...c,
                        channels: c.channels.map((item) =>
                          item.id === id ? { ...item, archived: true } : item
                        ),
                      }));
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
            <AlertDialogTitle>Reset channels to the defaults?</AlertDialogTitle>
            <AlertDialogDescription>
              Custom channels are replaced by the built-in ones. Nothing changes until you save, and
              saving fails if reports still use a removed channel.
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
