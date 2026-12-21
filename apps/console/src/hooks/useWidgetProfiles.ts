import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toCategoryCatalog, type CategoryCatalog, type CategorySettings } from '@shared/categories';
import {
  normalizeWidgetProfileConfig,
  type CreateWidgetProfile,
  type UpdateWidgetProfile,
  type WidgetProfile,
  type WidgetProfileSummary,
} from '@shared/widget-profiles';
import type { Project, ProjectSummary } from '@shared/types';
import { api } from '../api/client';

const root = '/widget-profiles';
const profileKey = ['widget-profiles'];
const detail = (id: string) => root + '/' + encodeURIComponent(id);
type ProfileResponse = { profile: WidgetProfile };

export function useWidgetProfiles() {
  return useQuery({
    queryKey: profileKey,
    queryFn: async () => (await api.get<{ profiles: WidgetProfileSummary[] }>(root)).data.profiles,
  });
}

export function useWidgetProfile(id: string) {
  return useQuery({
    queryKey: [...profileKey, id],
    enabled: !!id,
    queryFn: async () => {
      const { profile } = (await api.get<ProfileResponse>(detail(id))).data;
      return { ...profile, config: normalizeWidgetProfileConfig(profile.config) };
    },
  });
}

export function useProfileProjects() {
  return useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/projects/summaries')).data.projects,
  });
}

export function useProfileProject(id?: string) {
  return useQuery({
    queryKey: ['project', id],
    enabled: !!id,
    queryFn: async () => (await api.get<{ project: Project }>('/projects/' + id)).data.project,
  });
}

type Catalog = CategorySettings | CategoryCatalog;
function convertCatalogs(data: {
  categories: Catalog;
  projectCategories: Record<string, Catalog>;
}) {
  return {
    global: toCategoryCatalog(data.categories),
    projects: Object.fromEntries(
      Object.entries(data.projectCategories ?? {}).map(([id, catalog]) => [
        id,
        toCategoryCatalog(catalog),
      ])
    ),
  };
}
export type ProfileCatalogs = ReturnType<typeof convertCatalogs>;

export function useProfileCatalogs() {
  return useQuery({
    queryKey: ['settings', 'categories'],
    queryFn: async () =>
      (await api.get<Parameters<typeof convertCatalogs>[0]>('/settings/categories')).data,
    select: convertCatalogs,
  });
}

function useProfileMutation<Input, Output extends WidgetProfile | Project | void>(
  mutationFn: (input: Input) => Promise<Output>
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (result) => {
      if (result) {
        if ('config' in result)
          client.setQueryData([...profileKey, result.id], {
            ...result,
            config: normalizeWidgetProfileConfig(result.config),
          });
        else client.setQueryData(['project', result.id], result);
      }

      await Promise.all(
        [
          profileKey,
          ['project'],
          ['projects'],
          ['project-summaries'],
          ['settings', 'categories'],
          ['project-categories'],
          ['dashboard'],
          ['feedback'],
        ].map((queryKey) => client.invalidateQueries({ queryKey }))
      );
    },
  });
}
export function useCreateWidgetProfile() {
  return useProfileMutation(
    async (input: CreateWidgetProfile) =>
      (await api.post<ProfileResponse>(root, input)).data.profile
  );
}
export function useUpdateWidgetProfile(id: string) {
  return useProfileMutation(
    async (input: UpdateWidgetProfile) =>
      (await api.put<ProfileResponse>(detail(id), input)).data.profile
  );
}
export function useDuplicateWidgetProfile() {
  return useProfileMutation(
    async ({ id, name }: { id: string; name: string }) =>
      (await api.post<ProfileResponse>(detail(id) + '/duplicate', { name })).data.profile
  );
}
export function useDefaultWidgetProfile() {
  return useProfileMutation(
    async (profileId: string) =>
      (await api.put<ProfileResponse>(root + '/default', { profileId })).data.profile
  );
}
export function useDeleteWidgetProfile() {
  return useProfileMutation(
    async ({ id, reassignTo }: { id: string; reassignTo?: string | null }) => {
      await api.delete(detail(id), reassignTo === undefined ? undefined : { data: { reassignTo } });
    }
  );
}
export function useAssignWidgetProfile(projectId: string) {
  return useProfileMutation(
    async (profileId: string | null) =>
      (
        await api.put<{ project: Project }>('/projects/' + projectId + '/widget-profile', {
          profileId,
        })
      ).data.project
  );
}
