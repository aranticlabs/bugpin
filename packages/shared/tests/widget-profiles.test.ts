import { describe, expect, it } from 'bun:test';
import {
  defaultCategorySettings,
  portalCategories,
  selectPortalCategory,
  toCategoryCatalog,
} from '../src/categories';
import { DEFAULT_INVITATION_TIMING, type Invitation } from '../src/widget-invitations';
import {
  DEFAULT_UPLOAD_LIMITS,
  WIDGET_PURPOSES,
  defaultWidgetProfileConfig,
  effectiveForms,
  effectiveInvitations,
  enabledPurposes,
  materializeProfileTexts,
  mobileLauncher,
  normalizeWidgetProfileConfig,
  resolveCorrespondenceLanguage,
  resolveUploadLimits,
  selectWidgetCategory,
  widgetProfileIssues,
  widgetProfileUsage,
  type WidgetProfileIssue,
} from '../src/widget-profiles';

const invitation: Invitation = {
  id: 'rate',
  name: 'Checkout',
  categoryId: 'rating',
  question: { en: 'Rate us', de: 'Bewerten' },
  enabled: true,
  mode: 'automatic',
  maybeLater: true,
  neverAsk: false,
  timing: { initialDays: 0 },
};

describe('profile defaults and stored controls', () => {
  it('preserves legacy separate launchers and never combines a hidden purpose', () => {
    const legacy = normalizeWidgetProfileConfig({
      launcherMode: 'separate',
      feedback: { enabled: true, launcher: { position: 'top-left' } },
    });
    expect(legacy.feedback.launcher).toMatchObject({
      launcherStyle: 'floating',
      position: 'top-left',
    });
    expect(mobileLauncher(legacy)).toBeUndefined();
    const profile = defaultWidgetProfileConfig(['reports', 'feedback']);
    profile.launcherMode = 'separate';
    expect(mobileLauncher(profile)).toEqual(profile.combinedLauncher);
    for (const purpose of ['reports', 'feedback'] as const) {
      profile[purpose].launcher.visible = false;
      expect(mobileLauncher(profile)).toBeUndefined();
      profile[purpose].launcher.visible = true;
    }
  });

  it('offers only Bug Report on a fresh install and supports either purpose or both', () => {
    const catalog = toCategoryCatalog();
    const fresh = defaultWidgetProfileConfig();
    expect(enabledPurposes(fresh)).toEqual(['reports']);
    expect(fresh.reports.forms).toEqual({
      categoryIds: ['bug-report'],
      defaultCategoryId: 'bug-report',
    });
    expect(fresh.language).toEqual({ mode: 'auto', defaultLanguage: 'en' });
    expect(fresh.launcherMode).toBe('combined');
    expect(fresh.reports.launcher).toMatchObject({
      buttonIcon: 'bug',
      buttonIconSize: 24,
      buttonShape: 'round',
      visible: true,
      tooltipEnabled: true,
      showCaptureItems: false,
    });
    expect(fresh.reports.capture.maxScreenshotSize).toBe(10);
    expect(fresh.reports).not.toHaveProperty('invitations');
    expect(fresh.feedback).not.toHaveProperty('diagnostics');
    for (const purposes of [['reports'], ['feedback'], WIDGET_PURPOSES] as const) {
      const config = defaultWidgetProfileConfig(purposes);
      expect(enabledPurposes(config)).toEqual([...purposes]);
      expect(widgetProfileIssues(config, { projects: [], defaultCatalog: catalog })).toEqual([]);
      expect(effectiveForms(config, catalog, 'feedback').categories.map(({ id }) => id)).toEqual(
        config.feedback.enabled ? ['feedback', 'rating'] : []
      );
    }
  });

  it('uses a message launcher for feedback unless an icon was explicitly selected', () => {
    const config = defaultWidgetProfileConfig(['feedback']);
    expect(config.feedback.launcher.buttonIcon).toBe('message-square');
    expect(config.combinedLauncher.buttonIcon).toBe('bug');
    for (const buttonIcon of ['bug', 'alert-circle', null] as const) {
      const saved = normalizeWidgetProfileConfig({ feedback: { launcher: { buttonIcon } } });
      expect(saved.feedback.launcher.buttonIcon).toBe(buttonIcon);
    }
  });

  it('recommends available forms from the target catalog without exposing extra forms', () => {
    const catalog = toCategoryCatalog();
    const [bug, feature, feedback, rating] = catalog.categories;
    const custom = { ...feedback, id: 'opinion', preset: 'custom' as const };
    catalog.categories = [custom, feature, rating, bug];
    const mixed = defaultWidgetProfileConfig(WIDGET_PURPOSES, catalog);
    expect(mixed.reports.forms.categoryIds).toEqual(['bug-report']);
    expect(mixed.feedback.forms).toEqual({ categoryIds: ['rating'], defaultCategoryId: 'rating' });

    rating.archived = true;
    const onlyCustom = defaultWidgetProfileConfig(['feedback'], catalog);
    expect(onlyCustom.feedback.forms).toEqual({
      categoryIds: ['opinion'],
      defaultCategoryId: 'opinion',
    });
    custom.archived = true;
    const empty = defaultWidgetProfileConfig(['feedback'], catalog);
    expect(empty.feedback.enabled).toBe(true);
    expect(widgetProfileIssues(empty, { projects: [], availableCatalogs: [catalog] })).toEqual([
      { kind: 'invalid-selection', purpose: 'feedback' },
    ]);
  });

  it('rejects zero purposes without restoring a disabled purpose on read', () => {
    expect(() => defaultWidgetProfileConfig([])).toThrow();
    const config = normalizeWidgetProfileConfig({
      reports: { enabled: false },
      feedback: { enabled: false },
    });
    expect(enabledPurposes(config)).toEqual([]);
    expect(widgetProfileIssues(config, { projects: [] })).toEqual([{ kind: 'no-purpose' }]);
  });

  it('fills nested defaults and preserves localized content, order, nulls, false and empty lists', () => {
    const capture = {
      liveAnnotationSelectorAttributes: [],
      maxImageUploadSizeMb: 3,
      maxScreenshotSize: 4,
    };
    const stored = normalizeWidgetProfileConfig({
      language: { defaultLanguage: 'nl' },
      launcherMode: 'separate',
      combinedLauncher: {
        buttonIcon: null,
        buttonOffsetX: 0,
        tooltipText: { en: 'Open', fr: 'Ouvrir' },
      },
      reports: {
        diagnostics: { activityCapture: false },
        dialogColors: { darkTabBarColor: '#112233' },
        dialogContent: { title: { en: 'Title', de: 'Titel' }, showPriority: false },
      },
      feedback: {
        enabled: false,
        forms: { categoryIds: ['rating', 'project-only'], defaultCategoryId: null },
        launcher: { visible: false, tooltipEnabled: false },
        capture,
        invitations: {
          timing: { initialDays: 0 },
          invitations: [invitation, { ...invitation, id: 'other' }],
        },
      },
    });
    expect(stored.language).toEqual({ mode: 'auto', defaultLanguage: 'nl' });
    expect(stored.combinedLauncher).toMatchObject({
      buttonIcon: null,
      buttonOffsetX: 0,
      tooltipText: { en: 'Open', fr: 'Ouvrir' },
    });
    expect(stored.reports.dialogContent).toMatchObject({
      showPriority: false,
      title: { en: 'Title', de: 'Titel' },
      titlePlaceholder: null,
    });
    expect(stored.reports.dialogColors).toMatchObject({
      darkTabBarColor: '#112233',
      lightInputColor: '#ffffff',
    });
    expect(stored.reports.diagnostics).toMatchObject({
      activityCapture: false,
      consoleCapture: true,
    });
    expect(stored.feedback.launcher).toMatchObject({ visible: false, tooltipEnabled: false });
    expect(stored.feedback.capture).toMatchObject({
      maxScreenshotSize: 4,
      liveAnnotationSelectorAttributes: [],
      recordingQuality: 'standard',
    });
    for (const key of Object.keys(DEFAULT_UPLOAD_LIMITS))
      expect(stored.feedback.capture).not.toHaveProperty(key);
    expect(stored.feedback.forms).toEqual({
      categoryIds: ['rating', 'project-only'],
      defaultCategoryId: null,
    });
    expect(stored.feedback.invitations.timing).toEqual({
      ...DEFAULT_INVITATION_TIMING,
      initialDays: 0,
    });
    expect(stored.feedback.invitations.invitations.map(({ id }) => id)).toEqual(['rate', 'other']);
    expect(normalizeWidgetProfileConfig(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(effectiveInvitations(stored, toCategoryCatalog())).toBeUndefined();
    stored.feedback.enabled = true;
    expect(effectiveInvitations(stored, toCategoryCatalog())?.invitations[0].question.de).toBe(
      'Bewerten'
    );
  });

  it('preserves explicit absence separately from fallback and resolves project English before global translations', () => {
    const global = { buttonText: { en: 'Open', de: 'Öffnen' }, tooltipText: null };
    const texts = materializeProfileTexts(global, {
      buttonText: { en: 'Start', fr: 'Commencer' },
      tooltipText: null,
    });
    expect(texts.buttonText).toMatchObject({ de: 'Start', fr: 'Commencer', en: 'Start' });
    expect(texts.absentTexts).toEqual(['tooltipText']);
    const fallback = materializeProfileTexts(global);
    expect(fallback.tooltipText).toBeNull();
    expect(fallback.absentTexts).toEqual([]);
    expect(fallback.buttonText?.de).toBe('Öffnen');
    const config = normalizeWidgetProfileConfig({
      combinedLauncher: texts,
      reports: {
        dialogContent: materializeProfileTexts({ title: { en: 'Bug' } }, { title: null }),
      },
    });
    expect(config.combinedLauncher).toMatchObject(texts);
    expect(config.reports.dialogContent).toMatchObject({ title: null, absentTexts: ['title'] });
    config.reports.dialogContent.title = { en: 'Report' };
    config.combinedLauncher.tooltipText = { en: 'Open' };
    const edited = normalizeWidgetProfileConfig(config);
    expect(edited.reports.dialogContent.absentTexts).toEqual([]);
    expect(edited.combinedLauncher.absentTexts).toEqual([]);
  });

  it('keeps purposes, defaults, and copied drafts independently editable', () => {
    const config = defaultWidgetProfileConfig();
    const original = defaultWidgetProfileConfig();
    config.reports.capture.liveAnnotationSelectorAttributes.push('data-qa-id');
    config.combinedLauncher.visible = false;
    config.feedback.forms.categoryIds.reverse();
    expect(config.feedback.capture).toEqual(original.feedback.capture);
    expect(config.reports.launcher.visible).toBe(true);
    expect(defaultWidgetProfileConfig()).toEqual(original);
    const copy = normalizeWidgetProfileConfig({
      feedback: { invitations: { invitations: [invitation] } },
    });
    copy.feedback.invitations.invitations[0].question.en = 'Edited';
    expect(invitation.question.en).toBe('Rate us');
  });
});

describe('channel selection', () => {
  it('separates portal defaults and visibility from ordered widget membership and launcher visibility', () => {
    const catalog = toCategoryCatalog();
    catalog.categories[1].portalVisible = true;
    catalog.defaultCategoryId = 'feature-request';
    const config = defaultWidgetProfileConfig(WIDGET_PURPOSES);
    config.combinedLauncher.visible = false;
    config.feedback.launcher.visible = false;
    expect(portalCategories(catalog).map(({ id }) => id)).toEqual([
      'feature-request',
      'bug-report',
    ]);
    expect(selectPortalCategory(catalog)?.id).toBe('feature-request');
    expect(selectPortalCategory(catalog, 'rating')).toBeUndefined();
    expect(selectWidgetCategory(config, catalog, 'feature-request')).toBeUndefined();
    const rating = selectWidgetCategory(config, catalog, 'rating');
    expect(rating).toMatchObject({ public: true, fields: { media: 'hidden' } });
    expect(rating).not.toHaveProperty('portalVisible');
    expect(catalog.categories[3].portalVisible).toBe(false);
    catalog.categories[1].archived = true;
    expect(selectPortalCategory(catalog)).toBeUndefined();
    expect(portalCategories(catalog).map(({ id }) => id)).toEqual(['bug-report']);
  });

  it('preserves selected order and project edits, falls back locally and reports unavailable IDs', () => {
    const catalog = toCategoryCatalog();
    const config = defaultWidgetProfileConfig();
    catalog.categories.push({
      ...catalog.categories[0],
      preset: 'custom',
      id: 'support',
      translations: { de: { label: 'Hilfe' } },
    });
    config.reports.forms = {
      categoryIds: ['support', 'rating', 'missing', 'feature-request', 'bug-report'],
      defaultCategoryId: 'feature-request',
    };
    const first = effectiveForms(config, catalog, 'reports');
    expect(first.categories.map(({ id }) => id)).toEqual([
      'support',
      'feature-request',
      'bug-report',
    ]);
    expect(first.categories[0].translations?.de?.label).toBe('Hilfe');
    expect(first.defaultCategoryId).toBe('feature-request');
    catalog.categories[1].archived = true;
    const second = effectiveForms(config, catalog, 'reports');
    expect(second.defaultCategoryId).toBe('support');
    expect(second.unavailableCategoryIds).toEqual(['rating', 'missing', 'feature-request']);
    expect(config.reports.forms.defaultCategoryId).toBe('feature-request');
    expect(effectiveForms(config, defaultCategorySettings(), 'reports').defaultCategoryId).toBe(
      'feature-request'
    );
  });

  it('allows category-less legacy opens only for a selected, active Bug Report', () => {
    const catalog = toCategoryCatalog();
    const config = defaultWidgetProfileConfig();
    expect(selectWidgetCategory(config, catalog)?.id).toBe('bug-report');
    config.reports.forms.categoryIds = ['feature-request'];
    expect(selectWidgetCategory(config, catalog)).toBeUndefined();
    config.reports.forms.categoryIds.push('bug-report');
    catalog.categories[0].preset = 'custom';
    expect(selectWidgetCategory(config, catalog)).toBeUndefined();
    catalog.categories[0].preset = 'bug-report';
    catalog.categories[0].archived = true;
    expect(selectWidgetCategory(config, catalog)).toBeUndefined();
    expect(selectWidgetCategory(config, toCategoryCatalog(), 'rating')).toBeUndefined();
    expect(
      selectWidgetCategory(defaultWidgetProfileConfig(['feedback']), toCategoryCatalog())
    ).toBeUndefined();
  });

  it('keeps Feedback diagnostics off and preserves invitation mode and preset eligibility', () => {
    const config = defaultWidgetProfileConfig(['feedback']);
    const catalog = toCategoryCatalog();
    catalog.categories.push({
      ...catalog.categories[0],
      id: 'opinion',
      preset: 'custom',
      destination: 'feedback',
      diagnostics: true,
    });
    config.feedback.forms.categoryIds.push('opinion');
    config.feedback.invitations.invitations = [
      { ...invitation, id: 'custom', categoryId: 'opinion' },
      { ...invitation, id: 'auto', categoryId: 'feedback' },
      { ...invitation, id: 'write', categoryId: 'feedback', mode: 'developer' },
      invitation,
    ];
    expect(selectWidgetCategory(config, catalog, 'opinion')?.diagnostics).toBe(false);
    expect(effectiveInvitations(config, catalog)?.invitations.map(({ id }) => id)).toEqual([
      'write',
      'rate',
    ]);
    expect(effectiveInvitations(config, catalog)?.invitations[0]).not.toHaveProperty('name');
    config.feedback.forms.categoryIds = ['rating'];
    catalog.categories[3].archived = true;
    expect(effectiveInvitations(config, catalog)).toBeUndefined();
  });
});

describe('assignment compatibility', () => {
  it('distinguishes explicit pins to the default from inheritance when switching defaults', () => {
    const projects = [
      { id: '1', name: 'Shop', widgetProfileId: null },
      { id: '2', name: 'Help', widgetProfileId: 'old' },
      { id: '3', name: 'Blog', widgetProfileId: 'new' },
    ];
    const inherited = { projectId: '1', projectName: 'Shop', assignment: 'inherited' } as const;
    const pinned = { projectId: '2', projectName: 'Help', assignment: 'pinned' } as const;
    expect(widgetProfileUsage({ id: 'old', isDefault: true }, projects)).toEqual([
      inherited,
      pinned,
    ]);
    expect(widgetProfileUsage({ id: 'old', isDefault: false }, projects)).toEqual([pinned]);
    expect(widgetProfileUsage({ id: 'new', isDefault: true }, projects)).toEqual([
      inherited,
      { projectId: '3', projectName: 'Blog', assignment: 'pinned' },
    ]);
  });

  it('checks the default against the global catalog even without inheritors', () => {
    const config = defaultWidgetProfileConfig();
    config.reports.forms = { categoryIds: ['shop-only'], defaultCategoryId: null };
    expect(
      widgetProfileIssues(config, { projects: [], defaultCatalog: toCategoryCatalog() })
    ).toEqual([
      {
        kind: 'unavailable',
        projectId: null,
        projectName: null,
        purpose: 'reports',
        unavailableCategoryIds: ['shop-only'],
      },
    ]);
    const shop = toCategoryCatalog();
    shop.categories[0].id = 'shop-only';
    expect(
      widgetProfileIssues(config, {
        projects: [{ projectId: '1', projectName: 'Shop', catalog: shop }],
      })
    ).toEqual([]);
  });

  it('reports all incompatible projects and empty purposes without dropping saved IDs', () => {
    const config = defaultWidgetProfileConfig(WIDGET_PURPOSES);
    const shop = toCategoryCatalog();
    shop.categories[2].archived = true;
    shop.categories[3].archived = true;
    const targets = [
      { projectId: '1', projectName: 'Shop', catalog: shop },
      { projectId: '2', projectName: 'Help', catalog: toCategoryCatalog() },
      {
        projectId: '3',
        projectName: 'Blog',
        catalog: { categories: [], defaultCategoryId: 'missing' },
      },
    ];
    expect(widgetProfileIssues(config, { projects: targets })).toEqual([
      {
        kind: 'unavailable',
        projectId: '3',
        projectName: 'Blog',
        purpose: 'reports',
        unavailableCategoryIds: ['bug-report'],
      },
      {
        kind: 'unavailable',
        projectId: '1',
        projectName: 'Shop',
        purpose: 'feedback',
        unavailableCategoryIds: ['feedback', 'rating'],
      },
      {
        kind: 'unavailable',
        projectId: '3',
        projectName: 'Blog',
        purpose: 'feedback',
        unavailableCategoryIds: ['feedback', 'rating'],
      },
    ]);
    expect(config).toEqual(defaultWidgetProfileConfig(WIDGET_PURPOSES));
    config.feedback.enabled = false;
    expect(widgetProfileIssues(config, { projects: targets.slice(0, 2) })).toEqual([]);
  });

  it('checks a shared catalog once per purpose regardless of the number of inheritors', () => {
    const config = defaultWidgetProfileConfig(WIDGET_PURPOSES);
    const { categories, defaultCategoryId } = toCategoryCatalog();
    let reads = 0;
    const catalog = {
      defaultCategoryId,
      get categories() {
        reads++;
        return categories;
      },
    };
    expect(widgetProfileIssues(config, { defaultCatalog: catalog, projects: [] })).toEqual([]);
    const singleTargetReads = reads;
    reads = 0;
    const projects = Array.from({ length: 100 }, (_, i) => ({
      projectId: String(i),
      projectName: `Project ${i}`,
      catalog,
    }));
    expect(widgetProfileIssues(config, { defaultCatalog: catalog, projects })).toEqual([]);
    expect(reads).toBe(singleTargetReads);
  });

  it('keeps independent issues in target order and rechecks edits to shared catalogs and forms', () => {
    const config = defaultWidgetProfileConfig(WIDGET_PURPOSES);
    const catalog = toCategoryCatalog();
    catalog.categories[0].archived = true;
    const scope = {
      defaultCatalog: catalog,
      projects: [
        { projectId: '1', projectName: 'Shop', catalog },
        { projectId: '2', projectName: 'Help', catalog: toCategoryCatalog() },
        { projectId: '3', projectName: 'Blog', catalog },
      ],
    };
    const issues = widgetProfileIssues(config, scope);
    const missing = {
      kind: 'unavailable' as const,
      purpose: 'reports' as const,
      unavailableCategoryIds: ['bug-report'],
    };
    expect(issues).toEqual([
      { ...missing, projectId: null, projectName: null },
      { ...missing, projectId: '1', projectName: 'Shop' },
      { ...missing, projectId: '3', projectName: 'Blog' },
    ]);
    const arrays = issues
      .filter((issue) => issue.kind === 'unavailable')
      .map((issue) => issue.unavailableCategoryIds);
    expect(new Set([...arrays, config.reports.forms.categoryIds]).size).toBe(4);

    config.reports.forms.categoryIds.push('feature-request');
    expect(widgetProfileIssues(config, scope)).toEqual([]);
    catalog.categories[1].archived = true;
    expect(widgetProfileIssues(config, scope)).toHaveLength(3);
  });

  it('uses the last destination even when a catalog repeats after an override', () => {
    const config = defaultWidgetProfileConfig();
    const catalog = toCategoryCatalog();
    const override = toCategoryCatalog();
    override.categories[0].destination = 'feedback';
    const projects = [
      { projectId: '1', projectName: 'Shop', catalog: override },
      { projectId: '2', projectName: 'Help', catalog },
    ];
    const scope = { defaultCatalog: catalog, projects };
    expect(widgetProfileIssues(config, scope)).toEqual([
      {
        kind: 'unavailable',
        purpose: 'reports',
        projectId: '1',
        projectName: 'Shop',
        unavailableCategoryIds: ['bug-report'],
      },
    ]);
    expect(widgetProfileIssues(config, { ...scope, availableCatalogs: [override] })).toEqual([
      { kind: 'invalid-selection', purpose: 'reports', unavailableCategoryIds: ['bug-report'] },
    ]);
  });

  it('matches effective forms for legacy settings with duplicate IDs and a misplaced preset', () => {
    const config = defaultWidgetProfileConfig();
    const catalog = defaultCategorySettings();
    catalog.categories.push({ ...catalog.categories[0], preset: 'rating' });
    const forms = effectiveForms(config, catalog, 'reports');
    expect(forms.categories).toEqual([]);
    expect(widgetProfileIssues(config, { projects: [], defaultCatalog: catalog })).toEqual([
      {
        kind: 'unavailable',
        purpose: 'reports',
        projectId: null,
        projectName: null,
        unavailableCategoryIds: forms.unavailableCategoryIds,
      },
    ]);
  });

  it('distinguishes draft validation from a library with no eligible catalogs', () => {
    const config = defaultWidgetProfileConfig();
    expect(widgetProfileIssues(config, { projects: [] })).toEqual([]);
    expect(widgetProfileIssues(config, { projects: [], availableCatalogs: [] })).toEqual([
      { kind: 'invalid-selection', purpose: 'reports', unavailableCategoryIds: ['bug-report'] },
    ]);
  });

  it('rejects known wrong destinations but retains missing project-specific IDs', () => {
    const config = defaultWidgetProfileConfig(WIDGET_PURPOSES);
    config.reports.forms.categoryIds.push('rating', 'shop-only');
    config.feedback.forms.categoryIds.push('bug-report');
    const catalog = toCategoryCatalog();
    const issues: WidgetProfileIssue[] = [
      { kind: 'invalid-selection', purpose: 'reports', unavailableCategoryIds: ['rating'] },
      { kind: 'invalid-selection', purpose: 'feedback', unavailableCategoryIds: ['bug-report'] },
    ];
    expect(widgetProfileIssues(config, { projects: [], defaultCatalog: catalog })).toEqual(issues);
    expect(widgetProfileIssues(config, { projects: [], availableCatalogs: [catalog] })).toEqual(
      issues
    );
    expect(config.reports.forms.categoryIds).toContain('shop-only');
  });

  it('validates unassigned selections across all available catalogs', () => {
    const config = defaultWidgetProfileConfig();
    config.reports.forms = { categoryIds: ['shop-only'], defaultCategoryId: null };
    const catalog = toCategoryCatalog();
    const shop = toCategoryCatalog();
    shop.categories[0].id = 'shop-only';
    const scope = { projects: [], availableCatalogs: [catalog, shop] };
    expect(widgetProfileIssues(config, scope)).toEqual([]);
    shop.categories[0].archived = true;
    expect(widgetProfileIssues(config, scope)).toEqual([
      { kind: 'invalid-selection', purpose: 'reports', unavailableCategoryIds: ['shop-only'] },
    ]);
  });

  it('validates inactive selections without requiring active forms or discarding unavailable IDs', () => {
    const config = defaultWidgetProfileConfig();
    const scope = { projects: [], defaultCatalog: toCategoryCatalog() };
    for (const forms of [
      { categoryIds: [], defaultCategoryId: null },
      { categoryIds: ['missing'], defaultCategoryId: 'missing' },
    ]) {
      config.feedback.forms = forms;
      expect(widgetProfileIssues(config, scope)).toEqual([]);
    }
    for (const forms of [
      { categoryIds: ['rating', 'rating'], defaultCategoryId: 'rating' },
      { categoryIds: ['feedback'], defaultCategoryId: 'other' },
      { categoryIds: ['bug-report'], defaultCategoryId: 'bug-report' },
    ]) {
      config.feedback.forms = forms;
      expect(widgetProfileIssues(config, scope)).toMatchObject([
        { kind: 'invalid-selection', purpose: 'feedback' },
      ]);
    }
  });

  it('requires valid ordered selections even for an unassigned profile', () => {
    for (const categoryIds of [[], [''], ['bug-report', 'bug-report']]) {
      const config = normalizeWidgetProfileConfig({ reports: { forms: { categoryIds } } });
      expect(config.reports.forms.categoryIds).toEqual(categoryIds);
      expect(widgetProfileIssues(config, { projects: [] })).toEqual([
        { kind: 'invalid-selection', purpose: 'reports' },
      ]);
    }
    const config = defaultWidgetProfileConfig();
    config.reports.forms.defaultCategoryId = 'other';
    expect(widgetProfileIssues(config, { projects: [] })).toEqual([
      { kind: 'invalid-selection', purpose: 'reports' },
    ]);
  });
});

it('resolves upload limits per field and correspondence independently of the widget language', () => {
  const limits = { ...DEFAULT_UPLOAD_LIMITS, maxVideoUploadMbPerDay: 500 };
  expect(resolveUploadLimits(limits, { maxImageUploadSizeMb: 3 })).toEqual({
    ...limits,
    maxImageUploadSizeMb: 3,
  });
  expect(resolveUploadLimits(undefined, null)).toEqual(DEFAULT_UPLOAD_LIMITS);
  const defaults = { project: 'de', global: 'es' };
  expect(resolveCorrespondenceLanguage({ ...defaults, reporter: 'pt-BR', submission: 'nl' })).toBe(
    'pt-BR'
  );
  expect(
    resolveCorrespondenceLanguage({ ...defaults, reporter: 'invalid', submission: 'nl' })
  ).toBe('nl');
  expect(resolveCorrespondenceLanguage(defaults)).toBe('de');
  expect(resolveCorrespondenceLanguage({ ...defaults, project: null })).toBe('es');
  expect(resolveCorrespondenceLanguage({ global: 'unsupported' })).toBe('en');
});
