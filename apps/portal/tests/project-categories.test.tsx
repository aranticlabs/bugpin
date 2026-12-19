import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { defaultCategorySettings, publicCategories } from '@shared/categories';
import { AuthProvider } from '../src/auth/AuthProvider';
import { useProjects } from '../src/hooks/useProjects';
import { I18nProvider } from '../src/i18n/I18nProvider';
import { server } from './setup';

function ProjectCategory() {
  const category = useProjects().data?.[0]?.categories?.[0];
  return (
    <p>
      {category?.label} {category?.description}
    </p>
  );
}

it('uses the reporter locale for category overrides and built-in descriptions', async () => {
  const categories = publicCategories(defaultCategorySettings());
  categories[0]!.translations = { de: { label: 'Störung' } };
  server.use(
    http.get('/api/v2/portal/me', () =>
      HttpResponse.json({ success: true, reporter: { id: 'reporter', locale: 'de' } })
    ),
    http.get('/api/v2/portal/projects', () =>
      HttpResponse.json({ success: true, projects: [{ id: 'one', categories }] })
    )
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <I18nProvider>
          <ProjectCategory />
        </I18nProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
  expect(
    await screen.findByText('Störung Beschreibe, was schiefgelaufen ist.')
  ).toBeInTheDocument();
  expect(client.getQueryData(['portal', 'projects'])).toEqual([{ id: 'one', categories }]);
});
