import { matchesPresetDestination, toCategoryCatalog } from './categories';
import { DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES } from './page-marks';
import { DEFAULT_RECORDING_QUALITY } from './recording-quality';
import { DEFAULT_DIAGNOSTIC_SETTINGS, SUPPORTED_LOCALES } from './types';
import { DEFAULT_INVITATION_TIMING, publicInvitations } from './widget-invitations';
import type { CategoryCatalog, CategoryItem, CategorySettings } from './categories';
import type {
  DiagnosticSettings,
  GlobalScreenshotSettings,
  GlobalWidgetDialogContentSettings,
  GlobalWidgetLauncherButtonSettings,
  LocaleCode,
  LocalizedString,
  ProjectLanguageSettings,
  ThemeColors,
} from './types';
import type { LauncherCaptureItem } from './launcher-forms';
import type { InvitationSettings } from './widget-invitations';

export const WIDGET_PURPOSES = ['reports', 'feedback'] as const;
export type WidgetPurpose = (typeof WIDGET_PURPOSES)[number];

export type UploadLimits = Pick<
  GlobalScreenshotSettings,
  'maxImageUploadSizeMb' | 'maxVideoUploadSizeMb' | 'maxVideoUploadMbPerDay'
>;

export type ProfileCapture = Omit<GlobalScreenshotSettings, keyof UploadLimits>;

export interface ProfileLauncher extends GlobalWidgetLauncherButtonSettings {
  launcherStyle?: 'floating' | 'edge';
  edgeSide?: 'left' | 'right';
  edgePosition?: 'upper' | 'center' | 'lower';
  formDisplay?: 'dialog' | 'drawer';
  quickRate?: boolean;
  visible: boolean;
  menuColors?: Pick<
    GlobalWidgetLauncherButtonSettings,
    `${'light' | 'dark'}${'ButtonColor' | 'TextColor' | 'ButtonHoverColor' | 'TextHoverColor'}`
  >;
  menuIcons?: Record<string, CategoryItem['icon']>;
  hiddenCaptureItems?: LauncherCaptureItem[];
  absentTexts?: ('buttonText' | 'tooltipText')[];
}

export interface ProfileDialogContent extends GlobalWidgetDialogContentSettings {
  absentTexts?: Exclude<keyof GlobalWidgetDialogContentSettings, 'showPriority'>[];
}

// A null project text suppresses the built-in copy. A null global text falls back to it.
export function materializeProfileTexts<K extends string>(
  global: Record<K, LocalizedString | null>,
  project?: Partial<Record<K, LocalizedString | null>>
) {
  const values = { ...global };
  const absentTexts: K[] = [];
  for (const key of Object.keys(global) as K[]) {
    const local = project?.[key];
    const fallback = global[key];
    if (local === null) {
      absentTexts.push(key);
      values[key] = null;
    } else if (local || fallback) {
      const text: LocalizedString = { en: local?.en || fallback?.en || '' };
      for (const locale of SUPPORTED_LOCALES) {
        const value = local?.[locale] || local?.en || fallback?.[locale] || fallback?.en;
        if (value) text[locale] = value;
      }
      values[key] = text;
    }
  }
  return { ...values, absentTexts };
}

export interface ProfileForms {
  categoryIds: string[];
  defaultCategoryId: string | null;
}

export interface PurposeSettings {
  enabled: boolean;
  forms: ProfileForms;
  launcher: ProfileLauncher;
  dialogContent: ProfileDialogContent;
  dialogColors: ThemeColors;
  capture: ProfileCapture;
}

export interface WidgetProfileConfig {
  language: ProjectLanguageSettings;
  launcherMode: 'combined' | 'separate';
  combineOnMobile?: boolean;
  combinedLauncher: ProfileLauncher;
  reports: PurposeSettings & { diagnostics: DiagnosticSettings };
  feedback: PurposeSettings & { invitations: InvitationSettings };
}

