import { describe, expect, it } from 'vitest';
import {
  buildProjectSettingsUpdate,
  projectSettingsToForm,
} from '../../src/components/project/settings/projectSettingsForm';
import type { ProjectSettings } from '@shared/types';

describe('project portal settings updates', () => {
  it.each<ProjectSettings | undefined>([
    undefined,
    {},
    { reporterPortal: { enabled: false, allowNewReports: false } },
    { reporterPortal: { enabled: true, allowNewReports: false } },
    { reporterPortal: { enabled: true, allowNewReports: true } },
  ])('omits an unchanged normalized portal while saving unrelated settings: %j', (saved) => {
    const form = projectSettingsToForm(saved, null);
    const update = buildProjectSettingsUpdate(
      saved,
      { ...form, defaultAssigneeUserId: 'user-2' },
      undefined
    );
    expect(update).not.toHaveProperty('reporterPortal');
    expect(update.defaultAssigneeUserId).toBe('user-2');
  });

  it('includes a changed portal and supports disabling new submissions or the portal', () => {
    const saved = { reporterPortal: { enabled: true, allowNewReports: true } };
    const form = projectSettingsToForm(saved, null);
    for (const reporterPortal of [
      { enabled: true, allowNewReports: false },
      { enabled: false, allowNewReports: false },
    ])
      expect(
        buildProjectSettingsUpdate(saved, { ...form, reporterPortal }, undefined).reporterPortal
      ).toEqual(reporterPortal);
    const inherited = projectSettingsToForm(undefined, null);
    expect(inherited.useCustomReporterPortal).toBe(false);
    expect(buildProjectSettingsUpdate(undefined, inherited, undefined)).not.toHaveProperty(
      'reporterPortal'
    );
    expect(
      buildProjectSettingsUpdate(
        undefined,
        {
          ...inherited,
          useCustomReporterPortal: true,
          reporterPortal: { enabled: true, allowNewReports: false },
        },
        undefined
      ).reporterPortal
    ).toEqual({ enabled: true, allowNewReports: false });
  });

  it('clears a portal override so the project inherits the defaults again', () => {
    const saved = { reporterPortal: { enabled: true, allowNewReports: false } };
    const form = projectSettingsToForm(saved, null);
    expect(form.useCustomReporterPortal).toBe(true);
    expect(
      buildProjectSettingsUpdate(saved, { ...form, useCustomReporterPortal: false }, undefined)
        .reporterPortal
    ).toBeNull();
  });
});

describe('project Live annotation overrides', () => {
  it('round-trips the switch and an empty, inherited selector list', () => {
    const saved: ProjectSettings = {
      screenshot: {
        maxScreenshotSize: 5,
        enableLiveAnnotation: false,
        liveAnnotationSelectorAttributes: [],
      },
    };
    const form = projectSettingsToForm(saved, null);
    expect(form.useCustomLiveAnnotation).toBe(true);
    expect(form.liveAnnotationSettings).toEqual({
      enableLiveAnnotation: false,
      liveAnnotationSelectorAttributes: [],
    });
    expect(buildProjectSettingsUpdate(saved, form, undefined).screenshot).toEqual({
      maxScreenshotSize: 5,
      enableLiveAnnotation: false,
      liveAnnotationSelectorAttributes: [],
    });

    const changed = {
      ...form,
      liveAnnotationSettings: {
        enableLiveAnnotation: true,
        liveAnnotationSelectorAttributes: ['data-cy'],
      },
    };
    expect(buildProjectSettingsUpdate(saved, changed, undefined).screenshot).toEqual({
      maxScreenshotSize: 5,
      enableLiveAnnotation: true,
      liveAnnotationSelectorAttributes: ['data-cy'],
    });
  });

  it('drops the Live annotation fields when the project inherits them', () => {
    const saved: ProjectSettings = { screenshot: { enableLiveAnnotation: false } };
    const form = projectSettingsToForm(saved, null);
    const inherited = { ...form, useCustomLiveAnnotation: false, liveAnnotationSettings: {} };
    expect(buildProjectSettingsUpdate(saved, inherited, undefined).screenshot).toBeNull();
    expect(projectSettingsToForm(undefined, null).useCustomLiveAnnotation).toBe(false);
  });
});
