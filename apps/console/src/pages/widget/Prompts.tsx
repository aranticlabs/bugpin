import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CategorySettings } from '@shared/categories';
import type { ProjectPrompts, PromptSettings } from '@shared/prompts';
import { api } from '../../api/client';
import { LoadError } from '../../components/dashboard/LoadError';
import { SettingsLoadingCard } from '../../components/settings/ItemEditorControls';
import { PromptEditor } from '../../components/widget/PromptEditor';
import { apiErrorMessage } from '../../lib/apiError';

interface Bundle {
  global: PromptSettings;
  project?: ProjectPrompts;
}

export function Prompts({ projectId }: { projectId?: string }) {
  const client = useQueryClient();
  const path = projectId ? `/prompts/${projectId}` : '/prompts';
  const queryKey = ['prompts', projectId];
  const prompts = useQuery({
    queryKey,
    queryFn: async () => (await api.get<Bundle>(path)).data,
  });
  const categories = useQuery({
    queryKey: projectId ? ['project-categories', projectId] : ['settings', 'categories'],
    queryFn: async () =>
      (
        await api.get<{ categories: CategorySettings }>(
          projectId ? `/projects/${projectId}/categories` : '/settings/categories'
        )
      ).data,
  });
  if (prompts.isError || categories.isError)
    return (
      <LoadError
        what="prompts"
        onRetry={() => {
          void prompts.refetch();
          void categories.refetch();
        }}
      />
    );
  if (!prompts.data || !categories.data) return <SettingsLoadingCard />;
  return (
    <PromptEditor
      key={projectId}
      global={prompts.data.global}
      project={prompts.data.project}
      categories={categories.data.categories.categories}
      onSave={async (settings) => {
        try {
          const { data } = await api.put<Bundle>(path, settings);
          client.setQueryData(queryKey, data);
          void client.invalidateQueries({ queryKey: ['prompts'] });
          toast.success('Prompts saved');
        } catch (error) {
          toast.error(apiErrorMessage(error, 'Could not save prompts'));
          throw error;
        }
      }}
    />
  );
}
