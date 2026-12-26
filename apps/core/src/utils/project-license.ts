import type { ProjectLicenseService, ProjectLicenseStatus } from '../types/ee-plugin.js';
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
  // An undefined snapshot would repeat the missing EE lookup for every row.
  if (!service) return { checkAccess: () => Result.ok(undefined) };

  // Only adapt EE's plain object with writable methods. Other providers keep their receiver.
  if (
    Object.getPrototypeOf(service) !== Object.prototype ||
    !Object.getOwnPropertyDescriptor(service, 'getStatus')?.writable ||
    !Object.getOwnPropertyDescriptor(service, 'checkAccess')?.writable
  )
    return service;

  // Bound checks can ignore the receiver. Read only if checkAccess calls this.getStatus().
  let status: ProjectLicenseStatus | undefined;
  const snapshot: ProjectLicenseService = Object.create(service);
  snapshot.getStatus = () => (status ??= service.getStatus());
  return snapshot;
}

export function checkProjectLicense(projectId: string, snapshot?: ProjectAccess): Result<void> {
  const service = snapshot ?? getEEProjectLicenseService();
  return service?.checkAccess(projectId) ?? Result.ok(undefined);
}
