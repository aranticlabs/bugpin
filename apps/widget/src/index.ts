import { promptApi } from './lib/prompt-api.js';
import { h, render } from 'preact';
import { DEFAULT_RECORDING_QUALITY } from '@shared/recording-quality.js';
import type { LocaleCode } from '@shared/types';
import { publicForms, type Entry } from './lib/category-form.js';
import { App } from './components/App.js';
import { WidgetConfig, defaultConfig, liveAnnotationConfigFrom } from './config.js';
import {
  configureManualLock,
  getLocale,
  installLanguageObservers,
  publicSetLanguage,
  setLocale,
} from './i18n/index.js';
import { detectLocale } from './i18n/detect.js';
import {
  clearUserActivity,
  startErrorCapture,
  startUserActivityCapture,
  stopUserActivityCapture,
} from './capture/context.js';
import { buildWidgetConfigUrl } from './api/config-url.js';
import { adoptStylesheet } from './lib/adopt-stylesheet.js';

// Widget styles (will be injected into Shadow DOM)
import styles from './styles/main.css?inline';

// Track if widget is already initialized (prevent duplicates)
let isInitialized = false;

/**
 * Fetch widget configuration from server
 */
async function fetchConfig(
  apiKey: string,
  serverUrl: string,
  integration?: 'npm'
): Promise<Partial<WidgetConfig> | null> {
  try {
    const response = await fetch(buildWidgetConfigUrl(apiKey, serverUrl, integration));
    if (response.ok) {
      const data = await response.json();
      if (data.success && data.config) {
        const cfg = data.config;
        return {
          categories: cfg.categories,
          hidePoweredBy: cfg.hidePoweredBy === true,
          portalUrl: typeof cfg.portalUrl === 'string' ? cfg.portalUrl : null,
          buttonText: cfg.buttonText,
          prompts: cfg.prompts,
          projectId: cfg.projectId,
          buttonShape: cfg.buttonShape,
          buttonIcon: cfg.buttonIcon,
          buttonIconSize: cfg.buttonIconSize,
          buttonIconStroke: cfg.buttonIconStroke,
          buttonOffsetX: cfg.buttonOffsetX,
          buttonOffsetY: cfg.buttonOffsetY,
          buttonSizeUnit: cfg.buttonSizeUnit,
          position: cfg.position,
          theme: cfg.theme,
          // Light mode colors
          lightButtonColor: cfg.lightButtonColor,
          lightTextColor: cfg.lightTextColor,
          lightButtonHoverColor: cfg.lightButtonHoverColor,
          lightTextHoverColor: cfg.lightTextHoverColor,
          // Dark mode colors (launcher button)
          darkButtonColor: cfg.darkButtonColor,
          darkTextColor: cfg.darkTextColor,
          darkButtonHoverColor: cfg.darkButtonHoverColor,
          darkTextHoverColor: cfg.darkTextHoverColor,
          // Dialog colors (light mode)
          dialogLightButtonColor: cfg.dialogLightButtonColor,
          dialogLightTextColor: cfg.dialogLightTextColor,
          dialogLightButtonHoverColor: cfg.dialogLightButtonHoverColor,
          dialogLightTextHoverColor: cfg.dialogLightTextHoverColor,
          dialogLightBackgroundColor: cfg.dialogLightBackgroundColor,
          dialogLightSecondaryColor: cfg.dialogLightSecondaryColor,
          dialogLightInputColor: cfg.dialogLightInputColor,
          dialogLightForegroundColor: cfg.dialogLightForegroundColor,
          dialogLightSecondaryButtonColor: cfg.dialogLightSecondaryButtonColor,
          dialogLightSecondaryButtonTextColor: cfg.dialogLightSecondaryButtonTextColor,
          dialogLightSecondaryButtonHoverColor: cfg.dialogLightSecondaryButtonHoverColor,
          dialogLightSecondaryButtonTextHoverColor: cfg.dialogLightSecondaryButtonTextHoverColor,
          dialogLightTabBarColor: cfg.dialogLightTabBarColor,
          dialogLightActiveTabColor: cfg.dialogLightActiveTabColor,
          dialogLightActiveTabTextColor: cfg.dialogLightActiveTabTextColor,
          dialogLightTabTextColor: cfg.dialogLightTabTextColor,
          dialogLightTabTextHoverColor: cfg.dialogLightTabTextHoverColor,
          // Dialog colors (dark mode)
          dialogDarkButtonColor: cfg.dialogDarkButtonColor,
          dialogDarkTextColor: cfg.dialogDarkTextColor,
          dialogDarkButtonHoverColor: cfg.dialogDarkButtonHoverColor,
          dialogDarkTextHoverColor: cfg.dialogDarkTextHoverColor,
          dialogDarkBackgroundColor: cfg.dialogDarkBackgroundColor,
          dialogDarkSecondaryColor: cfg.dialogDarkSecondaryColor,
          dialogDarkInputColor: cfg.dialogDarkInputColor,
          dialogDarkForegroundColor: cfg.dialogDarkForegroundColor,
          dialogDarkSecondaryButtonColor: cfg.dialogDarkSecondaryButtonColor,
          dialogDarkSecondaryButtonTextColor: cfg.dialogDarkSecondaryButtonTextColor,
          dialogDarkSecondaryButtonHoverColor: cfg.dialogDarkSecondaryButtonHoverColor,
          dialogDarkSecondaryButtonTextHoverColor: cfg.dialogDarkSecondaryButtonTextHoverColor,
          dialogDarkTabBarColor: cfg.dialogDarkTabBarColor,
          dialogDarkActiveTabColor: cfg.dialogDarkActiveTabColor,
          dialogDarkActiveTabTextColor: cfg.dialogDarkActiveTabTextColor,
          dialogDarkTabTextColor: cfg.dialogDarkTabTextColor,
          dialogDarkTabTextHoverColor: cfg.dialogDarkTabTextHoverColor,
          enableHoverScaleEffect: cfg.enableHoverScaleEffect,
          enableQuickActions: cfg.enableQuickActions === true,
          tooltipEnabled: cfg.tooltipEnabled,
          tooltipText: cfg.tooltipText,
          dialogTitle: cfg.dialogTitle ?? defaultConfig.dialogTitle,
          dialogTitlePlaceholder:
            cfg.dialogTitlePlaceholder ?? defaultConfig.dialogTitlePlaceholder,
          dialogDescriptionPlaceholder:
            cfg.dialogDescriptionPlaceholder ?? defaultConfig.dialogDescriptionPlaceholder,
          dialogSubmitButtonText:
            cfg.dialogSubmitButtonText ?? defaultConfig.dialogSubmitButtonText,
          dialogShowPriority: cfg.dialogShowPriority ?? true,
          dialogPriorities: cfg.dialogPriorities?.length
            ? cfg.dialogPriorities
            : defaultConfig.dialogPriorities,
          dialogDefaultPriority: cfg.dialogDefaultPriority ?? defaultConfig.dialogDefaultPriority,
          enableScreenshot: cfg.features?.screenshot ?? true,
          enableAnnotation: cfg.features?.annotation ?? true,
          enableConsoleCapture: cfg.features?.consoleCapture ?? true,
          enableNetworkCapture: cfg.features?.networkCapture ?? true,
          enableStorageKeysCapture: cfg.features?.storageKeysCapture ?? false,
          enableScreenRecording: cfg.features?.screenRecording ?? false,
          allowRecordingMicrophone: cfg.features?.recordingMicrophone ?? false,
          userActivityCapture: cfg.features?.userActivityCapture ?? 'automatic',
          captureMethod: cfg.captureMethod,
          useScreenCaptureAPI: cfg.useScreenCaptureAPI,
          maxScreenshotSize: cfg.maxScreenshotSizeMb
            ? cfg.maxScreenshotSizeMb * 1024 * 1024
            : undefined,
          maxImageUploadSize: cfg.maxImageUploadSizeMb
            ? cfg.maxImageUploadSizeMb * 1024 * 1024
            : undefined,
          maxVideoUploadSize: cfg.maxVideoUploadSizeMb
            ? cfg.maxVideoUploadSizeMb * 1024 * 1024
            : undefined,
          maxRecordingDurationSeconds: cfg.maxRecordingDurationSeconds ?? 180,
          recordingQuality: cfg.recordingQuality ?? DEFAULT_RECORDING_QUALITY,
          ...liveAnnotationConfigFrom(cfg),
          language: cfg.language,
        };
      }
    } else if (response.status === 403) {
      // Project is paused - don't initialize widget
      const data = await response.json();
      if (data.error === 'PROJECT_INACTIVE') {
        console.info('[BugPin] Widget disabled - project is paused');
        return null;
      }
    }
  } catch (error) {
    console.warn('[BugPin] Failed to fetch widget config, using defaults', error);
  }
  return {
    configUnavailable: true,
    enableConsoleCapture: false,
    enableNetworkCapture: false,
    enableStorageKeysCapture: false,
    userActivityCapture: 'disabled',
  };
}

