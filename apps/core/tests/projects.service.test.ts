import { describe, it, expect, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import { reporterPortalSettingsService } from '../src/services/reporter-portal-settings.service';
import { toCategoryCatalog } from '@shared/categories';
import { categoriesService } from '../src/services/categories.service';
import { widgetProfilesService } from '../src/services/widget-profiles.service';
import { projectsService } from '../src/services/projects.service';
import { dashboardProjects } from '../src/services/dashboard-projects';
import { feedbackReviewService } from '../src/services/feedback-review.service';
import { feedbackReviewRepo } from '../src/database/repositories/feedback-review.repo';
import * as ee from '../src/utils/ee';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { webhooksRepo } from '../src/database/repositories/webhooks.repo';
import { integrationsRepo } from '../src/database/repositories/integrations.repo';
import { usersService } from '../src/services/users.service';
import { workflowService } from '../src/services/workflow.service';
import { Result } from '../src/utils/result';
import type { Project } from '../../../packages/shared/src/types';

const baseProject: Project = {
  id: 'prj_1',
  name: 'Project One',
  apiKey: 'proj_key',
  settings: {
    security: {
      allowedOrigins: [],
    },
  },
  reportsCount: 0,
  isActive: true,
  position: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const originalProjectsRepo = { ...projectsRepo };
const originalReportsRepo = { ...reportsRepo };
const originalWorkflowService = { ...workflowService };
const originalWebhooksRepo = { ...webhooksRepo };
const originalIntegrationsRepo = { ...integrationsRepo };
const originalUsersService = { ...usersService };

let projectById: Project | null = baseProject;
let projectByApiKey: Project | null = baseProject;
let lastProjectUpdates: Partial<Project> | undefined;
let updateReturnsProject: Project | null = baseProject;
let regenerateApiKeyProject: Project | null = { ...baseProject, apiKey: 'proj_new' };
let deletedProjectId: string | null = null;

const originalPortalPrerequisites = reporterPortalSettingsService.checkPrerequisites;

beforeEach(() => {
  reporterPortalSettingsService.checkPrerequisites = async () => Result.ok(undefined);
  projectById = baseProject;
  projectByApiKey = baseProject;
  lastProjectUpdates = undefined;
  updateReturnsProject = baseProject;
  regenerateApiKeyProject = { ...baseProject, apiKey: 'proj_new' };
  deletedProjectId = null;

  projectsRepo.create = async (input) => {
    return { ...baseProject, ...input, id: 'prj_new', apiKey: 'proj_new_key' };
  };
  projectsRepo.findById = async () => projectById;
  projectsRepo.findByApiKey = async () => projectByApiKey;
  projectsRepo.findAll = async () => [baseProject];
  workflowService.countOpenPerProject = async () => ({ [baseProject.id]: 3 });
  reportsRepo.latestCreatedAtPerProject = async () => ({
    [baseProject.id]: '2026-11-01T10:00:00.000Z',
  });
  integrationsRepo.activeTypesPerProject = async () => ({ [baseProject.id]: ['github'] });
  projectsRepo.update = async (id, updates) => {
    lastProjectUpdates = updates;
    return updateReturnsProject ? { ...updateReturnsProject, ...updates, id } : null;
  };
  projectsRepo.delete = async (id) => {
    deletedProjectId = id;
    return true;
  };
  projectsRepo.regenerateApiKey = async () => regenerateApiKeyProject;

  reportsRepo.countByProject = async () => 7;
  webhooksRepo.findByProjectId = async () => [{ id: 'whk_1' }] as never;
  usersService.getAssignableById = async (id) =>
    Result.ok({
      id,
      email: `${id}@example.com`,
      name: 'Assignee',
      role: 'viewer',
      isActive: true,
      invitationAcceptedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
});

afterEach(() => {
  reporterPortalSettingsService.checkPrerequisites = originalPortalPrerequisites;
  Object.assign(projectsRepo, originalProjectsRepo);
  Object.assign(reportsRepo, originalReportsRepo);
  Object.assign(workflowService, originalWorkflowService);
  Object.assign(webhooksRepo, originalWebhooksRepo);
  Object.assign(integrationsRepo, originalIntegrationsRepo);
  Object.assign(usersService, originalUsersService);
});

describe('project list access', () => {
  const second = { ...baseProject, id: 'prj_2' };
  const counts = [
    { projectId: baseProject.id, count: 2 },
    { projectId: second.id, count: 1 },
  ];
  beforeEach(() => {
    projectsRepo.findAll = async () => [baseProject, second];
  });

  async function expectAccessible(ids: string[], feedbackCount: number) {
    const locks = [baseProject, second].map(({ id }) => !ids.includes(id));
    expect(Result.unwrap(await projectsService.list()).map((p) => p.licenseLocked)).toEqual(locks);
    expect(
      Result.unwrap(await projectsService.listSummaries()).map((p) => p.licenseLocked)
    ).toEqual(locks);
    expect(Result.unwrap(await dashboardProjects()).map((p) => p.id)).toEqual(ids);
    using outstanding = spyOn(feedbackReviewRepo, 'outstanding').mockReturnValue(counts);
    expect(feedbackReviewService.count()).toEqual(Result.ok(feedbackCount));
  }

  it('looks up missing EE once per pass and allows every project', async () => {
    using unavailable = spyOn(ee, 'getEEProjectLicenseService').mockReturnValue(null);
    await expectAccessible([baseProject.id, second.id], 3);
    expect(unavailable).toHaveBeenCalledTimes(4);
  });

  const service = ee.getEEProjectLicenseService();
  it.skipIf(!service)('uses EE if it becomes available on the next list', async () => {
    using lookup = spyOn(ee, 'getEEProjectLicenseService').mockReturnValue(null);
    using status = spyOn(service!, 'getStatus').mockReturnValue({
      projectLimit: 1,
      usedProjects: 1,
      licensedProjectIds: [second.id],
      selectionRequired: false,
    });
    expect(Result.unwrap(await dashboardProjects())).toEqual([baseProject, second]);
    expect(status).not.toHaveBeenCalled();

    lookup.mockReturnValue(service);
    expect(Result.unwrap(await dashboardProjects())).toEqual([second]);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it.skipIf(!service)(
    'keeps the original receiver for frozen and class-based providers',
    async () => {
      class Provider {
        #allowed = second.id;
        checkAccess(id: string): Result<void> {
          return id === this.#allowed ? Result.ok(undefined) : Result.fail('Locked');
        }
      }
      const instance = Object.assign(new Provider(), {
        ...service!,
        checkAccess: Provider.prototype.checkAccess,
      });
      const frozen = Object.freeze({
        ...service!,
        checkAccess(id: string): Result<void> {
          expect(this).toBe(frozen);
          return id === second.id ? Result.ok(undefined) : Result.fail('Locked');
        },
      });
      using provider = spyOn(ee, 'getEEProjectLicenseService').mockReturnValue(frozen);
      await expectAccessible([second.id], 1);
      provider.mockReturnValue(instance);
      await expectAccessible([second.id], 1);
    }
  );

  it.skipIf(!service)('avoids extra status reads when checkAccess is bound', async () => {
    const getStatus = mock(() => ({
      projectLimit: 1,
      usedProjects: 1,
      licensedProjectIds: [second.id],
      selectionRequired: false,
    }));
    const bound = { ...service!, getStatus };
    bound.checkAccess = bound.checkAccess.bind(bound);
    using provider = spyOn(ee, 'getEEProjectLicenseService').mockReturnValue(bound);
    await expectAccessible([second.id], 1);
    expect(getStatus).toHaveBeenCalledTimes(8);
  });

  it.skipIf(!service)('checks each project with one fresh status per list', async () => {
    using access = spyOn(service!, 'checkAccess');
    using status = spyOn(service!, 'getStatus');
    for (const { projectId: id, count } of counts) {
      status.mockReturnValue({
        projectLimit: 1,
        usedProjects: 1,
        licensedProjectIds: [id],
        selectionRequired: false,
      });
      await expectAccessible([id], count);
      expect(status).toHaveBeenCalledTimes(4);
      expect(access).toHaveBeenCalledTimes(8);
      status.mockClear();
      access.mockClear();
    }

    status.mockReturnValue({
      projectLimit: 1,
      usedProjects: 2,
      licensedProjectIds: [],
      selectionRequired: true,
    });
    await expectAccessible([], 0);
  });

  it.skipIf(!service)(
    'propagates malformed selection errors and skips reads for empty lists',
    async () => {
      using status = spyOn(service!, 'getStatus').mockImplementation(() => {
        throw new Error('Invalid stored project selection');
      });
      await expect(projectsService.list()).rejects.toThrow('Invalid stored project selection');
      await expect(projectsService.listSummaries()).rejects.toThrow(
        'Invalid stored project selection'
      );
      await expect(dashboardProjects()).rejects.toThrow('Invalid stored project selection');
      using outstanding = spyOn(feedbackReviewRepo, 'outstanding').mockReturnValue(counts);
      expect(() => feedbackReviewService.count()).toThrow('Invalid stored project selection');

      status.mockClear();
      outstanding.mockReturnValue([]);
      expect(feedbackReviewService.count()).toEqual(Result.ok(0));
      projectsRepo.findAll = async () => [];
      projectById = null;
      expect(await projectsService.list()).toEqual(Result.ok([]));
      expect(await projectsService.listSummaries()).toEqual(Result.ok([]));
      expect(await dashboardProjects()).toEqual(Result.ok([]));
      expect(await dashboardProjects('missing')).toMatchObject({ code: 'NOT_FOUND' });
      expect(status).not.toHaveBeenCalled();
    }
  );
});

describe('projectsService.create', () => {
  it('rejects invalid name', async () => {
    const result = await projectsService.create({ name: ' ' });
    expect(result.success).toBe(false);
  });

  it('rejects too long name', async () => {
    const result = await projectsService.create({ name: 'a'.repeat(101) });
    expect(result.success).toBe(false);
  });

  it('creates project with trimmed name', async () => {
    using global = spyOn(categoriesService, 'getGlobal').mockResolvedValue(toCategoryCatalog());
    using validate = spyOn(widgetProfilesService, 'validateProjectCatalog').mockReturnValue(
      Result.ok(undefined)
    );
    const result = await projectsService.create({ name: ' Project ' });
    expect(global).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value.name).toBe('Project');
    }
  });
});

describe('projectsService.getById/getByApiKey/list', () => {
  it('returns NOT_FOUND when project missing', async () => {
    projectById = null;
    const result = await projectsService.getById('prj_missing');
    expect(result.success).toBe(false);
  });

  it('returns project by API key', async () => {
    const result = await projectsService.getByApiKey('proj_key');
    expect(result.success).toBe(true);
  });

  it('lists projects', async () => {
    const result = await projectsService.list();
    expect(result.success).toBe(true);
  });

  it('lists project summaries without API keys or settings', async () => {
    const result = await projectsService.listSummaries();
    expect(result.success).toBe(true);
    if (!result.success) return;
    for (const summary of result.value) {
      expect(Object.keys(summary).sort()).toEqual([
        'createdAt',
        'id',
        'integrationTypes',
        'isActive',
        'lastReportAt',
        'licenseLocked',
        'name',
        'openReportsCount',
        'reportsCount',
      ]);
      expect(summary.openReportsCount).toBe(3);
      expect(summary.lastReportAt).toBe('2026-11-01T10:00:00.000Z');
      expect(summary.integrationTypes).toEqual(['github']);
    }
  });

  it('includes only the API key prefix when requested', async () => {
    projectsRepo.findAll = async () => [{ ...baseProject, apiKey: 'proj_abcdefghijklmnop' }];
    const result = await projectsService.listSummaries({ includeApiKeyPrefix: true });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value[0]?.apiKeyPrefix).toBe('proj_abcdefg');
    expect(result.value[0]).not.toHaveProperty('apiKey');
  });

  it('reports no last report and no integrations for an empty project', async () => {
    reportsRepo.latestCreatedAtPerProject = async () => ({});
    integrationsRepo.activeTypesPerProject = async () => ({});
    const result = await projectsService.listSummaries();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value[0]?.lastReportAt).toBeNull();
    expect(result.value[0]?.integrationTypes).toEqual([]);
  });
});

describe('projectsService.update', () => {
  it('rejects when project not found', async () => {
    projectById = null;
    const result = await projectsService.update('prj_missing', { name: 'New' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid name', async () => {
    const result = await projectsService.update('prj_1', { name: ' ' });
    expect(result.success).toBe(false);
  });

  it('merges settings and trims name', async () => {
    const result = await projectsService.update('prj_1', {
      name: ' New Name ',
      settings: { security: { allowedOrigins: ['https://example.com'] } },
    });
    expect(result.success).toBe(true);
    expect(lastProjectUpdates).toMatchObject({
      name: 'New Name',
      settings: {
        security: { allowedOrigins: ['https://example.com'] },
      },
    });
  });

  it('accepts a valid default assignee', async () => {
    const result = await projectsService.update('prj_1', {
      settings: { defaultAssigneeUserId: 'usr_2' },
    });

    expect(result.success).toBe(true);
    expect(lastProjectUpdates).toMatchObject({
      settings: {
        security: { allowedOrigins: [] },
        defaultAssigneeUserId: 'usr_2',
      },
    });
  });

  it('rejects an invalid default assignee', async () => {
    usersService.getAssignableById = async () =>
      Result.fail('Assigned user must be active', 'USER_INACTIVE');

    const result = await projectsService.update('prj_1', {
      settings: { defaultAssigneeUserId: 'usr_2' },
    });

    expect(result.success).toBe(false);
  });

  it('rejects widget overrides before creating or updating a project', async () => {
    const settings = { notifyReporter: false, invitationOverrides: { invitations: [] } };
    const failure = { success: false, code: 'VALIDATION_ERROR' };
    expect(await projectsService.create({ name: 'Test', settings })).toMatchObject(failure);
    expect(await projectsService.update('prj_1', { settings })).toMatchObject(failure);
    expect(lastProjectUpdates).toBeUndefined();
  });

  it('removes every project override that is set to null', async () => {
    projectById = {
      ...baseProject,
      settings: {
        uploadLimits: { maxVideoUploadSizeMb: 10 },
        correspondenceLanguage: 'de',
        security: { allowedOrigins: ['example.com'] },
        reporterNotifications: { emailEnabled: false },
        fields: { titleRequired: true },
      },
    };

    const result = await projectsService.update('prj_1', {
      settings: {
        uploadLimits: null,
        correspondenceLanguage: null,
        security: null,
        reporterNotifications: null,
      },
    });

    expect(result.success).toBe(true);
    expect(lastProjectUpdates).toEqual({ settings: { fields: { titleRequired: true } } });
  });

  it('keeps overrides that the update does not mention', async () => {
    projectById = {
      ...baseProject,
      settings: { correspondenceLanguage: 'de', uploadLimits: { maxImageUploadSizeMb: 5 } },
    };

    const result = await projectsService.update('prj_1', { settings: { uploadLimits: null } });

    expect(result.success).toBe(true);
    expect(lastProjectUpdates).toEqual({
      settings: { correspondenceLanguage: 'de' },
    });
  });

  it('returns UPDATE_FAILED when repo update fails', async () => {
    updateReturnsProject = null;
    const result = await projectsService.update('prj_1', { name: 'New' });
    expect(result.success).toBe(false);
  });
});

describe('projectsService.delete', () => {
  it('rejects when project not found', async () => {
    projectById = null;
    const result = await projectsService.delete('prj_missing');
    expect(result.success).toBe(false);
  });

  it('deletes project', async () => {
    const result = await projectsService.delete('prj_1');
    expect(result.success).toBe(true);
    expect(deletedProjectId).toBe('prj_1');
  });
});

describe('projectsService.regenerateApiKey', () => {
  it('rejects when project not found', async () => {
    projectById = null;
    const result = await projectsService.regenerateApiKey('prj_missing');
    expect(result.success).toBe(false);
  });

  it('returns failure when api key regeneration fails', async () => {
    regenerateApiKeyProject = null;
    const result = await projectsService.regenerateApiKey('prj_1');
    expect(result.success).toBe(false);
  });

  it('returns project with new api key when successful', async () => {
    const result = await projectsService.regenerateApiKey('prj_1');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value.apiKey).toBe('proj_new');
    }
  });
});

describe('projectsService.getStats', () => {
  it('rejects when project not found', async () => {
    projectById = null;
    const result = await projectsService.getStats('prj_missing');
    expect(result.success).toBe(false);
  });

  it('returns report and webhook counts', async () => {
    const result = await projectsService.getStats('prj_1');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toEqual({ reportsCount: 7, webhooksCount: 1 });
    }
  });
});

describe('projectsService.validateOrigin', () => {
  it('rejects when project not found', async () => {
    projectByApiKey = null;
    const result = await projectsService.validateOrigin('missing', 'https://example.com');
    expect(result.success).toBe(false);
  });

  it('allows all when whitelist empty', async () => {
    projectByApiKey = { ...baseProject, settings: { security: { allowedOrigins: [] } } };
    const result = await projectsService.validateOrigin('proj_key', 'https://example.com');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toBe(true);
    }
  });

  it('matches exact origin', async () => {
    projectByApiKey = {
      ...baseProject,
      settings: { security: { allowedOrigins: ['https://example.com'] } },
    };
    const result = await projectsService.validateOrigin('proj_key', 'https://example.com');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toBe(true);
    }
  });

  it('matches wildcard origin', async () => {
    projectByApiKey = {
      ...baseProject,
      settings: { security: { allowedOrigins: ['https://*.example.com'] } },
    };
    const result = await projectsService.validateOrigin('proj_key', 'https://app.example.com');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toBe(true);
    }
  });

  it('rejects non-matching origin', async () => {
    projectByApiKey = {
      ...baseProject,
      settings: { security: { allowedOrigins: ['https://allowed.com'] } },
    };
    const result = await projectsService.validateOrigin('proj_key', 'https://blocked.com');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toBe(false);
    }
  });
});
