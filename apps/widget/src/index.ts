import { invitationApi } from './lib/invitation-api.js';
import { h, render } from 'preact';
import type { LocaleCode } from '@shared/types';
import { configureDiagnostics, type Entry } from './lib/category-form.js';
import { App } from './components/App.js';
import { WidgetConfig, defaultConfig, normalizeConfig, appearance } from './config.js';
import {
  configureManualLock,
  getLocale,
  installLanguageObservers,
  publicSetLanguage,
  setLocale,
} from './i18n/index.js';
import { detectLocale } from './i18n/detect.js';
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
        return normalizeConfig(data.config);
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

  configureDiagnostics(config);

  // Render Preact app
  render(h(App, { config }), root);
}

/**
 * Auto-initialize from script tag attributes
 */
async function initFromScriptTag(scriptElement: HTMLScriptElement): Promise<void> {
  const data = scriptElement.dataset;
  const apiKey = data.apiKey;

  if (!apiKey) {
    console.error('[BugPin] Missing data-api-key attribute');
    return;
  }

  // Extract server URL from script src (https://your-bugpin-server.com/widget.js or http://localhost:7300/widget.js)
  // This ensures the widget connects to the correct server even when testing on localhost
  const serverUrl = data.serverUrl || new URL(scriptElement.src).origin;
  const fetched = await fetchConfig(apiKey, serverUrl);
  if (!fetched) return;
  const overrides = {
    ...(data.position && { position: data.position as WidgetConfig['position'] }),
    ...(data.theme && { theme: data.theme as WidgetConfig['theme'] }),
    ...(data.buttonText && {
      buttonText: { project: { en: data.buttonText }, global: null, builtin: null },
    }),
  };
  createWidget(
    {
      ...defaultConfig,
      ...fetched,
      ...overrides,
      appearance: overrides,
      apiKey,
      serverUrl,
      userId: data.userId || undefined,
      reporterName: data.reporterName,
      reporterEmail: data.reporterEmail,
      captureShortcut: data.captureShortcut,
    },
    { scriptLanguage: data.language }
  );
}

type InitOptions = Omit<
  Partial<WidgetConfig>,
  'language' | 'purpose' | 'profile' | 'appearance'
> & {
  apiKey: string;
  language?: string;
};

// Public API

declare global {
  interface Window {
    BugPin?: typeof invitationApi & {
      init: (config: InitOptions) => Promise<void>;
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
  ...invitationApi,
  /**
   * Initialize the widget programmatically (for npm/module usage)
   */
  init: async ({ language: initLanguage, ...options }: InitOptions): Promise<void> => {
    const serverUrl = options.serverUrl || defaultConfig.serverUrl;
    const fetched = await fetchConfig(options.apiKey, serverUrl, 'npm');
    if (!fetched) return;
    const overrides: WidgetConfig['appearance'] = {
      ...appearance(options),
      ...(options.portalUrl !== undefined && { portalUrl: options.portalUrl }),
      ...(options.hidePoweredBy === false && { hidePoweredBy: false }),
    };
    const fullConfig: WidgetConfig = {
      ...defaultConfig,
      ...fetched,
      ...overrides,
      appearance: overrides,
      serverUrl,
      apiKey: options.apiKey,
      userId: options.userId,
      reporterName: options.reporterName,
      reporterEmail: options.reporterEmail,
      captureShortcut: options.captureShortcut,
    };
    for (const key of [
      'enableScreenshot',
      'enableAnnotation',
      'captureMethod',
      'useScreenCaptureAPI',
      'maxScreenshotSize',
      'maxImageUploadSize',
      'maxVideoUploadSize',
    ] as const) {
      if (!fetched.profile && key in options) Object.assign(fullConfig, { [key]: options[key] });
    }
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
