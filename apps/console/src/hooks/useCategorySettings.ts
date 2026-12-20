import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CategoryItem, CategorySettings } from '@shared/categories';
import { api } from '../api/client';
import { useUpdateSettings } from './useSettings';
import { apiErrorMessage } from '../lib/apiError';

interface CategoryBundle {
  categories: CategorySettings;
  builtinCategories?: CategoryItem[];
  globalCategories?: CategorySettings;
  lockedIds: string[];
  customProjectIds?: string[];
  isCustom?: boolean;
}

export function useCategorySettings(projectId?: string) {
  const client = useQueryClient();
  const queryKey = projectId ? ['project-categories', projectId] : ['settings', 'categories'];
  const path = projectId ? `/projects/${projectId}/categories` : '/settings/categories';
  const { data, isError, refetch } = useQuery({
    queryKey,
    queryFn: async () => (await api.get<CategoryBundle>(path)).data,
  });
  const settings = useUpdateSettings({ successMessage: 'Categories saved' });
  function refresh() {
    for (const key of ['feedback', 'dashboard', 'reports'])
      void client.invalidateQueries({ queryKey: [key] });
    if (projectId) void client.invalidateQueries({ queryKey: ['project', projectId] });
  }
  const project = useMutation({
    mutationFn: async (next: CategorySettings | null) =>
      (next ? await api.put<CategoryBundle>(path, next) : await api.delete<CategoryBundle>(path))
        .data,
    onSuccess: (next) => {
      client.setQueryData(queryKey, next);
      void client.invalidateQueries({ queryKey: ['settings', 'categories'] });
      refresh();
      toast.success(
        next.isCustom ? 'Categories saved' : 'The project now uses the global categories'
      );
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Could not update categories')),
  });
  async function save(categories: CategorySettings) {
    if (projectId) await project.mutateAsync(categories);
    else {
      const saved = await settings.mutateAsync({ categories });
      client.setQueryData<CategoryBundle>(queryKey, (current) =>
        current ? { ...current, categories: saved.categories } : current
      );
      void client.invalidateQueries({ queryKey: ['project-categories'] });
      refresh();
    }
  }
  return { data, isError, refetch, project, save };
}
