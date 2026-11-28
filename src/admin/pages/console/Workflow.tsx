import { useQueryClient } from '@tanstack/react-query';
import { LoadError } from '../../components/dashboard/LoadError';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Card, CardContent } from '../../components/ui/card';
import { Spinner } from '../../components/ui/spinner';
import { WorkflowEditor, useSaveWorkflowLayout } from '../../components/workflow/WorkflowEditor';
import { useUpdateSettings } from '../../hooks/useSettings';
import { useWorkflowBundle, workflowKeys, type WorkflowBundle } from '../../hooks/useWorkflow';

/** Settings > Workflow: the instance-wide workflow that projects inherit */
export function Workflow() {
  const queryClient = useQueryClient();
  const { bundle, isLoading, loadFailed, refetch } = useWorkflowBundle();
  const mutation = useUpdateSettings({ successMessage: 'Workflow settings saved' });
  const layoutMutation = useSaveWorkflowLayout();
  const customCount = Object.keys(bundle.projectWorkflows).length;

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-12">
          <Spinner className="mx-auto text-primary" />
        </CardContent>
      </Card>
    );
  }

  // Editing the defaults shown after a failed load would replace the saved workflow.
  if (loadFailed) {
    return (
      <Card>
        <LoadError what="the workflow" onRetry={refetch} />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {customCount > 0 && (
        <Alert role="note" className="border-primary/20 bg-primary/10">
          <AlertDescription>
            {customCount} project{customCount === 1 ? ' uses' : 's use'} a custom workflow and{' '}
            {customCount === 1 ? 'is' : 'are'} not affected by changes here.
          </AlertDescription>
        </Alert>
      )}
      <WorkflowEditor
        saved={bundle.workflow}
        layout={bundle.layout}
        onSave={async (draft) => {
          const { workflow } = await mutation.mutateAsync({ workflow: draft });
          queryClient.setQueryData<WorkflowBundle>(workflowKeys.all, (current) =>
            current ? { ...current, workflow } : current
          );
          return workflow;
        }}
        onSaveLayout={layoutMutation.mutate}
      />
    </div>
  );
}