export interface WidgetProfile {
  id: string;
  name: string;
  config: WidgetProfileConfig;
  isDefault: boolean;
  createdFromProjectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WidgetProfileUsage {
  projectId: string;
  projectName: string;
  assignment: 'pinned' | 'inherited';
}

export interface WidgetProfileSummary extends Omit<WidgetProfile, 'config'> {
  enabledPurposes: WidgetPurpose[];
  launcherMode: WidgetProfileConfig['launcherMode'];
  combinedLauncher: ProfileLauncher;
  reports: Pick<PurposeSettings, 'forms' | 'launcher'>;
  feedback: Pick<PurposeSettings, 'forms' | 'launcher'>;
  invitationsEnabled: boolean;
  usage: WidgetProfileUsage[];
  deletedPinNames?: string[];
}

export interface CreateWidgetProfile {
  name: string;
  enabledPurposes: WidgetPurpose[];
  sourceProfileId?: string;
  assignToProjectId?: string;
}

export interface UpdateWidgetProfile {
  name: string;
  config: WidgetProfileConfig;
  expectedUpdatedAt: string;
}

export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxImageUploadSizeMb: 10,
  maxVideoUploadSizeMb: 50,
  maxVideoUploadMbPerDay: 2048,
};

export function resolveUploadLimits(
  global: UploadLimits = DEFAULT_UPLOAD_LIMITS,
  project?: Partial<UploadLimits> | null
): UploadLimits {
  return {
    maxImageUploadSizeMb: project?.maxImageUploadSizeMb ?? global.maxImageUploadSizeMb,
    maxVideoUploadSizeMb: project?.maxVideoUploadSizeMb ?? global.maxVideoUploadSizeMb,
    maxVideoUploadMbPerDay: project?.maxVideoUploadMbPerDay ?? global.maxVideoUploadMbPerDay,
  };
}

export function resolveCorrespondenceLanguage(preferences: {
  reporter?: string | null;
  submission?: string | null;
  project?: string | null;
  global?: string | null;
}): LocaleCode {
  const { reporter, submission, project, global } = preferences;
  return (
    [reporter, submission, project, global].find((locale): locale is LocaleCode =>
      SUPPORTED_LOCALES.some((code) => code === locale)
    ) ?? 'en'
  );
}

const DEFAULT_LAUNCHER: ProfileLauncher = {
  absentTexts: [],
  visible: true,
  position: 'bottom-right',
  edgeSide: 'right',
  edgePosition: 'center',
  buttonText: null,
  buttonShape: 'round',
  buttonIcon: 'bug',
  buttonIconSize: 24,
  buttonIconStroke: 2,
  buttonOffsetX: 20,
  buttonOffsetY: 20,
  buttonSizeUnit: 'px',
  theme: 'auto',
  enableHoverScaleEffect: true,
  showCaptureItems: false,
  tooltipEnabled: true,
  tooltipText: null,
  lightButtonColor: '#02658D',
  lightTextColor: '#ffffff',
  lightButtonHoverColor: '#024F6F',
  lightTextHoverColor: '#ffffff',
  darkButtonColor: '#02658D',
  darkTextColor: '#ffffff',
  darkButtonHoverColor: '#036F9B',
  darkTextHoverColor: '#ffffff',
};

const DEFAULT_FEEDBACK_LAUNCHER: ProfileLauncher = {
  ...DEFAULT_LAUNCHER,
  buttonIcon: 'message-square',
};

const DEFAULT_WIDGET_DIALOG_CONTENT: ProfileDialogContent = {
  absentTexts: [],
  title: null,
  titlePlaceholder: null,
  descriptionPlaceholder: null,
  submitButtonText: null,
  showPriority: true,
};

const DEFAULT_WIDGET_DIALOG: ThemeColors = {
  lightButtonColor: '#02658D',
  lightTextColor: '#ffffff',
  lightButtonHoverColor: '#024F6F',
  lightTextHoverColor: '#ffffff',
  lightBackgroundColor: '#ffffff',
  lightSecondaryColor: '#f5f5f5',
  lightInputColor: '#ffffff',
  lightForegroundColor: '#0a0a0a',
  lightSecondaryButtonColor: '#ffffff',
  lightSecondaryButtonTextColor: '#0a0a0a',
  lightSecondaryButtonHoverColor: '#e5e5e5',
  lightSecondaryButtonTextHoverColor: '#0a0a0a',
  lightTabBarColor: '#f5f5f5',
  lightActiveTabColor: '#ffffff',
  lightActiveTabTextColor: '#0a0a0a',
  lightTabTextColor: '#737373',
  lightTabTextHoverColor: '#0a0a0a',
  darkButtonColor: '#02658D',
  darkTextColor: '#ffffff',
  darkButtonHoverColor: '#036F9B',
  darkTextHoverColor: '#ffffff',
  darkBackgroundColor: '#0a0a0a',
  darkSecondaryColor: '#262626',
  darkInputColor: '#1a1a1a',
  darkForegroundColor: '#fafafa',
  darkSecondaryButtonColor: '#0a0a0a',
  darkSecondaryButtonTextColor: '#fafafa',
  darkSecondaryButtonHoverColor: '#404040',
  darkSecondaryButtonTextHoverColor: '#fafafa',
  darkTabBarColor: '#262626',
  darkActiveTabColor: '#0a0a0a',
  darkActiveTabTextColor: '#fafafa',
  darkTabTextColor: '#a3a3a3',
  darkTabTextHoverColor: '#fafafa',
};

