import type { ProjectLicenseService } from '../types/ee-plugin.js';
import { getEEProjectLicenseService } from './ee.js';
import { Result } from './result.js';

export class ProjectLicenseError extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'ProjectLicenseError';
  }
}

type ProjectAccess = Pick<ProjectLicenseService, 'checkAccess'>;

/** Use only for one synchronous pass after all list queries have finished. */
export function projectLicenseForList(rowCount: number): ProjectAccess | undefined {
  if (rowCount < 2) return undefined;
  const service = getEEProjectLicenseService();
  if (!service) return undefined;

  // EE's checkAccess calls this.getStatus(). Share that read without changing the EE singleton.
  const status = service.getStatus();
  const snapshot: ProjectLicenseService = Object.create(service);
  snapshot.getStatus = () => status;
  return snapshot;
}

export function checkProjectLicense(projectId: string, snapshot?: ProjectAccess): Result<void> {
  const service = snapshot ?? getEEProjectLicenseService();
  return service?.checkAccess(projectId) ?? Result.ok(undefined);
}
