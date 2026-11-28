import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { toast } from 'sonner';
import type { WorkflowLayout, WorkflowSettings } from '@shared/workflow';
import { api } from '../../api/client';
import { workflowKeys } from '../../hooks/useWorkflow';
import { apiErrorMessage } from '../../lib/apiError';
import { WorkflowEditor, useSaveWorkflowLayout } from '../workflow/WorkflowEditor';
import { LoadError } from '../dashboard/LoadError';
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
import { Card, CardContent } from '../ui/card';
import { Label } from '../ui/label';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';

interface ProjectWorkflowBundle {
  workflow: WorkflowSettings;
  layout: WorkflowLayout;
  isCustom: boolean;
  globalWorkflow: WorkflowSettings;
  globalLayout: WorkflowLayout;
}

type ProjectWorkflowResponse = Pick<ProjectWorkflowBundle, 'workflow' | 'layout' | 'isCustom'>;

export function ProjectWorkflow({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const queryKey = workflowKeys.project(projectId);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: async () =>
      (await api.get(`/projects/${projectId}/workflow`)).data as ProjectWorkflowBundle,
  });

  const refresh = (next: ProjectWorkflowResponse) => {
    queryClient.setQueryData<ProjectWorkflowBundle>(queryKey, (current) =>
      current ? { ...current, ...next } : current
    );
    void queryClient.invalidateQueries({ queryKey: workflowKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  const save = useMutation({
    mutationFn: async (workflow: WorkflowSettings) =>
      (await api.put(`/projects/${projectId}/workflow`, workflow)).data as ProjectWorkflowResponse,
    onSuccess: refresh,
  });

  const revert = useMutation({
    mutationFn: async () =>
      (await api.delete(`/projects/${projectId}/workflow`)).data as ProjectWorkflowResponse,
    onSuccess: (next) => {
      refresh(next);
      toast.success('The project now uses the global workflow');
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Failed to revert the workflow')),
  });

  const layoutMutation = useSaveWorkflowLayout(projectId);

  if (isError && !data) {
    return (
      <Card>
        <LoadError what="the project workflow" onRetry={() => void refetch()} />
      </Card>
    );
  }

  if (isLoading || !data) {
    return (
      <Card>
        <CardContent className="py-12">
          <Spinner className="mx-auto text-primary" />
        </CardContent>
      </Card>
    );
  }

  const customSwitch = (
    <div className="flex shrink-0 items-center gap-2">
      <Label htmlFor="use-custom-workflow" className="text-sm font-normal text-muted-foreground">
        Custom
      </Label>
      <Switch
        id="use-custom-workflow"
        aria-label="Use a custom workflow for this project"
        checked={data.isCustom}
        disabled={save.isPending || revert.isPending}
        onCheckedChange={(checked) => {
          if (checked) {
            // A custom workflow starts as a copy of the global one.
            save.mutate(data.globalWorkflow, {
              onSuccess: () => toast.success('The project now has its own workflow'),
              onError: (error) =>
                toast.error(apiErrorMessage(error, 'Failed to create a custom workflow')),
            });
          } else {
            setConfirmRevert(true);
          }
        }}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      {!data.isCustom && (
        <Alert role="note" className="border-primary/20 bg-primary/10">
          <Info className="h-4 w-4" />
          <AlertDescription>
            Inherits the global workflow. Turn on Custom to change it for this project.{' '}
            <Link to="/settings/workflow" className="underline">
              Edit global workflow
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <WorkflowEditor
        key={`${projectId}:${data.isCustom ? 'custom' : 'inherited'}`}
        saved={data.workflow}
        layout={data.layout}
        projectId={projectId}
        readOnly={!data.isCustom}
        toolbar={customSwitch}
        onSave={async (draft) => {
          try {
            const next = await save.mutateAsync(draft);
            toast.success('Workflow settings saved');
            return next.workflow;
          } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to save workflow settings'));
            throw error;
          }
        }}
        onSaveLayout={layoutMutation.mutate}
      />

      <AlertDialog open={confirmRevert} onOpenChange={setConfirmRevert}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use the global workflow again?</AlertDialogTitle>
            <AlertDialogDescription>
              This project's custom statuses, priorities, channels and transitions are removed.
              Reverting fails while reports still use a status, priority or channel the global
              workflow does not have.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => revert.mutate()}>
              Use global workflow
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