const DEFAULT_CAPTURE: ProfileCapture = {
  useScreenCaptureAPI: false,
  maxScreenshotSize: 10,
  enableScreenRecording: false,
  enableLiveAnnotation: true,
  liveAnnotationSelectorAttributes: [...DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES],
  allowRecordingMicrophone: false,
  maxRecordingDurationSeconds: 180,
  recordingQuality: DEFAULT_RECORDING_QUALITY,
};

type StoredFields<T> = T extends ProfileLauncher
  ? Partial<T>
  : T extends readonly unknown[] | LocalizedString
    ? T
    : T extends object
      ? { [K in keyof T]?: StoredFields<T[K]> }
      : T;

// Only persisted controls belong in the profile. A legacy capture object can also contain quotas.
function controls<T extends object>(defaults: T, stored?: Partial<T>): T {
  const result = { ...defaults };
  if (stored) {
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      const value = stored[key];
      if (value !== undefined) result[key] = value;
    }
  }
  return structuredClone(result);
}

function textControls<K extends string, T extends Record<K, LocalizedString | null>>(
  value: T & { absentTexts?: K[] }
) {
  return { ...value, absentTexts: value.absentTexts?.filter((key) => value[key] === null) ?? [] };
}

function launcherSettings(
  stored?: Partial<ProfileLauncher>,
  defaults = DEFAULT_LAUNCHER
): ProfileLauncher {
  const launcher = controls(defaults, stored);
  if (stored?.launcherStyle) launcher.launcherStyle = stored.launcherStyle;
  if (stored?.formDisplay) launcher.formDisplay = stored.formDisplay;
  if (stored?.quickRate) launcher.quickRate = true;
  if (stored?.menuColors) launcher.menuColors = { ...stored.menuColors };
  if (stored?.menuIcons) launcher.menuIcons = { ...stored.menuIcons };
  if (stored?.hiddenCaptureItems) launcher.hiddenCaptureItems = [...stored.hiddenCaptureItems];
  return textControls(launcher);
}

function purposeSettings(
  purpose: WidgetPurpose,
  stored?: StoredFields<PurposeSettings>
): PurposeSettings {
  const reports = purpose === 'reports';
  const categoryIds =
    stored?.forms?.categoryIds ?? (reports ? ['bug-report'] : ['feedback', 'rating']);
  const defaultCategoryId = stored?.forms?.defaultCategoryId;
  return {
    enabled: stored?.enabled ?? reports,
    forms: {
      categoryIds: [...categoryIds],
      defaultCategoryId:
        defaultCategoryId === undefined ? (categoryIds[0] ?? null) : defaultCategoryId,
    },
    launcher: launcherSettings(
      stored?.launcher,
      reports ? DEFAULT_LAUNCHER : DEFAULT_FEEDBACK_LAUNCHER
    ),
    dialogContent: textControls(controls(DEFAULT_WIDGET_DIALOG_CONTENT, stored?.dialogContent)),
    dialogColors: controls(DEFAULT_WIDGET_DIALOG, stored?.dialogColors),
    capture: controls(DEFAULT_CAPTURE, stored?.capture),
  };
}

