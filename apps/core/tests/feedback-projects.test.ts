import { afterEach, expect, it, spyOn, mock } from 'bun:test';
import { dashboardProjects } from '../src/services/dashboard-projects';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import * as license from '../src/utils/project-license';
import { Result } from '../src/utils/result';
import type { Project } from '@shared/types';

afterEach(() => mock.restore());

it('excludes unavailable projects and returns the same error for unknown and locked IDs', async () => {
  const visible = { id: 'a', name: 'Visible' } as Project;
  const locked = { id: 'b', name: 'Locked' } as Project;
  spyOn(projectsRepo, 'findAll').mockResolvedValue([visible, locked]);
  spyOn(projectsRepo, 'findById').mockImplementation(
    async (id) => [visible, locked].find((p) => p.id === id) ?? null
  );
  spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
    id === 'a' ? Result.ok(undefined) : Result.fail('Locked', 'PROJECT_NOT_LICENSED')
  );
  expect(await dashboardProjects()).toEqual(Result.ok([visible]));
  expect(await dashboardProjects('a')).toEqual(Result.ok([visible]));
  expect(await dashboardProjects('b')).toEqual(Result.fail('Project not found', 'NOT_FOUND'));
  expect(await dashboardProjects('missing')).toEqual(await dashboardProjects('b'));
});
