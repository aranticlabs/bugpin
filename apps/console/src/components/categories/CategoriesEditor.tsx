import { useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { categoryForm, type CategoryItem, type CategorySettings } from '@shared/categories';
import { slugifyItemId } from '@shared/item-primitives';
import { sameValue } from '../../lib/changedFields';
import { canonical, RowActions, SortableItemList } from '../settings/ItemEditorControls';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { SettingsCard } from '../ui/settings-card';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { CategoryDialog, CategoryIcon, presetLabels } from './CategoryDialog';

function newId(label: string) {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return `${slugifyItemId(label, []).slice(0, 30)}-${suffix}`;
}

export function CategoriesEditor({
  saved,
  projectId,
  builtinCategories,
  globalCategories,
  lockedIds,
  readOnly,
  onSave,
}: {
  saved: CategorySettings;
  projectId?: string;
  builtinCategories?: CategoryItem[];
  globalCategories?: CategorySettings;
  lockedIds: string[];
  readOnly: boolean;
  onSave: (categories: CategorySettings) => Promise<void>;
}) {
  const [edits, setEdits] = useState<CategorySettings>();
  const [deleting, setDeleting] = useState<CategoryItem>();
  const [editor, setEditor] = useState<CategoryItem>();
  const draft = edits ?? saved;
  const currentIds = new Set(draft.categories.map((item) => item.id));
  const missing = (globalCategories?.categories ?? builtinCategories)?.filter(
    (item) => !currentIds.has(item.id)
  );
  const change = (categories: CategoryItem[], defaultCategoryId = draft.defaultCategoryId) =>
    setEdits({ categories, defaultCategoryId });
  const apply = (item: CategoryItem, makeDefault: boolean) => {
    const updated = item.id ? item : { ...item, id: newId(item.label) };
    const next = item.id
      ? draft.categories.map((previous) => (previous.id === updated.id ? updated : previous))
      : [...draft.categories, updated];
    change(next, makeDefault ? updated.id : draft.defaultCategoryId);
    setEditor(undefined);
  };
  const remove = (item: CategoryItem, action: 'archive' | 'delete') => {
    if (item.id === draft.defaultCategoryId) {
      toast.error('Choose another public default category first.');
      return;
    }
    if (action === 'delete') setDeleting(item);
    else
      change(
        draft.categories.map((previous) =>
          previous.id === item.id ? { ...item, archived: !item.archived || undefined } : previous
        )
      );
  };
  return (
    <>
      {!readOnly && (
        <UnsavedChangesGuard
          guardedSearchParams={projectId ? ['tab'] : undefined}
          isDirty={!sameValue(canonical(saved), canonical(draft))}
          onSave={async () => {
            try {
              await onSave(draft);
              setEdits(undefined);
              return true;
            } catch {
              return false;
            }
          }}
          onDiscard={() => setEdits(undefined)}
        />
      )}
      <SettingsCard
        title="Categories"
        description="Public categories appear in the widget and Reporter Portal, with the default first. The team can also use internal categories."
        action={
          !readOnly && (
            <div className="flex flex-wrap gap-2">
              {missing && missing.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline">
                      {globalCategories ? 'Add from global' : 'Add from defaults'}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {missing.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={() => change([...draft.categories, item])}
                      >
                        <CategoryIcon item={item} />
                        {item.label}
                        {item.archived && ' (archived)'}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <Button
                size="sm"
                onClick={() =>
                  setEditor({
                    id: '',
                    label: '',
                    description: '',
                    preset: 'custom',
                    destination: 'reports',
                    icon: 'tag',
                    color: 'sky',
                    public: false,
                    ...categoryForm('custom'),
                  })
                }
              >
                <Plus className="mr-1 size-4" />
                Add Category
              </Button>
            </div>
          )
        }
      >
        <SortableItemList
          items={draft.categories}
          readOnly={readOnly}
          onReorder={(categories) => change(categories)}
        >
          {(item) => (
            <>
              <div className="flex min-w-0 items-center gap-3">
                <CategoryIcon item={item} />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all text-sm font-medium">{item.label}</span>
                    {item.id === draft.defaultCategoryId && (
                      <Badge variant="secondary">Default</Badge>
                    )}
                    <Badge variant="outline">
                      {item.archived ? 'Archived' : item.public ? 'Public' : 'Internal'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {presetLabels[item.preset]} →{' '}
                    {item.destination === 'reports' ? 'Reports' : 'Feedback'}
                  </p>
                </div>
              </div>
              {!readOnly && (
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Duplicate ${item.label}`}
                    title="Duplicate"
                    onClick={() =>
                      setEditor({
                        ...item,
                        id: '',
                        label: `${item.label.slice(0, 53)} (copy)`,
                        archived: undefined,
                        public: false,
                      })
                    }
                  >
                    <Copy className="size-4" />
                  </Button>
                  <RowActions
                    label={item.label}
                    archived={item.archived}
                    onEdit={() => setEditor(item)}
                    onToggleArchive={() => remove(item, 'archive')}
                    onDelete={() => remove(item, 'delete')}
                  />
                </div>
              )}
            </>
          )}
        </SortableItemList>
      </SettingsCard>
      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.label}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Deletion takes effect when you save. If any submission references this category,
              archive it instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => change(draft.categories.filter((item) => item.id !== deleting?.id))}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {editor && (
        <CategoryDialog
          initial={editor}
          creating={!editor.id}
          locked={lockedIds.includes(editor.id)}
          isDefault={draft.defaultCategoryId === editor.id}
          onClose={() => setEditor(undefined)}
          onApply={apply}
        />
      )}
    </>
  );
}
