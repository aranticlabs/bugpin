import type { Project } from '@shared/types';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { checkProjectLicense, projectLicenseForList } from '../utils/project-license.js';
import { Result } from '../utils/result.js';

export async function dashboardProjects(projectId?: string): Promise<Result<Project[]>> {
  const projects = projectId
    ? [await projectsRepo.findById(projectId)]
    : await projectsRepo.findAll();
  const license = projectLicenseForList(projects.length);
  const accessible = projects.flatMap((project) =>
    project && checkProjectLicense(project.id, license).success ? [project] : []
  );
  if (projectId && !accessible.length) return Result.fail('Project not found', 'NOT_FOUND');
  return Result.ok(accessible);
}
