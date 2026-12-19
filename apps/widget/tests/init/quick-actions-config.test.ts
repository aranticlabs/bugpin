import { describe, expect, it } from 'bun:test';
import { options, render } from 'preact';
import type { WidgetConfig } from '../../src/config';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

describe('Quick Actions configuration', () => {
  for (const integration of ['hosted', 'npm']) {
    for (const value of [undefined, true, false]) {
      it(`maps the top-level ${integration} setting when it is ${value}`, async () => {
        const restore = installDom();
        installFakeIndexedDB();
        const originalFetch = globalThis.fetch;
        const originalVNode = options.vnode;
        try {
          const { defaultConfig } = await import('../../src/config');
          const { App } = await import('../../src/components/App');
          expect(defaultConfig.enableQuickActions).toBe(false);
          const config = {
            ...defaultConfig,
            enableQuickActions: value,
            features: {
              enableQuickActions: !value,
              consoleCapture: false,
              networkCapture: false,
              userActivityCapture: 'disabled',
            },
          };
          globalThis.fetch = (async () =>
            Response.json({ success: true, config })) as unknown as typeof fetch;
          // Observe the actual config at the App boundary without requiring capture wiring.
          let enabled: boolean | undefined;
          options.vnode = (vnode) => {
            originalVNode?.(vnode);
            if (vnode.type === App && 'config' in vnode.props)
              enabled = (vnode.props.config as WidgetConfig).enableQuickActions;
          };
          if (integration === 'hosted') {
            const script = document.createElement('script');
            script.src = 'https://bugpin.example.com/widget.js';
            script.dataset.apiKey = 'proj_hosted';
            Object.defineProperty(document, 'currentScript', { value: script });
          }

          const entry = `../../src/index.ts?quick-actions-${integration}-${value}`;
          const { default: BugPin } = await import(entry);
          if (integration === 'npm') {
            await BugPin.init({ apiKey: 'proj_npm', enableQuickActions: !value });
          } else {
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          expect(enabled).toBe(value ?? false);
        } finally {
          options.vnode = originalVNode;
          const root = document
            .getElementById('bugpin-widget')
            ?.shadowRoot?.getElementById('bugpin-root');
          if (root) render(null, root);
          globalThis.fetch = originalFetch;
          restore();
        }
      });
    }
  }
});
