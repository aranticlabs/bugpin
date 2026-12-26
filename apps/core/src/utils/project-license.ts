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

export function checkProjectLicense(projectId: string): Result<void> {
  return getEEProjectLicenseService()?.checkAccess(projectId) ?? Result.ok(undefined);
}

/**
 * The given projects that checkProjectLicense would allow, from a single license status read.
 * Call it after the last await of a list so that every row reflects the current license.
 */
export function licensedProjectIds(projectIds: string[]): Set<string> {
  if (projectIds.length === 0) return new Set();
  const status = getEEProjectLicenseService()?.getStatus();
  if (!status || status.projectLimit === null) return new Set(projectIds);
  const licensed = new Set(status.licensedProjectIds);
  return new Set(projectIds.filter((id) => licensed.has(id)));
}
