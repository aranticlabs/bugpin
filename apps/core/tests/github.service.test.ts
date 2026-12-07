import { getEEHooks, registerEEHooks } from '../src/utils/ee-hooks';
import { Result } from '../src/utils/result';
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  createGitHubIssue,
  testGitHubConnection,
  fetchGitHubRepositories,
  fetchGitHubLabels,
  fetchGitHubAssignees,
  updateGitHubIssue,
  getGitHubIssue,
  createGitHubWebhook,
  deleteGitHubWebhook,
} from '../src/services/integrations/github.service';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { logger } from '../src/utils/logger';
import {
  buildLiveAnnotationSection,
  GITHUB_ISSUE_BODY_MAX_LENGTH,
  LIVE_ANNOTATION_SECTION_MAX_LENGTH,
} from '../src/services/integrations/github-live-annotation';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  PAGE_MARK_LIMITS,
  type FileRecord,
  type Report,
  type WorkflowSettings,
} from '../../../packages/shared/src/types';

const originalHooks = getEEHooks();
const originalFetch = globalThis.fetch;

type FetchStub = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
let fetchStub: FetchStub = originalFetch;
const originalSettingsRepo = { ...settingsRepo };
const originalLogger = { ...logger };

const baseReport: Report = {
  id: 'rpt_1',
  projectId: 'prj_1',
  source: 'widget',
  reporterLocale: 'en',
  title: 'Bug report',
  status: 'open',
  priority: 'medium',
  metadata: {
    url: 'https://example.com',
    browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 100, height: 100, devicePixelRatio: 1 },
    timestamp: new Date().toISOString(),
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

beforeEach(() => {
  fetchStub = originalFetch;
  globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => fetchStub(input, init),
    {
      preconnect: originalFetch.preconnect,
    }
  );
  registerEEHooks({
    ...originalHooks,
    getStorageProvider: () => ({
      acceptsUploads: () => true,
      read: async () => Result.ok(new Uint8Array([1, 2, 3])),
      upload: async () => Result.fail('unused'),
      delete: async () => Result.ok(undefined),
      exists: async () => Result.ok(true),
      testConnection: async () => Result.ok(undefined),
      getStatus: async () => Result.ok({ enabled: true, configured: true }),
    }),
  });
  settingsRepo.getAll = async () => ({ appUrl: 'https://app.example.com' }) as never;
  logger.info = () => undefined;
  logger.error = () => undefined;
  logger.warn = () => undefined;
  logger.debug = () => undefined;
});

afterEach(() => {
  registerEEHooks(originalHooks);
  globalThis.fetch = originalFetch;
  Object.assign(settingsRepo, originalSettingsRepo);
  Object.assign(logger, originalLogger);
});

