import type { Project } from '@shared/types';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { licensedProjectIds } from '../utils/project-license.js';
import { Result } from '../utils/result.js';

export async function dashboardProjects(projectId?: string): Promise<Result<Project[]>> {
  const found = projectId ? [await projectsRepo.findById(projectId)] : await projectsRepo.findAll();
  const projects = found.filter((project) => project !== null);
  const licensed = licensedProjectIds(projects.map((project) => project.id));
  const accessible = projects.filter((project) => licensed.has(project.id));
  if (projectId && !accessible.length) return Result.fail('Project not found', 'NOT_FOUND');
  return Result.ok(accessible);
}