interface InitLanguageInputs {
  initLanguage?: string;
  scriptLanguage?: string | null;
}

function applyLanguage(config: WidgetConfig, inputs: InitLanguageInputs): void {
  const language = config.language ?? { mode: 'auto', defaultLanguage: 'en' };
  configureManualLock({ mode: language.mode });
  const detected = detectLocale({
    initLanguage: inputs.initLanguage,
    scriptLanguage: inputs.scriptLanguage ?? null,
    projectDefault: language.defaultLanguage,
    mode: language.mode,
  });
  setLocale(detected);
  installLanguageObservers({
    mode: language.mode,
    scriptLanguage: inputs.scriptLanguage ?? null,
    projectDefault: language.defaultLanguage,
  });
}

/**
 * Create the widget container with Shadow DOM
 */
function createWidget(config: WidgetConfig, languageInputs: InitLanguageInputs = {}): void {
  // Prevent duplicate widgets
  if (isInitialized) {
    console.warn('[BugPin] Widget already initialized');
    return;
  }
  isInitialized = true;

  // Create container element
  const container = document.createElement('div');
  container.id = 'bugpin-widget';
  container.setAttribute('data-bugpin-exclude', 'true');

  // Attach Shadow DOM
  const shadow = container.attachShadow({ mode: 'open' });

  adoptStylesheet(shadow, styles);

  // Create render target
  const root = document.createElement('div');
  root.id = 'bugpin-root';
  shadow.appendChild(root);

  // Add container to document
  document.body.appendChild(container);

  applyLanguage(config, languageInputs);

  const diagnostics = publicForms(config)?.some((c) => c.diagnostics) ?? true;
  if (diagnostics)
    startErrorCapture({
      consoleCapture: config.enableConsoleCapture,
      networkCapture: config.enableNetworkCapture,
    });
  if (diagnostics && config.userActivityCapture === 'automatic') {
    startUserActivityCapture();
  } else {
    stopUserActivityCapture();
    clearUserActivity();
  }

  // Render Preact app
  render(h(App, { config }), root);
}

