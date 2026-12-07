import { describe, expect, it } from 'vitest';
import type { ExportFormat, Report, ReportAnnotations } from '@shared/types';
import {
  defaultExportOptions,
  defaultSectionToggles,
  renderExport,
  sectionCount,
  toAIPrompt,
  toJson,
  type ExportOptions,
} from '../../src/lib/reportExport';

const annotations: ReportAnnotations = {
  version: 1,
  pageMarks: [
    {
      fileId: 'file-1',
      filename: 'checkout.png',
      page: {
        url: 'https://shop.example/checkout?token=secret#pay',
        scrollX: 0,
        scrollY: 120,
        viewportWidth: 1280,
        viewportHeight: 800,
        devicePixelRatio: 2,
      },
      marks: [
        {
          number: 2,
          note: 'Wrong spacing',
          rect: { x: 0.5, y: 0.5, width: 0.2, height: 0.1 },
        },
        {
          number: 1,
          note: 'Button overlaps price',
          rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
          element: {
            selector: 'button.buy-now',
            shadowHostSelectors: ['shop-app', 'checkout-panel'],
            tag: 'button',
            text: 'Buy now',
            testAttribute: { name: 'data-testid', value: 'buy-now' },
          },
        },
      ],
    },
    {
      fileId: 'file-2',
      filename: 'cart.png',
      page: {
        url: 'https://shop.example/cart?coupon=abc',
        scrollX: 0,
        scrollY: 0,
        viewportWidth: 1280,
        viewportHeight: 800,
        devicePixelRatio: 1,
      },
      marks: [
        {
          number: 1,
          rect: { x: 0, y: 0, width: 0.5, height: 0.5 },
          element: { selector: '#cart > li:nth-child(2)', tag: 'li' },
        },
      ],
    },
  ],
};

const report: Report = {
  id: 'rpt-1',
  projectId: 'p1',
  source: 'widget',
  title: 'Checkout overlaps',
  status: 'open',
  priority: 'high',
  reporterLocale: 'en',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  metadata: {
    url: 'https://shop.example/checkout',
    browser: { name: 'Chrome', version: '120', userAgent: 'UA' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 1280, height: 800, devicePixelRatio: 2 },
    timestamp: '2026-12-01T10:00:00.000Z',
  },
  annotations,
};

const FORMATS: ExportFormat[] = ['markdown', 'plain', 'aiPrompt', 'json'];

function options(overrides: Partial<ExportOptions> = {}): ExportOptions {
  return { ...defaultExportOptions('https://bugpin.example/console/reports/rpt-1'), ...overrides };
}

