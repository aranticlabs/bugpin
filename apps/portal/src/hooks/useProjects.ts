import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { localizeCategory } from '@shared/categories';
import type { PortalProject } from '@shared/portal-types';
import { useI18n } from '../i18n/I18nProvider';
import { portalApi } from '../api/reports';

export function useProjects(enabled = true) {
  const { locale } = useI18n();
  return useQuery({
    queryKey: ['portal', 'projects'],
    queryFn: ({ signal }) => portalApi.projects(signal),
    enabled,
    select: useCallback(
      (projects: PortalProject[]) =>
        projects.map((project) => ({
          ...project,
          categories: project.categories?.map((item) => localizeCategory(item, locale)),
        })),
      [locale]
    ),
  });
}