/**
 * Auto-initialize from script tag attributes
 */
async function initFromScriptTag(scriptElement: HTMLScriptElement): Promise<void> {
  const apiKey = scriptElement.getAttribute('data-api-key');

  if (!apiKey) {
    console.error('[BugPin] Missing data-api-key attribute');
    return;
  }

  // Extract server URL from script src (https://your-bugpin-server.com/widget.js or http://localhost:7300/widget.js)
  // This ensures the widget connects to the correct server even when testing on localhost
  const serverUrl =
    scriptElement.getAttribute('data-server-url') || new URL(scriptElement.src).origin;

  // Fetch configuration from API
  const fetchedConfig = await fetchConfig(apiKey, serverUrl);

  // If null, project is paused - skip widget initialization
  if (fetchedConfig === null) {
    return;
  }

  const dataButtonText = scriptElement.getAttribute('data-button-text');

  // Merge configurations: defaults < API < data attributes
  const config: WidgetConfig = {
    ...defaultConfig,
    ...fetchedConfig,
    apiKey,
    serverUrl,
    userId: scriptElement.getAttribute('data-user-id') || undefined,
    reporterName: scriptElement.getAttribute('data-reporter-name') ?? undefined,
    reporterEmail: scriptElement.getAttribute('data-reporter-email') ?? undefined,
    // Data attributes override API config
    ...(scriptElement.getAttribute('data-position') && {
      position: scriptElement.getAttribute('data-position') as WidgetConfig['position'],
    }),
    ...(dataButtonText && {
      buttonText: { project: { en: dataButtonText }, global: null, builtin: null },
    }),
    ...(scriptElement.getAttribute('data-capture-shortcut') && {
      captureShortcut: scriptElement.getAttribute('data-capture-shortcut') as string,
    }),
    ...(scriptElement.getAttribute('data-theme') && {
      theme: scriptElement.getAttribute('data-theme') as 'light' | 'dark',
    }),
  };

  const scriptLanguage = scriptElement.getAttribute('data-language');

  createWidget(config, { scriptLanguage });
}

