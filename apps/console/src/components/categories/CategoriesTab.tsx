import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CategoryItem, CategorySettings } from '@shared/categories';
import { api } from '../../api/client';
import { useUpdateSettings } from '../../hooks/useSettings';
import { apiErrorMessage } from '../../lib/apiError';
import { LoadError } from '../dashboard/LoadError';
import { SettingsLoadingCard } from '../settings/ItemEditorControls';
import { Alert, AlertDescription } from '../ui/alert';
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
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { CategoriesEditor } from './CategoriesEditor';

interface CategoryBundle {
  categories: CategorySettings;
  builtinCategories?: CategoryItem[];
  globalCategories?: CategorySettings;
  lockedIds: string[];
  customProjectIds?: string[];
  isCustom?: boolean;
}

export function CategoriesTab({ projectId }: { projectId?: string }) {
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const queryKey = projectId ? ['project-categories', projectId] : ['settings', 'categories'];
  const path = projectId ? `/projects/${projectId}/categories` : '/settings/categories';
  const { data, isError, refetch } = useQuery({
    queryKey,
    queryFn: async () => (await api.get<CategoryBundle>(path)).data,
  });
  const settings = useUpdateSettings({ successMessage: 'Categories saved' });
  const project = useMutation({
    mutationFn: async (next: CategorySettings | null) =>
      (next ? await api.put<CategoryBundle>(path, next) : await api.delete<CategoryBundle>(path))
        .data,
    onSuccess: (next) => {
      client.setQueryData(queryKey, next);
      void client.invalidateQueries({ queryKey: ['settings', 'categories'] });
      void client.invalidateQueries({ queryKey: ['reports'] });
      toast.success(
        next.isCustom ? 'Categories saved' : 'The project now uses the global categories'
      );
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Could not update categories')),
  });
  if (!data)
    return isError ? (
      <LoadError what="categories" onRetry={() => void refetch()} />
    ) : (
      <SettingsLoadingCard />
    );
  const readOnly = Boolean(projectId && !data.isCustom);
  const count = data.customProjectIds?.length ?? 0;
  return (
    <div className="max-w-4xl space-y-4">
      {count > 0 && (
        <Alert role="note">
          <AlertDescription>
            {count} {count === 1 ? 'project uses' : 'projects use'} custom categories. Changes here
            apply only to projects that inherit categories.
          </AlertDescription>
        </Alert>
      )}
      {projectId && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {readOnly ? (
              <>
                Inherits categories from{' '}
                <Link className="underline" to="/settings/priorities-channels?tab=categories">
                  global Report Settings
                </Link>
                . Turn on Custom to edit them here.
              </>
            ) : (
              'These categories apply only to this project.'
            )}
          </p>
          <Label className="flex items-center gap-2">
            Custom
            <Switch
              aria-label="Use custom categories for this project"
              checked={!readOnly}
              disabled={project.isPending}
              onCheckedChange={(checked) =>
                checked ? project.mutate(data.categories) : setConfirm(true)
              }
            />
          </Label>
        </div>
      )}
      <CategoriesEditor
        key={`${projectId}:${readOnly}`}
        saved={data.categories}
        builtinCategories={data.builtinCategories}
        globalCategories={data.globalCategories}
        lockedIds={data.lockedIds}
        readOnly={readOnly}
        onSave={async (categories) => {
          if (projectId) await project.mutateAsync(categories);
          else {
            const saved = await settings.mutateAsync({ categories });
            client.setQueryData<CategoryBundle>(queryKey, (current) =>
              current ? { ...current, categories: saved.categories } : current
            );
            void client.invalidateQueries({ queryKey: ['project-categories'] });
          }
        }}
      />
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use global categories again?</AlertDialogTitle>
            <AlertDialogDescription>
              Project overrides will be removed. Project-only categories used by submissions will
              stay archived and filterable. Other project-only categories will be removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => project.mutate(null)}>
              Use global categories
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
