import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../../../src/server/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../../src/server/database/database';
import { MigrationRunner } from '../../../src/server/database/migration-runner';
import { settingsCacheService } from '../../../src/server/services/settings-cache.service';
import { settingsService } from '../../../src/server/services/settings.service';
import { prioritiesService } from '../../../src/server/services/priorities.service';
import { channelsService } from '../../../src/server/services/channels.service';
import { cloneDefaultWorkflowSettings } from '../../../src/shared/workflow';

const originalConfig = { ...config };
const MIGRATION_NAME = '023_split_priorities_channels.sql';

describe('Migration 023: split priorities and channels out of workflow', () => {
  let directory: string;

  beforeEach(async () => {
    closeDatabase();
    settingsCacheService.invalidate();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-split-migration-'));
    Object.assign(config, {
      dataDir: directory,
      dbPath: path.join(directory, 'bugpin.db'),
      screenshotsDir: path.join(directory, 'screenshots'),
      attachmentsDir: path.join(directory, 'attachments'),
      brandingDir: path.join(directory, 'branding'),
      avatarsDir: path.join(directory, 'avatars'),
    });
    await initDatabase();
    await initSchema();
    await runMigrations();
  });

  afterEach(() => {
    closeDatabase();
    settingsCacheService.invalidate();
    fs.rmSync(directory, { recursive: true, force: true });
    Object.assign(config, originalConfig);
  });

  function replayMigration023() {
    const db = getDb();
    db.query('DELETE FROM migrations WHERE name = ?').run(MIGRATION_NAME);
    const customDir = path.join(directory, 'single-migration');
    fs.mkdirSync(customDir, { recursive: true });
    fs.copyFileSync(
      path.join(config.migrationsDir, MIGRATION_NAME),
      path.join(customDir, MIGRATION_NAME)
    );
    new MigrationRunner(db, customDir).run();
    settingsCacheService.invalidate();
  }

  it('migrates legacy global and per-project embedded priorities and channels and survives later workflow saves', async () => {
    const db = getDb();
    const legacyGlobalWorkflow = {
      ...cloneDefaultWorkflowSettings(),
      priorities: [
        { id: 'blocker', label: 'Blocker', color: 'rose', icon: 'flame' },
        { id: 'normal', label: 'Normal', color: 'amber', icon: 'signal-medium' },
      ],
      defaultPriorityId: 'blocker',
      channels: [{ id: 'slack', label: 'Slack', color: 'violet' }],
    };
    db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'workflow',
      JSON.stringify(legacyGlobalWorkflow)
    );
    db.query('DELETE FROM settings WHERE key IN (?, ?)').run('priorities', 'channels');

    const legacyProjectSettings = {
      workflow: {
        ...cloneDefaultWorkflowSettings(),
        priorities: [{ id: 'p0', label: 'P0', color: 'red', icon: 'triangle-alert' }],
        defaultPriorityId: 'p0',
        channels: [{ id: 'pagerduty', label: 'PagerDuty', color: 'red' }],
      },
    };
    db.query(
      `INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings)
       VALUES ('prj_legacy', 'Legacy', 'hash', 'bp_leg', ?)`
    ).run(JSON.stringify(legacyProjectSettings));

    replayMigration023();

    // Global values are moved to their own keys and stripped from workflow
    const globalPriorities = await prioritiesService.getGlobal();
    expect(globalPriorities.priorities.map((p) => p.id)).toEqual(['blocker', 'normal']);
    expect(globalPriorities.defaultPriorityId).toBe('blocker');

    const globalChannels = await channelsService.getGlobal();
    expect(globalChannels.channels.map((c) => c.id)).toEqual(['slack']);

    const rawGlobalWorkflow = db
      .query('SELECT value FROM settings WHERE key = ?')
      .get('workflow') as { value: string };
    const parsedGlobalWorkflow = JSON.parse(rawGlobalWorkflow.value) as Record<string, unknown>;
    expect(parsedGlobalWorkflow.priorities).toBeUndefined();
    expect(parsedGlobalWorkflow.defaultPriorityId).toBeUndefined();
    expect(parsedGlobalWorkflow.channels).toBeUndefined();

    // A subsequent workflow-only save does not lose the migrated global priorities or channels
    const wfUpdate = await settingsService.update({ workflow: cloneDefaultWorkflowSettings() });
    expect(wfUpdate.success).toBe(true);
    expect((await prioritiesService.getGlobal()).priorities.map((p) => p.id)).toEqual([
      'blocker',
      'normal',
    ]);
    expect((await channelsService.getGlobal()).channels.map((c) => c.id)).toEqual(['slack']);

    // Per-project values are moved into projects.settings.priorities / .channels and stripped from .workflow
    const projectPriorities = await prioritiesService.getProjectBundle('prj_legacy');
    expect(projectPriorities.success).toBe(true);
    if (projectPriorities.success) {
      expect(projectPriorities.value.isCustom).toBe(true);
      expect(projectPriorities.value.priorities.priorities.map((p) => p.id)).toEqual(['p0']);
      expect(projectPriorities.value.priorities.defaultPriorityId).toBe('p0');
    }

    const projectChannels = await channelsService.getProjectBundle('prj_legacy');
    expect(projectChannels.success).toBe(true);
    if (projectChannels.success) {
      expect(projectChannels.value.isCustom).toBe(true);
      expect(projectChannels.value.channels.channels.map((c) => c.id)).toEqual(['pagerduty']);
    }

    const rawProject = db.query('SELECT settings FROM projects WHERE id = ?').get('prj_legacy') as {
      settings: string;
    };
    const parsedProject = JSON.parse(rawProject.settings) as {
      workflow: Record<string, unknown>;
    };
    expect(parsedProject.workflow.priorities).toBeUndefined();
    expect(parsedProject.workflow.defaultPriorityId).toBeUndefined();
    expect(parsedProject.workflow.channels).toBeUndefined();
  });

  it('does not overwrite already-separated priorities or channels', async () => {
    const db = getDb();
    db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'priorities',
      JSON.stringify({
        priorities: [{ id: 'kept', label: 'Kept', color: 'green', icon: 'signal-high' }],
        defaultPriorityId: 'kept',
      })
    );
    db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'channels',
      JSON.stringify({
        channels: [{ id: 'kept_ch', label: 'Kept Channel', color: 'blue' }],
      })
    );
    db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'workflow',
      JSON.stringify({
        ...cloneDefaultWorkflowSettings(),
        priorities: [{ id: 'stale', label: 'Stale', color: 'red', icon: 'flame' }],
        defaultPriorityId: 'stale',
        channels: [{ id: 'stale_ch', label: 'Stale', color: 'red' }],
      })
    );

    replayMigration023();

    expect((await prioritiesService.getGlobal()).priorities.map((p) => p.id)).toEqual(['kept']);
    expect((await channelsService.getGlobal()).channels.map((c) => c.id)).toEqual(['kept_ch']);
  });
});