// Public API

declare global {
  interface Window {
    BugPin?: typeof promptApi & {
      init: (
        config: Partial<WidgetConfig> & {
          apiKey: string;
          serverUrl?: string;
          language?: string;
        }
      ) => Promise<void>;
      open: (options?: { category?: string }) => void;
      close: () => void;
      capture: () => void;
      setLanguage: (code: string) => LocaleCode | null;
      getLanguage: () => LocaleCode;
    };
  }
}

// Public API object
const BugPin = {
  ...promptApi,
  /**
   * Initialize the widget programmatically (for npm/module usage)
   */
  init: async (
    config: Partial<WidgetConfig> & {
      apiKey: string;
      serverUrl?: string;
      language?: string;
    }
  ): Promise<void> => {
    const serverUrl = config.serverUrl || defaultConfig.serverUrl;
    const fetchedConfig = await fetchConfig(config.apiKey, serverUrl, 'npm');

    // If null, project is paused - skip widget initialization
    if (fetchedConfig === null) {
      return;
    }

    const { language: initLanguage, ...rest } = config;

    // Merge: defaults < server config < user-provided config
    const fullConfig: WidgetConfig = {
      ...defaultConfig,
      ...fetchedConfig,
      ...rest,
      prompts: fetchedConfig.prompts,
      projectId: fetchedConfig.projectId,
      serverUrl,
      categories: fetchedConfig.categories,
      configUnavailable: fetchedConfig.configUnavailable,
      enableConsoleCapture: fetchedConfig.enableConsoleCapture ?? false,
      enableNetworkCapture: fetchedConfig.enableNetworkCapture ?? false,
      enableStorageKeysCapture: fetchedConfig.enableStorageKeysCapture ?? false,
      enableQuickActions: fetchedConfig.enableQuickActions ?? false,
      enableScreenRecording: fetchedConfig.enableScreenRecording ?? false,
      allowRecordingMicrophone: fetchedConfig.allowRecordingMicrophone ?? false,
      maxRecordingDurationSeconds: fetchedConfig.maxRecordingDurationSeconds ?? 180,
      recordingQuality: fetchedConfig.recordingQuality ?? DEFAULT_RECORDING_QUALITY,
      userActivityCapture: fetchedConfig.userActivityCapture ?? 'disabled',
      enableLiveAnnotation: fetchedConfig.enableLiveAnnotation ?? true,
      liveAnnotationSelectorAttributes:
        fetchedConfig.liveAnnotationSelectorAttributes ??
        defaultConfig.liveAnnotationSelectorAttributes,
    };
    createWidget(fullConfig, { initLanguage });
  },

  /**
   * Open the bug report dialog
   */
  open: (options?: { category?: string }) => {
    const detail: Entry = { category: options?.category };
    document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
    if (detail.invalid || (detail.category !== undefined && !detail.accepted)) {
      throw new Error(detail.invalid ? 'Category is unavailable' : 'Widget is busy or not ready');
    }
  },

  /**
   * Close the bug report dialog
   */
  close: () => {
    document.dispatchEvent(new CustomEvent('bugpin:close'));
  },

  /**
   * Screenshot the page as it is right now (open menus, hover states) and open
   * the bug report dialog with the screenshot attached
   */
  capture: () => {
    document.dispatchEvent(new CustomEvent('bugpin:capture'));
  },

  /**
   * Set the active widget language. Returns the resolved code, or null if
   * the input is not a supported locale.
   */
  setLanguage: (code: string): LocaleCode | null => {
    return publicSetLanguage(code);
  },

  /**
   * Return the currently active widget language.
   */
  getLanguage: (): LocaleCode => {
    return getLocale();
  },
};

// Expose on window for script tag usage
if (typeof window !== 'undefined') {
  window.BugPin = BugPin;
}

// Auto-initialize when loaded as script tag
// Capture currentScript immediately at load time (before any async operations)
const loadingScript = document.currentScript as HTMLScriptElement | null;

if (loadingScript?.hasAttribute('data-api-key')) {
  // Script tag with data-api-key - auto-initialize
  const initWidget = () => initFromScriptTag(loadingScript);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWidget);
  } else {
    initWidget();
  }
}

// Export for npm/module usage (default-only at runtime avoids Rollup mixed export warning)
export default BugPin;
export type { WidgetConfig } from './config.js';