describe('Live annotation exports', () => {
  it('enables the section by default and counts the marks', () => {
    expect(defaultSectionToggles().liveAnnotation).toBe(true);
    expect(sectionCount(report, 'liveAnnotation')).toBe(3);
    expect(sectionCount({ ...report, annotations: undefined }, 'liveAnnotation')).toBe(0);
  });

  it.each(FORMATS)('includes notes, tags, test attributes, selectors and URLs in %s', (format) => {
    const output = renderExport(report, format, options());
    for (const value of [
      'Button overlaps price',
      'Wrong spacing',
      'button',
      'data-testid',
      'buy-now',
      'button.buy-now',
      'shop-app',
      'checkout-panel',
      '#cart > li:nth-child(2)',
      'https://shop.example/checkout?token=secret#pay',
      'https://shop.example/cart?coupon=abc',
    ]) {
      expect(output).toContain(value);
    }
  });

  it('renders numbered marks in order with shadow host paths and regions in Markdown', () => {
    const output = renderExport(report, 'markdown', options());
    expect(output).toContain('## Live annotation (3 marks)');
    expect(output).toContain('### Screenshot checkout.png');
    expect(output).toContain('- **Page:** `https://shop.example/checkout?token=secret#pay`');
    expect(output.indexOf('- **#1** Button overlaps price')).toBeLessThan(
      output.indexOf('- **#2** Wrong spacing')
    );
    expect(output).toContain('  - **Element:** `button` · `data-testid="buy-now"`');
    expect(output).toContain('  - **Shadow host path:** `shop-app` › `checkout-panel`');
    expect(output).toContain('  - **Selector:** `button.buy-now`');
    expect(output).toContain('  - **Element:** Region');
    expect(output).toContain('- **#1** _No note_');
  });

  it('renders numbered marks in plain text and the AI prompt', () => {
    for (const format of ['plain', 'aiPrompt'] as const) {
      const output = renderExport(report, format, options());
      expect(output).toContain('LIVE ANNOTATION (3 marks)');
      expect(output).toContain('Page: https://shop.example/checkout?token=secret#pay');
      expect(output).toContain('#1 Button overlaps price');
      expect(output).toContain('   Element: button [data-testid="buy-now"]');
      expect(output).toContain('   Shadow host path: shop-app > checkout-panel');
      expect(output).toContain('   Selector: button.buy-now');
      expect(output).toContain('#2 Wrong spacing\n   Element: Region');
      expect(output).toContain('#1 (no note)');
    }
  });

  it('carries the stored pageMarks structure in JSON', () => {
    const parsed = JSON.parse(toJson(report, options())) as {
      pageMarks: NonNullable<ReportAnnotations['pageMarks']>;
    };
    expect(parsed.pageMarks).toHaveLength(2);
    expect(parsed.pageMarks[0]).toMatchObject({
      fileId: 'file-1',
      filename: 'checkout.png',
      page: { url: 'https://shop.example/checkout?token=secret#pay', scrollY: 120 },
    });
    expect(parsed.pageMarks[0].marks.map((mark) => mark.number)).toEqual([1, 2]);
    expect(parsed.pageMarks[0].marks[0].element).toEqual(
      annotations.pageMarks![0].marks[1].element
    );
  });

  it.each(FORMATS)('removes the section from %s when it is turned off', (format) => {
    const output = renderExport(
      report,
      format,
      options({ sections: { ...defaultSectionToggles(), liveAnnotation: false } })
    );
    for (const value of ['button.buy-now', 'Button overlaps price', 'shop.example/cart']) {
      expect(output).not.toContain(value);
    }
    expect(output).not.toMatch(/Live annotation \(|LIVE ANNOTATION|"pageMarks"/);
  });

  it.each(FORMATS)('strips query strings from every pass URL in %s', (format) => {
    const output = renderExport(
      report,
      format,
      options({
        redactions: { stripQueryStrings: true, truncateConsole: false, stripInputValues: false },
      })
    );
    expect(output).toContain('https://shop.example/checkout');
    expect(output).toContain('https://shop.example/cart');
    expect(output).not.toContain('token=secret');
    expect(output).not.toContain('#pay');
    expect(output).not.toContain('coupon=abc');
  });

  it('omits the section when the report has no marks', () => {
    for (const format of FORMATS) {
      const output = renderExport({ ...report, annotations: { version: 1 } }, format, options());
      expect(output).not.toMatch(/Live annotation \(|LIVE ANNOTATION|"pageMarks"/);
    }
  });

  it('keeps Markdown code spans intact when a selector contains backticks', () => {
    const output = renderExport(
      {
        ...report,
        annotations: {
          version: 1,
          pageMarks: [
            {
              ...annotations.pageMarks![1],
              marks: [
                {
                  number: 1,
                  note: 'First line\nsecond line',
                  rect: { x: 0, y: 0, width: 1, height: 1 },
                  element: { selector: '[title="a`b"]', tag: 'span' },
                },
              ],
            },
          ],
        },
      },
      'markdown',
      options()
    );
    expect(output).toContain('  - **Selector:** `` [title="a`b"] ``');
    expect(output).toContain('- **#1** First line second line');
  });

  it('tells coding agents to treat annotated elements as primary evidence', () => {
    const prompt = toAIPrompt(report, options());
    const preamble = prompt.split('--- BUG REPORT ---')[0];
    expect(preamble).toContain('Live annotation');
    expect(preamble).toContain(
      'treat the annotated page elements (the notes, CSS selectors, test attributes, and page URLs of the numbered marks) as primary evidence alongside console and network errors'
    );
  });

  it('falls back to no note when a note is only whitespace', () => {
    const blank: Report = {
      ...report,
      annotations: {
        version: 1,
        pageMarks: [
          {
            ...annotations.pageMarks![1],
            marks: [{ number: 1, note: '  \n\t ', rect: { x: 0, y: 0, width: 1, height: 1 } }],
          },
        ],
      },
    };
    expect(renderExport(blank, 'markdown', options())).toContain('- **#1** _No note_\n');
    expect(renderExport(blank, 'plain', options())).toContain('#1 (no note)\n');
  });

  it('leaves out the text line when the element text is only whitespace', () => {
    const blank: Report = {
      ...report,
      annotations: {
        version: 1,
        pageMarks: [
          {
            ...annotations.pageMarks![1],
            marks: [
              {
                number: 1,
                rect: { x: 0, y: 0, width: 1, height: 1 },
                element: { selector: 'span.empty', tag: 'span', text: ' \n\t ' },
              },
            ],
          },
        ],
      },
    };
    const markdown = renderExport(blank, 'markdown', options());
    expect(markdown).toContain('  - **Element:** `span`\n  - **Selector:** `span.empty`');
    expect(markdown).not.toContain('**Text:**');
    for (const format of ['plain', 'aiPrompt'] as const) {
      const output = renderExport(blank, format, options());
      expect(output).toContain('   Element: span\n   Selector: span.empty');
      expect(output).not.toContain('Text:');
    }
  });

  it('skips stored annotations that are not version 1 or have no mark arrays', () => {
    for (const broken of [
      { pageMarks: annotations.pageMarks },
      { version: 1, pageMarks: 'broken' },
      { version: 1, pageMarks: [{ ...annotations.pageMarks![0], marks: null }] },
    ]) {
      const value = { ...report, annotations: broken as unknown as ReportAnnotations };
      expect(sectionCount(value, 'liveAnnotation')).toBe(0);
      for (const format of FORMATS) {
        expect(renderExport(value, format, options())).not.toMatch(
          /Live annotation \(|LIVE ANNOTATION|"pageMarks"/
        );
      }
    }
  });

  it('keeps stored mark numbers as literal labels when they have gaps', () => {
    const gapped: Report = {
      ...report,
      annotations: {
        version: 1,
        pageMarks: [
          {
            ...annotations.pageMarks![1],
            marks: [3, 1].map((number) => ({
              number,
              note: `Mark ${number}`,
              rect: { x: 0, y: 0, width: 1, height: 1 },
            })),
          },
        ],
      },
    };
    const output = renderExport(gapped, 'markdown', options());
    expect(output).toContain('- **#1** Mark 1\n  - **Element:** Region\n- **#3** Mark 3');
    expect(output).not.toMatch(/^\d+\. /m);
  });

  it('escapes Markdown and HTML in notes, text snippets and filenames', () => {
    const hostile: Report = {
      ...report,
      annotations: {
        version: 1,
        pageMarks: [
          {
            ...annotations.pageMarks![1],
            filename: '<b>shot</b>.png',
            marks: [
              {
                number: 1,
                note: 'Click <button> *now* [here](x)',
                rect: { x: 0, y: 0, width: 1, height: 1 },
                element: { selector: 'a > b', tag: 'span', text: 'Use `code` & <i>' },
              },
            ],
          },
        ],
      },
    };
    const output = renderExport(hostile, 'markdown', options());
    expect(output).toContain('### Screenshot \\<b\\>shot\\</b\\>.png');
    expect(output).toContain('- **#1** Click \\<button\\> \\*now\\* \\[here\\]\\(x\\)');
    expect(output).toContain('  - **Text:** "Use \\`code\\` \\& \\<i\\>"');
    // Selectors keep their exact code span.
    expect(output).toContain('  - **Selector:** `a > b`');
    // Plain text stays unescaped.
    expect(renderExport(hostile, 'plain', options())).toContain(
      '#1 Click <button> *now* [here](x)'
    );
  });
});