export function normalizeWidgetProfileConfig(
  stored?: StoredFields<WidgetProfileConfig> | null
): WidgetProfileConfig {
  const invitations = stored?.feedback?.invitations;
  const feedback = purposeSettings('feedback', stored?.feedback);
  // Preserve the placement of separate launchers saved before edge tabs were available.
  if (stored?.launcherMode === 'separate') feedback.launcher.launcherStyle ??= 'floating';
  return {
    language: {
      mode: stored?.language?.mode ?? 'auto',
      defaultLanguage: stored?.language?.defaultLanguage ?? 'en',
    },
    launcherMode: stored?.launcherMode ?? 'combined',
    combineOnMobile: stored?.combineOnMobile ?? stored?.launcherMode !== 'separate',
    combinedLauncher: launcherSettings(stored?.combinedLauncher),
    reports: {
      ...purposeSettings('reports', stored?.reports),
      diagnostics: controls(DEFAULT_DIAGNOSTIC_SETTINGS, stored?.reports?.diagnostics),
    },
    feedback: {
      ...feedback,
      invitations: {
        invitations: structuredClone(invitations?.invitations ?? []),
        timing: controls(DEFAULT_INVITATION_TIMING, invitations?.timing),
      },
    },
  };
}

export function defaultWidgetProfileConfig(
  purposes: readonly WidgetPurpose[] = ['reports'],
  catalog?: FormCatalog
): WidgetProfileConfig {
  if (!purposes.length) throw new RangeError('Enable at least one widget purpose.');
  const config = normalizeWidgetProfileConfig({
    reports: { enabled: purposes.includes('reports') },
    feedback: { enabled: purposes.includes('feedback') },
  });
  if (catalog) {
    for (const purpose of purposes) {
      const ids = effectiveForms(config, catalog, purpose).categories.map(({ id }) => id);
      if (!ids.length) {
        const first = catalog.categories.find((item) => formMatchesPurpose(item, purpose));
        if (first) ids.push(first.id);
      }
      config[purpose].forms = { categoryIds: ids, defaultCategoryId: ids[0] ?? null };
    }
  }
  return config;
}

export function mobileLauncher(config: WidgetProfileConfig): ProfileLauncher | undefined {
  const { reports, feedback } = config;
  if (
    config.launcherMode === 'separate' &&
    config.combineOnMobile &&
    reports.enabled &&
    feedback.enabled &&
    reports.launcher.visible &&
    feedback.launcher.visible
  ) {
    return { ...config.combinedLauncher, visible: true };
  }
  return undefined;
}

export function enabledPurposes(config: WidgetProfileConfig): WidgetPurpose[] {
  return WIDGET_PURPOSES.filter((purpose) => config[purpose].enabled);
}

type FormCatalog = CategoryCatalog | CategorySettings;
type FormCategory = FormCatalog['categories'][number];

function formMatchesPurpose(item: FormCategory, purpose: WidgetPurpose) {
  return !item.archived && item.destination === purpose && matchesPresetDestination(item);
}

export interface EffectiveForms {
  categories: CategoryItem[];
  defaultCategoryId: string | null;
  unavailableCategoryIds: string[];
}

export function effectiveForms(
  config: WidgetProfileConfig,
  catalog: FormCatalog,
  purpose: WidgetPurpose
): EffectiveForms {
  const { enabled, forms } = config[purpose];
  const categories: CategoryItem[] = [];
  const unavailableCategoryIds: string[] = [];
  if (enabled) {
    const byId = new Map(toCategoryCatalog(catalog).categories.map((item) => [item.id, item]));
    for (const id of new Set(forms.categoryIds)) {
      const item = byId.get(id);
      if (!item || !formMatchesPurpose(item, purpose)) {
        unavailableCategoryIds.push(id);
        continue;
      }
      const { portalVisible: _visibility, ...form } = item;
      categories.push({
        ...form,
        public: true,
        diagnostics: purpose === 'reports' && item.diagnostics,
      });
    }
  }
  return {
    categories,
    defaultCategoryId: categories.some(({ id }) => id === forms.defaultCategoryId)
      ? forms.defaultCategoryId
      : (categories[0]?.id ?? null),
    unavailableCategoryIds,
  };
}

export function selectWidgetCategory(
  config: WidgetProfileConfig,
  catalog: FormCatalog,
  categoryId?: string
): CategoryItem | undefined {
  const id = categoryId ?? 'bug-report';
  const category = catalog.categories.find((item) => item.id === id);
  if (!category || (categoryId === undefined && category.preset !== 'bug-report')) return;
  return effectiveForms(config, catalog, category.destination).categories.find(
    (item) => item.id === id
  );
}

export function effectiveInvitations(config: WidgetProfileConfig, catalog: FormCatalog) {
  return publicInvitations(
    config.feedback.invitations,
    effectiveForms(config, catalog, 'feedback').categories
  );
}

