import { spyOn } from 'bun:test';
import * as license from '../../src/utils/project-license';
import { Result } from '../../src/utils/result';

/** Makes one project read-only, as if the license did not cover it, until it is restored. */
export function lockProject(lockedId: string) {
  const check = spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
    id === lockedId ? Result.fail('Locked', 'PROJECT_NOT_LICENSED') : Result.ok(undefined)
  );
  const list = spyOn(license, 'licensedProjectIds').mockImplementation(
    (ids) => new Set(ids.filter((id) => id !== lockedId))
  );
  return {
    mockRestore() {
      check.mockRestore();
      list.mockRestore();
    },
  };
}
