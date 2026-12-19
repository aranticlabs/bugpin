import { useQuery } from '@tanstack/react-query';
import { localizeCategory } from '@shared/categories';
import { useI18n } from '../i18n/I18nProvider';
import { portalApi } from '../api/reports';

export function useProjects(enabled = true) {
  const { locale } = useI18n();
  return useQuery({
    queryKey: ['portal', 'projects'],
    queryFn: ({ signal }) => portalApi.projects(signal),
    enabled,
    select: (projects) =>
      projects.map((project) => ({
        ...project,
        categories: project.categories?.map((item) => localizeCategory(item, locale)),
      })),
  });
}
