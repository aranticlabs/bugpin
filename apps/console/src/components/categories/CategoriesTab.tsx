import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isAxiosError } from 'axios';
import type { WidgetProfileIssue } from '@shared/widget-profiles';
import { useCategorySettings } from '../../hooks/useCategorySettings';
import { issueMessage } from '../../lib/widgetProfileIssues';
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

export function CategoriesTab({ projectId }: { projectId?: string }) {
  const [confirm, setConfirm] = useState(false);
  const { data, isError, refetch, project, save, saveError, resetError } =
    useCategorySettings(projectId);
  if (!data)
    return isError ? (
      <LoadError what="categories" onRetry={() => void refetch()} />
    ) : (
      <SettingsLoadingCard />
    );
  const issues = isAxiosError<{ issues?: WidgetProfileIssue[] }>(saveError)
    ? saveError.response?.data?.issues
    : undefined;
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
      {!!issues?.length && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-1 wrap-anywhere">
            {issues.map((issue, index) => (
              <p key={index}>{issueMessage(issue, [data.categories, data.globalCategories])}</p>
            ))}
            <p>
              Keep a selected form active, select another form in the widget profile, or assign a
              different profile first.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <CategoriesEditor
        projectId={projectId}
        key={`${projectId}:${readOnly}`}
        saved={data.categories}
        builtinCategories={data.builtinCategories}
        globalCategories={data.globalCategories}
        lockedIds={data.lockedIds}
        readOnly={readOnly}
        onSave={save}
        resetError={resetError}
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