describe('github service', () => {
  for (const operation of ['create', 'update'] as const) {
    for (const exists of [false, true]) {
      it(`${operation} uses durable links for ${exists ? 'existing' : 'new'} uploaded files`, async () => {
        const files: FileRecord[] = [
          { type: 'screenshot', filename: 'screenshot.png', mimeType: 'image/png' },
          { type: 'attachment', filename: 'image.png', mimeType: 'image/png' },
          { type: 'attachment', filename: 'log.txt', mimeType: 'text/plain' },
        ].map((file, index) => ({
          ...file,
          type: file.type as FileRecord['type'],
          id: `file_${index}`,
          reportId: baseReport.id,
          messageId: null,
          uploadedByReporterId: null,
          path: `https://storage.example.com/${file.filename}`,
          sizeBytes: 3,
          createdAt: baseReport.createdAt,
        }));
        let issueBody = '';
        let uploads = 0;
        fetchStub = async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://storage.example.com/')) return new Response('abc');
          if (url.includes('/contents/')) {
            const path = url.split('/contents/')[1];
            const content = {
              html_url: `https://github.com/org/repo/blob/develop/${path}`,
              download_url: `https://raw.githubusercontent.com/org/repo/develop/${path}?token=temporary`,
            };
            if (init?.method === 'PUT') {
              uploads++;
              return Response.json({ content }, { status: 201 });
            }
            return exists ? Response.json(content) : new Response('', { status: 404 });
          }
          if (url.includes('/issues')) {
            expect(init?.method).toBe(operation === 'create' ? 'POST' : 'PATCH');
            issueBody = (JSON.parse(init?.body as string) as { body: string }).body;
            return Response.json({
              number: 123,
              html_url: 'https://github.com/org/repo/issues/123',
            });
          }
          throw new Error(`Unexpected request: ${url}`);
        };
        const config = {
          owner: 'org',
          repo: 'repo',
          accessToken: 'token',
          fileTransferMode: 'upload' as const,
        };
        const report = { ...baseReport, files };
        const result =
          operation === 'create'
            ? await createGitHubIssue(report, config)
            : await updateGitHubIssue(123, report, config, DEFAULT_WORKFLOW_SETTINGS);

        expect(result.success).toBe(true);
        expect(uploads).toBe(exists ? 0 : files.length);
        for (const file of files) {
          expect(issueBody).toContain(
            `${file.mimeType.startsWith('image/') ? '!' : ''}[${file.filename}](https://github.com/org/repo/blob/develop/.bugpin/files/${baseReport.id}/${file.filename}${file.mimeType.startsWith('image/') ? '?raw=1' : ''})`
          );
        }
        expect(issueBody).not.toContain('![log.txt]');
        expect(issueBody).not.toContain('raw.githubusercontent.com');
        expect(issueBody).not.toContain('token=');
      });
    }
  }

  it('rejects create issue with missing config', async () => {
    const result = await createGitHubIssue(baseReport, {
      owner: '',
      repo: 'repo',
      accessToken: '',
    });
    expect(result.success).toBe(false);
  });

  it('creates GitHub issue with merged labels', async () => {
    let requestBody: Record<string, unknown> | null = null;
    fetchStub = async (_url, init) => {
      requestBody = JSON.parse(init?.body as string);
      return new Response(
        JSON.stringify({ number: 123, html_url: 'https://github.com/org/repo/issues/123' }),
        { status: 201 }
      );
    };

    const result = await createGitHubIssue(
      baseReport,
      { owner: 'org', repo: 'repo', accessToken: 'token', labels: ['bug'] },
      { labels: ['ui'], assignees: ['octo'] }
    );

    expect(result.success).toBe(true);
    expect(requestBody).toMatchObject({
      labels: ['bug', 'ui'],
      assignees: ['octo'],
    });
  });

  it('includes stored activity in GitHub issues', async () => {
    let issueBody = '';
    fetchStub = async (_url, init) => {
      const request = JSON.parse(init?.body as string) as { body: string };
      issueBody = request.body;
      return new Response(
        JSON.stringify({ number: 123, html_url: 'https://github.com/org/repo/issues/123' }),
        { status: 201 }
      );
    };

    await createGitHubIssue(
      {
        ...baseReport,
        metadata: {
          ...baseReport.metadata,
          userActivity: [
            { type: 'button', text: 'Sensitive action', timestamp: new Date().toISOString() },
          ],
        },
      },
      { owner: 'org', repo: 'repo', accessToken: 'token' }
    );

    expect(issueBody).toContain('User Activity Trail');
    expect(issueBody).toContain('Sensitive action');
  });

  for (const publicVideoLinks of [false, true]) {
    it(`${publicVideoLinks ? 'includes' : 'does not include'} public video links in GitHub issues`, async () => {
      let issueBody = '';
      fetchStub = async (_url, init) => {
        issueBody = (JSON.parse(init?.body as string) as { body: string }).body;
        return Response.json({
          number: 123,
          html_url: 'https://github.com/org/repo/issues/123',
        });
      };
      const files: FileRecord[] = [
        {
          id: 'video_1',
          reportId: baseReport.id,
          messageId: null,
          uploadedByReporterId: null,
          type: 'screenshot',
          filename: 'recording.mp4',
          path: '/recording.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 10,
          createdAt: baseReport.createdAt,
        },
        {
          id: 'video_2',
          reportId: baseReport.id,
          messageId: null,
          uploadedByReporterId: null,
          type: 'attachment',
          filename: 'upload.webm',
          path: '/upload.webm',
          mimeType: 'video/webm',
          sizeBytes: 10,
          createdAt: baseReport.createdAt,
        },
      ];

      await createGitHubIssue(
        { ...baseReport, files },
        { owner: 'org', repo: 'repo', accessToken: 'token', publicVideoLinks }
      );

      if (publicVideoLinks) {
        expect(issueBody).toContain(
          `https://app.example.com/api/public/files/${baseReport.id}/recording.mp4`
        );
        expect(issueBody).toContain(
          `https://app.example.com/api/public/files/${baseReport.id}/upload.webm`
        );
        expect(issueBody).not.toContain('Video attached:');
      } else {
        expect(issueBody).toContain(
          `[Video attached: recording.mp4](https://app.example.com/console/reports/${baseReport.id})`
        );
        expect(issueBody).toContain(
          `[Video attached: upload.webm](https://app.example.com/console/reports/${baseReport.id})`
        );
        expect(issueBody).not.toContain('/api/public/files/');
      }
    });
  }

  describe('Live annotation section', () => {
    const page = {
      url: 'https://shop.example/checkout',
      scrollX: 0,
      scrollY: 0,
      viewportWidth: 1280,
      viewportHeight: 800,
      devicePixelRatio: 1,
    };
    const screenshot: FileRecord = {
      id: 'file_1',
      reportId: baseReport.id,
      messageId: null,
      uploadedByReporterId: null,
      type: 'screenshot',
      filename: 'checkout.png',
      path: '/checkout.png',
      mimeType: 'image/png',
      sizeBytes: 10,
      createdAt: baseReport.createdAt,
    };

    async function issueBodyFor(report: Report & { files?: FileRecord[] }): Promise<string> {
      let issueBody = '';
      fetchStub = async (_url, init) => {
        issueBody = (JSON.parse(init?.body as string) as { body: string }).body;
        return Response.json({ number: 1, html_url: 'https://github.com/org/repo/issues/1' });
      };
      const result = await createGitHubIssue(report, {
        owner: 'org',
        repo: 'repo',
        accessToken: 'token',
      });
      expect(result.success).toBe(true);
      return issueBody;
    }

    function sectionOf(body: string): string {
      const start = body.indexOf('### Live annotation');
      expect(start).toBeGreaterThanOrEqual(0);
      // The section ends where the next section, the report link, or the footer starts.
      const ends = ['\n### ', '\n> [View full report', '\n---\n']
        .map((marker) => body.indexOf(marker, start + 1))
        .filter((index) => index !== -1);
      return body.slice(start - 1, Math.min(...ends));
    }

    it('lists each marked screenshot with numbered marks, notes, test attributes and selectors', async () => {
      const body = await issueBodyFor({
        ...baseReport,
        files: [screenshot],
        annotations: {
          version: 1,
          pageMarks: [
            {
              fileId: 'file_1',
              filename: 'submitted.png',
              page,
              marks: [
                { number: 2, note: 'Wrong spacing', rect: { x: 0, y: 0, width: 1, height: 1 } },
                {
                  number: 1,
                  note: 'Button overlaps price',
                  rect: { x: 0, y: 0, width: 0.5, height: 0.5 },
                  element: {
                    selector: 'button.buy-now',
                    shadowHostSelectors: ['shop-app'],
                    tag: 'button',
                    testAttribute: { name: 'data-testid', value: 'buy-now' },
                  },
                },
              ],
            },
            {
              fileId: 'file_gone',
              filename: 'cart.png',
              page,
              marks: [
                {
                  number: 1,
                  rect: { x: 0, y: 0, width: 1, height: 1 },
                  element: { selector: 'li', tag: 'li' },
                },
              ],
            },
          ],
        },
      });
      const section = sectionOf(body);
      expect(section).toContain('**Screenshot:** checkout.png');
      expect(section).toContain('**Screenshot:** cart.png');
      expect(section).toContain('**Page:** <code>https://shop.example/checkout</code>');
      expect(section).toContain('| # | Note | Element | Selector |');
      expect(section).toContain(
        '| 1 | Button overlaps price | <code>button</code> <code>data-testid=&#34;buy-now&#34;</code> | <code>shop-app</code> › <code>button.buy-now</code> |'
      );
      expect(section).toContain('| 2 | Wrong spacing | Region |  |');
      expect(section.indexOf('| 1 | Button')).toBeLessThan(section.indexOf('| 2 | Wrong'));
      expect(body.indexOf('### Live annotation')).toBeLessThan(body.indexOf('*Reported via'));
    });

    function maxLengthReport(char: string): Report {
      const long = (length: number, fill = char) => fill.repeat(length);
      const marks = Array.from({ length: PAGE_MARK_LIMITS.maxMarksPerPass }, (_, index) => ({
        number: index + 1,
        note: long(PAGE_MARK_LIMITS.maxNoteLength),
        rect: { x: 0, y: 0, width: 1, height: 1 },
        element: {
          selector: long(PAGE_MARK_LIMITS.maxSelectorLength),
          shadowHostSelectors: Array.from({ length: PAGE_MARK_LIMITS.maxShadowHostSelectors }, () =>
            long(PAGE_MARK_LIMITS.maxShadowHostSelectorLength)
          ),
          tag: long(PAGE_MARK_LIMITS.maxTagLength, 'a'),
          testAttribute: {
            name: `data-${long(PAGE_MARK_LIMITS.maxAttributeNameLength - 5, 'a')}`,
            value: long(PAGE_MARK_LIMITS.maxAttributeValueLength),
          },
        },
      }));
      return {
        ...baseReport,
        annotations: {
          version: 1,
          // 4 passes of 25 marks: the server maximum of 100 marks per report.
          pageMarks: Array.from({ length: 4 }, (_, index) => ({
            fileId: `file_${index}`,
            filename: `shot-${index}.png`,
            page: {
              ...page,
              url: `https://shop.example/?q=${long(PAGE_MARK_LIMITS.maxUrlLength - 24)}`,
            },
            marks,
          })),
        },
      };
    }

    const noticeFor = (hidden: number, more = ' more') =>
      `_${hidden}${more} marks are not shown. The full list is in the [Admin Console](https://app.example.com/console/reports/${baseReport.id})._`;

    it('caps the section at 20,000 characters by dropping whole rows from the end', async () => {
      const section = sectionOf(await issueBodyFor(maxLengthReport('x')));
      expect(section.length).toBeLessThanOrEqual(LIVE_ANNOTATION_SECTION_MAX_LENGTH);
      const lines = section.trimEnd().split('\n');
      const shownRows = lines.filter((line) => /^\| \d+ \|/.test(line));
      expect(shownRows.length).toBeGreaterThan(0);
      expect(lines[lines.length - 1]).toBe(noticeFor(100 - shownRows.length));
      const lastRow = lines[lines.length - 3];
      expect(lastRow).toBe(shownRows[shownRows.length - 1]);
      expect(lastRow).toMatch(/^\| \d+ \| x{500} \| .* \| .*<code>x{500}<\/code> \|$/);
      expect(lastRow.split('|')).toHaveLength(6);
      // Rows are dropped from the end, so the kept rows are the first ones in order.
      expect(shownRows.map((row) => Number(row.split('|')[1]))).toEqual(
        shownRows.map((_, index) => (index % 25) + 1)
      );
      // Every kept table still has its header and separator row.
      expect(section.split('| # | Note | Element | Selector |').length - 1).toBe(
        section.split('**Screenshot:**').length - 1
      );
    });

    it('stays within the cap when escaping expands every character', async () => {
      const section = sectionOf(await issueBodyFor(maxLengthReport('|')));
      expect(section.length).toBeLessThanOrEqual(LIVE_ANNOTATION_SECTION_MAX_LENGTH);
      const lines = section.trimEnd().split('\n');
      // Escaping makes every row too long, so only the heading and the notice remain.
      expect(lines.filter((line) => line.startsWith('|'))).toEqual([]);
      expect(lines[lines.length - 1]).toBe(noticeFor(100, ''));
      expect(section).toBe(`\n### Live annotation\n\n${noticeFor(100, '')}\n`);
    });

    it('fits the section into the space other sections leave under the body limit', async () => {
      const report = maxLengthReport('x');
      const consoleErrors = [
        { type: 'error' as const, message: 'e'.repeat(50_000), timestamp: '' },
      ];
      const body = await issueBodyFor({
        ...report,
        metadata: { ...report.metadata, consoleErrors },
      });
      expect(body.length).toBeLessThanOrEqual(GITHUB_ISSUE_BODY_MAX_LENGTH);
      const section = sectionOf(body);
      expect(section.length).toBeLessThan(LIVE_ANNOTATION_SECTION_MAX_LENGTH);
      const lines = section.trimEnd().split('\n');
      const shownRows = lines.filter((line) => /^\| \d+ \|/.test(line)).length;
      expect(shownRows).toBeGreaterThan(0);
      expect(lines[lines.length - 1]).toBe(noticeFor(100 - shownRows));
      expect(body).toContain('e'.repeat(50_000));
    });

    it('leaves the section out when the other sections already fill the body', async () => {
      const consoleErrors = [
        { type: 'error' as const, message: 'e'.repeat(66_000), timestamp: '' },
      ];
      const report = maxLengthReport('x');
      const body = await issueBodyFor({
        ...report,
        metadata: { ...report.metadata, consoleErrors },
      });
      expect(body).not.toContain('Live annotation');
    });

    it('leaves the section out when the space left is positive but too small for heading and notice', async () => {
      const report = maxLengthReport('x');
      const bodyWithConsole = (length: number, annotations = report.annotations) =>
        issueBodyFor({
          ...report,
          annotations,
          metadata: {
            ...report.metadata,
            consoleErrors: [{ type: 'error' as const, message: 'e'.repeat(length), timestamp: '' }],
          },
        });
      const noMarks = { version: 1 as const };
      const heading = '\n### Live annotation\n';
      const longestNotice = `\n${noticeFor(100)}\n`;
      // The console message length that leaves exactly `space` characters for the section.
      const base = (await bodyWithConsole(1_000, noMarks)).length;
      const consoleLengthFor = (space: number) =>
        1_000 + GITHUB_ISSUE_BODY_MAX_LENGTH - base - space;

      const minimum = heading.length + longestNotice.length;
      const tooSmall = consoleLengthFor(minimum - 1);
      expect((await bodyWithConsole(tooSmall, noMarks)).length).toBe(
        GITHUB_ISSUE_BODY_MAX_LENGTH - minimum + 1
      );
      const omitted = await bodyWithConsole(tooSmall);
      expect(omitted).not.toContain('Live annotation');
      expect(omitted.length).toBeLessThanOrEqual(GITHUB_ISSUE_BODY_MAX_LENGTH);

      // With just enough room, only the heading and the notice remain.
      const justEnough = await bodyWithConsole(consoleLengthFor(minimum));
      expect(sectionOf(justEnough)).toBe(`${heading}\n${noticeFor(100, '')}\n`);
      expect(justEnough.length).toBeLessThanOrEqual(GITHUB_ISSUE_BODY_MAX_LENGTH);
    });

    describe('closing line for a single hidden mark', () => {
      const reportUrl = 'https://app.example.com/console/reports/r1';
      const singular = (more: string) =>
        `\n_1${more} mark is not shown. The full list is in the [Admin Console](${reportUrl})._\n`;
      const annotationsWith = (count: number): Report['annotations'] => ({
        version: 1,
        pageMarks: [
          {
            fileId: 'file_1',
            filename: 'checkout.png',
            page,
            marks: Array.from({ length: count }, (_, index) => ({
              number: index + 1,
              note: 'n'.repeat(300),
              rect: { x: 0, y: 0, width: 1, height: 1 },
            })),
          },
        ],
      });

      it('says "1 more mark" when the last of several rows does not fit', () => {
        const annotations = annotationsWith(2);
        const full = buildLiveAnnotationSection(annotations, { reportUrl });
        const section = buildLiveAnnotationSection(annotations, {
          reportUrl,
          maxLength: full.length - 1,
        });
        expect(
          section.endsWith(`| 1 | ${'n'.repeat(300)} | Region |  |\n${singular(' more')}`)
        ).toBe(true);
        expect(section).not.toContain('| 2 |');
        expect(section.length).toBeLessThan(full.length);
      });

      it('says "1 mark" when the only row does not fit', () => {
        const annotations = annotationsWith(1);
        const heading = '\n### Live annotation\n';
        const section = buildLiveAnnotationSection(annotations, {
          reportUrl,
          maxLength: heading.length + singular(' more').length,
        });
        expect(section).toBe(`${heading}${singular('')}`);
      });
    });

    it('ignores annotations that are not version 1 or have no mark arrays', async () => {
      for (const annotations of [
        { pageMarks: [{ fileId: 'file_1', marks: [] }] },
        { version: 1, pageMarks: 'broken' },
        { version: 1, pageMarks: [{ fileId: 'file_1', filename: 'x.png', page, marks: null }] },
      ]) {
        const body = await issueBodyFor({
          ...baseReport,
          annotations: annotations as unknown as Report['annotations'],
        });
        expect(body).not.toContain('Live annotation');
      }
    });

    it('adds no section to reports without marks', async () => {
      for (const annotations of [
        undefined,
        { version: 1 as const },
        { version: 1 as const, pageMarks: [] },
      ]) {
        const body = await issueBodyFor({ ...baseReport, annotations });
        expect(body).not.toContain('Live annotation');
      }
    });

    it('escapes hostile values so they cannot break the table or inject markup', async () => {
      const hostile =
        'a | b `code` **bold** [x](javascript:alert(1)) <img src=x onerror=alert(1)>\n| 9 | injected | row |\r\n# Heading $x$ ~~s~~ \\|';
      const body = await issueBodyFor({
        ...baseReport,
        files: [{ ...screenshot, filename: '<b>shot</b>|.png' }],
        annotations: {
          version: 1,
          pageMarks: [
            {
              fileId: 'file_1',
              filename: 'x.png',
              page: { ...page, url: `https://shop.example/?q=${hostile}` },
              marks: [
                {
                  number: 1,
                  note: hostile,
                  rect: { x: 0, y: 0, width: 1, height: 1 },
                  element: {
                    selector: hostile,
                    shadowHostSelectors: [hostile],
                    tag: 'div',
                    testAttribute: { name: 'data-testid', value: hostile },
                  },
                },
              ],
            },
          ],
        },
      });
      const section = sectionOf(body);
      const rows = section.split('\n').filter((line) => line.startsWith('|'));
      expect(rows).toHaveLength(3);
      // Every row keeps exactly the five column separators of the four columns.
      for (const row of rows) expect(row.split('|')).toHaveLength(6);
      expect(section).not.toContain('<img');
      expect(section).not.toContain('<b>');
      expect(section).not.toContain('**bold**');
      expect(section).not.toContain('`');
      expect(section).not.toContain('](');
      expect(section).not.toContain('\n# Heading');
      expect(section).not.toContain('$x$');
      expect(section).not.toMatch(/\| 9 \| injected/);
      expect(section).toContain('&#124; 9 &#124; injected');
      expect(section).toContain('&#60;img src=x onerror=alert&#40;1&#41;&#62;');
      expect(section).toContain('**Screenshot:** &#60;b&#62;shot&#60;/b&#62;&#124;.png');
      const sectionLines = section.split('\n');
      expect(sectionLines.filter((line) => line.startsWith('**')).length).toBe(2);
    });
  });

  it('treats a non-boolean public video setting as disabled', async () => {
    let issueBody = '';
    fetchStub = async (_url, init) => {
      issueBody = (JSON.parse(init?.body as string) as { body: string }).body;
      return Response.json({ number: 123, html_url: 'https://github.com/org/repo/issues/123' });
    };
    const files: FileRecord[] = [
      {
        id: 'video_1',
        reportId: baseReport.id,
        messageId: null,
        uploadedByReporterId: null,
        type: 'screenshot',
        filename: 'recording.mp4',
        path: '/recording.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 10,
        createdAt: baseReport.createdAt,
      },
    ];
    const storedConfig = JSON.parse(
      '{"owner":"org","repo":"repo","accessToken":"token","publicVideoLinks":"false"}'
    ) as Parameters<typeof createGitHubIssue>[1];

    await createGitHubIssue({ ...baseReport, files }, storedConfig);

    expect(issueBody).toContain(
      `[Video attached: recording.mp4](https://app.example.com/console/reports/${baseReport.id})`
    );
    expect(issueBody).not.toContain('/api/public/files/');
  });

  it('returns error when create GitHub issue fails', async () => {
    fetchStub = async () =>
      new Response(JSON.stringify({ message: 'Bad request' }), { status: 400 });

    const result = await createGitHubIssue(baseReport, {
      owner: 'org',
      repo: 'repo',
      accessToken: 'token',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Bad request');
  });

  it('returns error for missing repo access', async () => {
    fetchStub = async () => new Response('', { status: 404 });
    const result = await testGitHubConnection({ owner: 'org', repo: 'repo', accessToken: 'token' });
    expect(result.success).toBe(false);
  });

  it('returns error for invalid access token', async () => {
    fetchStub = async () => new Response('', { status: 401 });
    const result = await testGitHubConnection({ owner: 'org', repo: 'repo', accessToken: 'token' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('Invalid access token');
  });

  it('rejects repository fetch without access token', async () => {
    const result = await fetchGitHubRepositories('');
    expect(result.success).toBe(false);
  });

  it('returns error when repository fetch fails', async () => {
    fetchStub = async () => new Response('', { status: 401 });
    const result = await fetchGitHubRepositories('token');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Invalid access token');
  });

  it('fetches repositories with pagination', async () => {
    const responses = [
      new Response(
        JSON.stringify([
          { name: 'one', full_name: 'org/one', owner: { login: 'org' }, private: false },
        ]),
        {
          status: 200,
          headers: new Headers({ Link: '<https://api.github.com/user/repos?page=2>; rel="next"' }),
        }
      ),
      new Response(JSON.stringify([]), { status: 200 }),
    ];

    fetchStub = async () => responses.shift() as Response;

    const result = await fetchGitHubRepositories('token');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.repositories).toHaveLength(1);
      expect(result.repositories?.[0].fullName).toBe('org/one');
    }
  });

  it('fetches labels', async () => {
    fetchStub = async () =>
      new Response(JSON.stringify([{ name: 'bug', color: 'ff0000', description: null }]), {
        status: 200,
      });

    const result = await fetchGitHubLabels('token', 'org', 'repo');
    expect(result.success).toBe(true);
  });

  it('returns error when labels fetch fails', async () => {
    fetchStub = async () => new Response('', { status: 404 });
    const result = await fetchGitHubLabels('token', 'org', 'repo');
    expect(result.success).toBe(false);
  });

  it('fetches assignees', async () => {
    fetchStub = async () =>
      new Response(
        JSON.stringify([{ login: 'octo', avatar_url: 'https://example.com/octo.png' }]),
        { status: 200 }
      );

    const result = await fetchGitHubAssignees('token', 'org', 'repo');
    expect(result.success).toBe(true);
  });

  it('returns error when assignee fetch fails', async () => {
    fetchStub = async () => new Response('', { status: 404 });
    const result = await fetchGitHubAssignees('token', 'org', 'repo');
    expect(result.success).toBe(false);
  });

  it('updates GitHub issue', async () => {
    fetchStub = async () =>
      new Response(
        JSON.stringify({ number: 321, html_url: 'https://github.com/org/repo/issues/321' }),
        { status: 200 }
      );

    const result = await updateGitHubIssue(
      321,
      baseReport,
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      DEFAULT_WORKFLOW_SETTINGS
    );

    expect(result.success).toBe(true);
  });

  it('closes the GitHub issue for a custom resolved-category status', async () => {
    const workflow: WorkflowSettings = {
      ...DEFAULT_WORKFLOW_SETTINGS,
      statuses: [
        ...DEFAULT_WORKFLOW_SETTINGS.statuses,
        { id: 'shipped', label: 'Shipped', category: 'resolved', color: 'green', icon: 'flag' },
      ],
    };
    let state: unknown;
    fetchStub = async (_input, init) => {
      state = (JSON.parse(String(init?.body)) as { state?: string }).state;
      return new Response(
        JSON.stringify({ number: 321, html_url: 'https://github.com/org/repo/issues/321' }),
        { status: 200 }
      );
    };

    const result = await updateGitHubIssue(
      321,
      { ...baseReport, status: 'shipped' },
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      workflow
    );

    expect(result.success).toBe(true);
    expect(state).toBe('closed');
  });

  it('returns error when update GitHub issue fails', async () => {
    fetchStub = async () => new Response(JSON.stringify({ message: 'Nope' }), { status: 500 });

    const result = await updateGitHubIssue(
      321,
      baseReport,
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      DEFAULT_WORKFLOW_SETTINGS
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Nope');
  });

  it('gets GitHub issue', async () => {
    fetchStub = async () =>
      new Response(
        JSON.stringify({
          number: 321,
          state: 'open',
          title: 'Issue',
          body: 'Body',
          html_url: 'https://github.com/org/repo/issues/321',
        }),
        { status: 200 }
      );

    const result = await getGitHubIssue(321, {
      owner: 'org',
      repo: 'repo',
      accessToken: 'token',
    });

    expect(result.success).toBe(true);
  });

  it('returns error when issue is missing', async () => {
    fetchStub = async () => new Response('', { status: 404 });

    const result = await getGitHubIssue(321, {
      owner: 'org',
      repo: 'repo',
      accessToken: 'token',
    });

    expect(result.success).toBe(false);
  });

  it('creates webhook', async () => {
    fetchStub = async () => new Response(JSON.stringify({ id: 42 }), { status: 201 });

    const result = await createGitHubWebhook(
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      'https://app.example.com/api/webhooks/github/int_1',
      'secret'
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.webhookId).toBe('42');
    }
  });

  it('returns error when webhook already exists', async () => {
    fetchStub = async () => new Response(JSON.stringify({ message: 'exists' }), { status: 422 });

    const result = await createGitHubWebhook(
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      'https://app.example.com/api/webhooks/github/int_1',
      'secret'
    );

    expect(result.success).toBe(false);
  });

  it('deletes webhook gracefully on 404', async () => {
    fetchStub = async () => new Response('', { status: 404 });

    const result = await deleteGitHubWebhook(
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      '42'
    );

    expect(result.success).toBe(true);
  });

  it('returns error when webhook delete fails', async () => {
    fetchStub = async () => new Response('', { status: 500 });

    const result = await deleteGitHubWebhook(
      { owner: 'org', repo: 'repo', accessToken: 'token' },
      '42'
    );

    expect(result.success).toBe(false);
  });
});
