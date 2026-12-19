import { describe, expect, it } from 'bun:test';
import { DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES } from '@shared/page-marks';
import { installDom } from '../helpers/dom';

const restoreDom = installDom();
const { defaultConfig, liveAnnotationConfigFrom } = await import('../../src/config');
restoreDom();

describe('Live annotation widget config', () => {
  it('is on by default with the default selector attributes', () => {
    expect(defaultConfig.enableLiveAnnotation).toBe(true);
    expect(defaultConfig.liveAnnotationSelectorAttributes).toEqual(
      DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES
    );
    expect(liveAnnotationConfigFrom({})).toEqual({
      enableLiveAnnotation: true,
      liveAnnotationSelectorAttributes: DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES,
    });
  });

  it('maps features.liveAnnotation and liveAnnotationSelectorAttributes from GET /config', () => {
    expect(
      liveAnnotationConfigFrom({
        features: { liveAnnotation: false },
        liveAnnotationSelectorAttributes: ['data-qa', 'data-test-id'],
      })
    ).toEqual({
      enableLiveAnnotation: false,
      liveAnnotationSelectorAttributes: ['data-qa', 'data-test-id'],
    });
  });

  it('falls back to the default attributes for an unexpected value', () => {
    expect(
      liveAnnotationConfigFrom({ liveAnnotationSelectorAttributes: [1, 'data-qa'] })
        .liveAnnotationSelectorAttributes
    ).toEqual(DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES);
  });
});

describe('BugPin.init', () => {
  it('hides the Live annotation tab when the project turned the feature off', async () => {
    const restore = installDom('https://app.example.com');
    const { installFakeIndexedDB } = await import('../helpers/fake-indexeddb');
    installFakeIndexedDB();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          config: {
            // The response uses the widget's own names for appearance settings.
            ...defaultConfig,
            features: {
              screenshot: true,
              consoleCapture: false,
              networkCapture: false,
              userActivityCapture: 'disabled',
              liveAnnotation: false,
            },
            liveAnnotationSelectorAttributes: ['data-qa'],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;
    try {
      // @ts-expect-error - Query params in import for test isolation
      const { default: BugPin } = await import('../../src/index?live-annotation-config');
      await BugPin.init({ apiKey: 'proj_off', serverUrl: 'https://bugpin.example.com' });
      const settle = async () => {
        for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await settle();
      BugPin.open();
      await settle();

      const shadow = document.getElementById('bugpin-widget')?.shadowRoot;
      const tabs = Array.from(shadow?.querySelectorAll('[role="tab"]') ?? []).map((tab) =>
        tab.textContent?.trim()
      );
      expect(tabs.length).toBeGreaterThan(0);
      expect(tabs).not.toContain('Live annotation');
    } finally {
      globalThis.fetch = originalFetch;
      restore();
    }
  });
});
