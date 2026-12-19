import { projectsRepo } from '../database/repositories/projects.repo.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';

export async function dashboardProjects(
  projectId?: string
): Promise<Result<{ id: string; name: string }[]>> {
  const projects = projectId
    ? [await projectsRepo.findById(projectId)]
    : await projectsRepo.findAll();
  const accessible = projects.flatMap((project) =>
    project && checkProjectLicense(project.id).success
      ? [{ id: project.id, name: project.name }]
      : []
  );
  if (projectId && !accessible.length) return Result.fail('Project not found', 'NOT_FOUND');
  return Result.ok(accessible);
}