export function widgetProfileUsage(
  profile: Pick<WidgetProfile, 'id' | 'isDefault'>,
  projects: readonly { id: string; name: string; widgetProfileId: string | null }[]
): WidgetProfileUsage[] {
  return projects
    .filter(({ widgetProfileId }) =>
      widgetProfileId === null ? profile.isDefault : widgetProfileId === profile.id
    )
    .map(({ id, name, widgetProfileId }) => ({
      projectId: id,
      projectName: name,
      assignment: widgetProfileId === null ? 'inherited' : 'pinned',
    }));
}

export interface WidgetProfileTarget {
  projectId: string;
  projectName: string;
  catalog: FormCatalog;
}

export type WidgetProfileIssue =
  | { kind: 'no-purpose' }
  | { kind: 'invalid-selection'; purpose: WidgetPurpose; unavailableCategoryIds?: string[] }
  | {
      kind: 'unavailable';
      purpose: WidgetPurpose;
      projectId: string | null;
      projectName: string | null;
      unavailableCategoryIds: string[];
    };

export interface WidgetProfileScope {
  projects: readonly WidgetProfileTarget[];
  defaultCatalog?: FormCatalog;
  availableCatalogs?: readonly FormCatalog[];
}

// Include inheritors in projects and pass defaultCatalog for the global default.
// Pass the library catalogs when saving an unassigned profile. Omit them for draft validation.
export function widgetProfileIssues(
  config: WidgetProfileConfig,
  { projects, defaultCatalog, availableCatalogs }: WidgetProfileScope
): WidgetProfileIssue[] {
  const purposes = enabledPurposes(config);
  if (!purposes.length) return [{ kind: 'no-purpose' }];
  const issues: WidgetProfileIssue[] = [];
  const targets = defaultCatalog
    ? [{ projectId: null, projectName: null, catalog: defaultCatalog }, ...projects]
    : projects;
  const destinations = new Map<string, WidgetPurpose>();
  let previousCatalog: FormCatalog | undefined;
  function recordDestinations(catalog: FormCatalog) {
    // Only skip adjacent repeats. A later catalog can override an intervening destination.
    if (catalog === previousCatalog) return;
    previousCatalog = catalog;
    for (const category of catalog.categories) destinations.set(category.id, category.destination);
  }
  for (const target of targets) recordDestinations(target.catalog);
  for (const catalog of availableCatalogs ?? []) recordDestinations(catalog);

  for (const purpose of WIDGET_PURPOSES) {
    const { categoryIds, defaultCategoryId } = config[purpose].forms;
    if (
      (config[purpose].enabled && !categoryIds.length) ||
      categoryIds.some((id) => !id.trim()) ||
      new Set(categoryIds).size !== categoryIds.length ||
      (defaultCategoryId !== null && !categoryIds.includes(defaultCategoryId))
    ) {
      issues.push({ kind: 'invalid-selection', purpose });
      continue;
    }
    const misplaced = categoryIds.filter(
      (id) => destinations.has(id) && destinations.get(id) !== purpose
    );
    if (misplaced.length) {
      issues.push({ kind: 'invalid-selection', purpose, unavailableCategoryIds: misplaced });
      continue;
    }
    if (!config[purpose].enabled) continue;
    // Validation only needs to know whether any selection works. Inheritors share a catalog.
    const availability = new Map<FormCatalog, boolean>();
    function hasForms(catalog: FormCatalog) {
      const cached = availability.get(catalog);
      if (cached !== undefined) return cached;
      const byId = new Map<string, FormCategory>();
      for (const item of catalog.categories) byId.set(item.id, item);
      const available = categoryIds.some((id) => {
        const item = byId.get(id);
        return item && formMatchesPurpose(item, purpose);
      });
      availability.set(catalog, available);
      return available;
    }
    if (!targets.length && availableCatalogs && !availableCatalogs.some(hasForms)) {
      issues.push({ kind: 'invalid-selection', purpose, unavailableCategoryIds: [...categoryIds] });
    }
    for (const target of targets) {
      if (!hasForms(target.catalog)) {
        issues.push({
          kind: 'unavailable',
          purpose,
          projectId: target.projectId,
          projectName: target.projectName,
          unavailableCategoryIds: [...categoryIds],
        });
      }
    }
  }
  return issues;
}
