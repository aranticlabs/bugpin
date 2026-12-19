import { describe, expect, it, spyOn, beforeEach, afterEach, mock } from 'bun:test';
import { resolve } from 'node:path';
import * as ee from '../../src/utils/ee';
import { openPortalDatabase, portalOrigin } from '../portal/helpers';
import { Hono } from '../../node_modules/hono';
import { serveEmailIcon } from '../../src/routes/static';
import { decideHostRouting } from '../../src/middleware/host-routing';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { settingsService } from '../../src/services/settings.service';
import { emailService, resolveTemplate } from '../../src/services/email.service';
import { renderEmailFrame, type EmailFrame } from '../../src/services/email-frame.service';
import { markHtml, fileRowsHtml } from '../../src/services/email-assets';
import { templateService } from '../../src/services/template.service';
import {
  defaultEmailTemplates,
  getSampleDataForTemplate,
  getSampleMarkupForTemplate,
} from '../../src/constants/email-templates';
import { schemas } from '../../src/middleware/validate';
import { createDefaultHooks, type WhiteLabelConfig } from '../../src/types/ee-plugin';
import { registerEEHooks, resetEEHooks } from '../../src/utils/ee-hooks';
import {
  isDocumentTemplate,
  EMAIL_LEGAL_FOOTER_MAX_LENGTH,
} from '../../../../packages/shared/src/email-content';
import {
  SUPPORTED_LOCALES,
  WORKFLOW_COLORS,
  WORKFLOW_STATUS_ICONS,
  PRIORITY_ICONS,
  type EmailTemplateType,
} from '../../../../packages/shared/src/types';

const TYPES = Object.keys(defaultEmailTemplates) as EmailTemplateType[];
const UNSUBSCRIBE = `${portalOrigin}/api/portal/unsubscribe?t=signed`;
const ACCOUNT_NOTIFICATIONS = `${portalOrigin}/console/settings/account/notifications`;
const DEFAULT_LOGO = `${portalOrigin}/branding/light/logo-light.png`;

const frame: EmailFrame = {
  content: '<p>Message</p>',
  locale: 'en',
  appName: 'BugPin',
  brandColor: '#02658D',
  logo: null,
};

const whiteLabel: WhiteLabelConfig = {
  enabled: true,
  hideFooterBranding: false,
  hideEmailBranding: false,
  hidePoweredBy: false,
};

const footerOf = (html: string) =>
  html.match(/<div class="below"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';

describe('email frame', () => {
  const link = { label: 'Manage your notifications', url: 'https://example.com/n?a=1&b=2' };

  it('wraps the content in one document with the email locale', () => {
    const html = renderEmailFrame({ ...frame, locale: 'de' });
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="de">')).toBe(true);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('@media (prefers-color-scheme: dark)');
    expect(html).toContain('<p>Message</p>');
    expect(html.match(/<\/body>/g)).toHaveLength(1);
    expect(html.match(/<\/html>/g)).toHaveLength(1);
  });

  it('fills the brand color in the stylesheet and the content', () => {
    const html = renderEmailFrame({
      ...frame,
      brandColor: '#123456',
      content: '<p style="color: __BRAND_COLOR__; border-color: __BRAND_COLOR_HOVER__">x</p>',
    });
    expect(html).not.toContain('__BRAND_COLOR');
    expect(html).toContain('<p style="color: #123456;');
    expect(html).toContain('.button { display: inline-block; background-color: #123456;');
    expect(html).toContain('.button { color: #ffffff !important; }');
  });

  it('falls back to the default brand color for an unusable value', () => {
    expect(renderEmailFrame({ ...frame, brandColor: 'red;}' })).toContain(
      'background-color: #02658D;'
    );
  });

  it('shows the app name without a logo, one image for one logo file and two for a pair', () => {
    expect(renderEmailFrame({ ...frame, appName: '<App>' })).toContain(
      '<strong>&lt;App&gt;</strong>'
    );
    const single = renderEmailFrame({
      ...frame,
      logo: { light: 'https://example.com/a.png', dark: 'https://example.com/a.png' },
    });
    expect(single.match(/<img /g)).toHaveLength(1);
    const pair = renderEmailFrame({
      ...frame,
      logo: { light: 'https://example.com/a.png', dark: 'https://example.com/b.png' },
    });
    expect(pair).toContain('class="logo logo-light" src="https://example.com/a.png"');
    expect(pair).toContain(
      '<!--[if !mso]><!--><img class="logo logo-dark" src="https://example.com/b.png"'
    );
  });

  const footers: [string, Partial<WhiteLabelConfig> | undefined, string][] = [
    [
      'unlicensed',
      undefined,
      'Powered by <a href="https://bugpin.io">BugPin</a> &nbsp;&middot;&nbsp; <a href="https://github.com/aranticlabs/bugpin">GitHub</a> &nbsp;&middot;&nbsp; LINK',
    ],
    [
      'white-label off',
      { enabled: false, hideEmailBranding: true, customCopyright: 'ACME' },
      'Powered by <a href="https://bugpin.io">BugPin</a> &nbsp;&middot;&nbsp; <a href="https://github.com/aranticlabs/bugpin">GitHub</a> &nbsp;&middot;&nbsp; LINK',
    ],
    ['custom copyright', { customCopyright: 'ACME' }, 'ACME &nbsp;&middot;&nbsp; LINK'],
    ['hidden branding', { hideEmailBranding: true }, 'LINK'],
    [
      'hidden branding with custom copyright',
      { hideEmailBranding: true, customCopyright: 'ACME' },
      'ACME &nbsp;&middot;&nbsp; LINK',
    ],
  ];
  for (const [name, config, line] of footers) {
    it(`writes the footer line for ${name}`, () => {
      const html = renderEmailFrame({
        ...frame,
        notificationLink: link,
        whiteLabel: config && { ...whiteLabel, ...config },
      });
      const anchor = '<a href="https://example.com/n?a=1&amp;b=2">Manage your notifications</a>';
      expect(footerOf(html)).toBe(`<p>${line.replace('LINK', anchor)}</p>`);
    });
  }

  it('preserves literal copyright text', () => {
    const html = renderEmailFrame({
      ...frame,
      whiteLabel: { ...whiteLabel, customCopyright: "ACME $1 $$ $& $` $' <Company>" },
    });
    expect(html).toContain('ACME $1 $$ $&amp; $` $&#039; &lt;Company&gt;');
  });

  it('puts escaped legal lines above the footer line and omits them when empty', () => {
    const html = renderEmailFrame({ ...frame, legalFooter: 'ACME <GmbH>\r\nHRB 1 https://x.test' });
    expect(footerOf(html)).toStartWith(
      '<p class="imprint">ACME &lt;GmbH&gt;<br>HRB 1 https://x.test</p><p>Powered by'
    );
    expect(renderEmailFrame({ ...frame, legalFooter: '  \n ' })).not.toContain('class="imprint"');
  });

  it('has no footer at all when there is nothing to put in it', () => {
    const html = renderEmailFrame({
      ...frame,
      whiteLabel: { ...whiteLabel, hideEmailBranding: true },
    });
    expect(html).not.toContain('class="below"');
  });
});

describe('mail clients that ignore parts of the stylesheet', () => {
  it('fills the canvas and the card with attributes as well', () => {
    const html = renderEmailFrame(frame);
    expect(html).toMatch(/<table class="canvas"[^>]*bgcolor="#f3f4f6"/);
    expect(html).toMatch(/<table class="card"[^>]*bgcolor="#ffffff"/);
    expect(html).not.toMatch(/background: #/);
  });

  it('keeps the dark colors from apps that replace the document root', () => {
    const html = renderEmailFrame(frame);
    const dark = html.slice(
      html.indexOf('@media (prefers-color-scheme: dark)'),
      html.indexOf('</style>')
    );
    const selectors = [...dark.matchAll(/^\s*([^@{}\n][^{}\n]*?) \{/gm)].flatMap((match) =>
      match[1]!.split(', ')
    );
    const unscoped = selectors.filter((selector) => !selector.startsWith('html > body'));
    expect(selectors).toContain('html > body .card');
    // The logo swap also has to work where the colors are left to the mail app
    expect(unscoped).toEqual(['.logo-light', '.logo-dark']);
  });

  it('keeps the card outline from apps that replace the document root', () => {
    const html = renderEmailFrame(frame);
    expect(html).toContain('html > body .card { border-width: 1px; border-style: solid; }');
    expect(html.match(/^\s*\.card \{[^}]*border-(width|style)/m)).toBeNull();
  });

  it('aligns detail values with an attribute', () => {
    expect(defaultEmailTemplates.newReport.en.html.match(/<td align="right">/g)).toHaveLength(4);
  });
});

describe('framing with instance settings', () => {
  let close: () => void;
  beforeEach(async () => {
    close = await openPortalDatabase();
  });
  afterEach(() => {
    mock.restore();
    resetEEHooks();
    close();
  });

  async function save(updates: Parameters<typeof settingsRepo.updateAll>[0]) {
    await settingsRepo.updateAll(updates);
    settingsCacheService.invalidate();
  }

  it('gives every type its notification link, or none', async () => {
    const team = [
      'reporterActivity',
      'newFeedback',
      'newReport',
      'statusChange',
      'priorityChange',
      'assignment',
      'reportDeleted',
    ];
    const reporter = [
      'reporterConfirmation',
      'reporterStatusChange',
      'reporterPriorityChange',
      'reporterAssignment',
      'reporterMessage',
    ];
    for (const type of TYPES) {
      const footer = footerOf(
        await emailService.frameEmail('', type, { unsubscribeUrl: UNSUBSCRIBE })
      );
      expect(footer.includes(`href="${ACCOUNT_NOTIFICATIONS}"`)).toBe(team.includes(type));
      expect(footer.includes(`href="${UNSUBSCRIBE}"`)).toBe(reporter.includes(type));
    }
  });

  it('labels the unsubscribe link in the email locale and omits it without a URL', async () => {
    const german = await emailService.frameEmail('', 'reporterMessage', {
      locale: 'de',
      unsubscribeUrl: UNSUBSCRIBE,
    });
    expect(german).toContain('>Update-E-Mails abbestellen</a>');
    expect(await emailService.frameEmail('', 'reporterMessage')).not.toContain('unsubscribe?');
  });

  it('omits the notification link and the logo image without an Application URL', async () => {
    await save({ appUrl: '' });
    const html = await emailService.frameEmail('', 'newReport');
    expect(html).not.toContain('Manage your notifications');
    expect(html).not.toContain('<img');
    expect(html).toContain('<strong>BugPin</strong>');
  });

  it('uses the BugPin logo until custom branding has an uploaded one', async () => {
    const licensed = spyOn(ee, 'hasEEFeature').mockReturnValue(false);
    const settings = await settingsRepo.getAll();
    await save({ branding: { ...settings.branding, logoLightUrl: '/branding/light/own.png' } });
    expect(await emailService.frameEmail('', 'newReport')).toContain(`src="${DEFAULT_LOGO}"`);

    licensed.mockReturnValue(true);
    const own = await emailService.frameEmail('', 'newReport');
    expect(own).toContain(`src="${portalOrigin}/branding/light/own.png"`);
    expect(own).not.toContain('logo-light.png');
    expect(own.match(/<img /g)).toHaveLength(1);
  });

  it('names the action of a preview like a real send', async () => {
    const actions = {
      reporterConfirmation: 'Track this report',
      reporterMessage: 'Reply in the portal',
      reporterStatusChange: 'View update',
    } as const;
    for (const [type, label] of Object.entries(actions) as [EmailTemplateType, string][]) {
      const { html } = await emailService.renderSample(type, resolveTemplate(type, 'en'));
      expect(html).toContain(`>${label}</a>`);
    }
  });

  it('links reporter previews to the portal host', async () => {
    await save({ portalBaseUrl: 'https://portal.example.com' });
    const { html } = await emailService.renderSample(
      'reporterConfirmation',
      resolveTemplate('reporterConfirmation', 'en')
    );
    expect(html).toContain(
      'href="https://portal.example.com/reporter-portal/login#sample-login-token"'
    );
    expect(html).toContain('href="https://portal.example.com/api/portal/unsubscribe?');
  });

  it('keeps preview links absolute without an Application URL', async () => {
    await save({ appUrl: '' });
    for (const type of TYPES) {
      const { html } = await emailService.renderSample(type, resolveTemplate(type, 'en'));
      expect(html).not.toContain('href="/');
    }
  });

  it('formats the preview date and labels in the preview locale', async () => {
    const { html } = await emailService.renderSample(
      'reporterConfirmation',
      {
        subject: '{{report.statusFormatted}} {{report.priorityFormatted}}',
        html: '<p>{{report.createdAt}}</p>',
      },
      'de'
    );
    expect(html).toContain(' um ');
    const { subject } = await emailService.renderSample(
      'reporterStatusChange',
      { subject: '{{oldStatusFormatted}} {{newStatusFormatted}}', html: '<p></p>' },
      'de'
    );
    expect(subject).toBe('Offen In Bearbeitung');
  });

  it('reads the legal footer from the settings', async () => {
    const result = await settingsService.update({ emailLegalFooter: '  ACME\r\nHRB 1  ' });
    expect(result.success).toBe(true);
    expect((await settingsRepo.getAll()).emailLegalFooter).toBe('ACME\nHRB 1');
    expect(await emailService.frameEmail('', 'testEmail')).toContain(
      '<p class="imprint">ACME<br>HRB 1</p>'
    );
    expect(
      schemas.updateSettings.safeParse({
        emailLegalFooter: 'x'.repeat(EMAIL_LEGAL_FOOTER_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
  });

  it('renders every default type without leftover placeholders in every locale', async () => {
    for (const type of TYPES) {
      for (const locale of SUPPORTED_LOCALES) {
        const template = resolveTemplate(type, locale);
        expect(isDocumentTemplate(template.html)).toBe(false);
        const { subject, html } = await emailService.renderSample(type, template, locale);
        expect(subject).not.toContain('{{');
        expect(html).not.toContain('{{');
        expect(html).not.toContain('__BRAND_COLOR');
      }
    }
  });

  it('ignores a stored full document template and frames a content template', async () => {
    const hooks = createDefaultHooks();
    hooks.getCustomEmailTemplates = async () => ({
      newReport: {
        en: { subject: 'Old', html: '<!DOCTYPE html><html><body>Old</body></html>' },
      },
      statusChange: { en: { subject: 'Own', html: '<p>Own {{report.title}}</p>' } },
    });
    registerEEHooks(hooks);
    expect((await emailService.getTemplate('newReport')).subject).toBe(
      defaultEmailTemplates.newReport.en.subject
    );
    const custom = await emailService.renderTemplate('statusChange', {
      report: { title: '<b>' },
    });
    expect(custom.subject).toBe('Own');
    expect(custom.html).toContain('<p>Own &lt;b&gt;</p>');
    expect(custom.html).toContain('class="card"');
  });

  it('falls back past a stored full document to the localized default, then the English override', () => {
    const document = { subject: 'Old', html: '<html lang="de"></html>' };
    const overrides = {
      reporterMessage: { de: document, en: { subject: 'EN', html: '<p>EN</p>' } },
    };
    expect(resolveTemplate('reporterMessage', 'de', overrides)).toBe(
      defaultEmailTemplates.reporterMessage.de
    );
    expect(resolveTemplate('newReport', 'de', { newReport: { en: document } })).toBe(
      defaultEmailTemplates.newReport.en
    );
  });

  it('serves known icons as PNG and refuses anything else', async () => {
    const app = new Hono().get('/branding/email/:file', serveEmailIcon);
    const get = (name: string) => app.request(`/branding/email/${name}`);

    const response = await get('status-circle-dot-sky.png');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toContain('max-age=');

    for (const name of [
      ...WORKFLOW_STATUS_ICONS.map((icon) => `status-${icon}`),
      ...PRIORITY_ICONS.map((icon) => `priority-${icon}`),
    ]) {
      expect((await get(`${name}-${WORKFLOW_COLORS[0]}.png`)).status).toBe(200);
    }
    for (const color of WORKFLOW_COLORS) {
      expect((await get(`priority-flame-${color}.png`)).status).toBe(200);
    }
    expect((await get('file.png')).status).toBe(200);
    for (const name of [
      'status-circle-dot-black.png',
      'status-flame-sky.png',
      'priority-circle-dot-sky.png',
      'status-constructor-sky.png',
      'status-circle-dot-constructor.png',
      'status-circle-dot-sky.svg',
      'other.png',
    ]) {
      expect((await get(name)).status).toBe(404);
    }
  });

  it('serves email images through the app, readable from another origin', async () => {
    // A child process, because other test files replace modules for the whole run
    const source = resolve(import.meta.dir, '../../src');
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        `const { createApp } = await import(${JSON.stringify(`${source}/app.ts`)});
         const { settingsCacheService } = await import(${JSON.stringify(`${source}/services/settings-cache.service.ts`)});
         settingsCacheService.getAll = async () => ({ appUrl: '', portalBaseUrl: '' });
         const app = createApp();
         const result = [];
         for (const path of ['email/status-circle-dot-sky.png', 'light/logo-light.png', 'light/icon-light.svg']) {
           const response = await app.request('http://localhost/branding/' + path);
           const bytes = Buffer.from(await response.arrayBuffer());
           result.push([response.status, response.headers.get('cross-origin-resource-policy'), path.startsWith('email/') ? bytes.readUInt32BE(16) : 0]);
         }
         console.log('RESULT' + JSON.stringify(result));
         process.exit(0);`,
      ],
      { cwd: source, stdout: 'pipe', env: { ...process.env, NODE_ENV: 'test' } }
    );
    const output = await new Response(child.stdout).text();
    expect(JSON.parse(output.split('RESULT')[1] ?? 'null')).toEqual([
      [200, 'cross-origin', 32],
      [200, 'cross-origin', 0],
      [200, 'same-origin', 0],
    ]);
  });

  it('keeps the icons reachable on the portal host of a separate portal', () => {
    const decision = decideHostRouting(
      'https://feedback.example.test',
      '/branding/email/file.png',
      { appUrl: portalOrigin, portalBaseUrl: 'https://feedback.example.test' }
    );
    expect(decision.status).toBe(204);
  });
});

describe('email markup variables', () => {
  it('inserts markup unescaped and escapes everything else', () => {
    expect(
      templateService.compileTemplate('{{mark}} {{text}}', { text: '<i>' }, { mark: '<b>x</b>' })
    ).toBe('<b>x</b> &lt;i&gt;');
  });

  it('leaves color placeholders in inserted values as the text they are', () => {
    expect(
      templateService.compileTemplate(
        '{{mark}} {{text}}',
        { text: '__BRAND_COLOR__' },
        { mark: '<b>__BRAND_COLOR_HOVER__</b>' }
      )
    ).toBe('<b>&#95;_BRAND_COLOR_HOVER__</b> &#95;_BRAND_COLOR__');
  });

  it('compiles subject lines as one line of plain text', () => {
    expect(
      templateService.compileSubject('New: {{title}} {{missing}}', {
        title: 'Can\'t save "A&B" <x>\r\nBcc: x',
      })
    ).toBe('New: Can\'t save "A&B" <x> Bcc: x {{missing}}');
  });

  it('labels the marks of a team email sample in English', () => {
    const team = getSampleMarkupForTemplate('statusChange', '', 'de');
    expect(team.newStatusMark).toBe('<span class="mark">In Progress</span>');
    const reporter = getSampleMarkupForTemplate('reporterStatusChange', '', 'de');
    expect(reporter.newStatusMark).not.toContain('In Progress');
  });

  it('escapes labels and file names inside the markup', () => {
    expect(
      markHtml('status', { icon: 'flag', color: 'sky' }, '<Label>', 'https://example.com/app')
    ).toBe(
      '<span class="mark"><img src="https://example.com/branding/email/status-flag-sky.png" width="16" height="16" alt="">&lt;Label&gt;</span>'
    );
    expect(fileRowsHtml(['"a".png', '<b>.png'], '')).toBe(
      '<p class="file">&quot;a&quot;.png</p><p class="file">&lt;b&gt;.png</p>'
    );
  });

  it('keeps the label alone without a usable base URL or a known item', () => {
    expect(markHtml('priority', { icon: 'flame', color: 'red' }, 'High', '')).toBe(
      '<span class="mark">High</span>'
    );
    expect(markHtml('status', undefined, 'gone', 'https://example.com')).toBe(
      '<span class="mark">gone</span>'
    );
  });

  it('links the team email samples to the Admin Console', () => {
    const app = 'https://bugpin.example.test';
    const report = getSampleDataForTemplate('newReport', 'BugPin', app).report;
    const invite = getSampleDataForTemplate('invitation', 'BugPin', app).invite;
    const reset = getSampleDataForTemplate('passwordReset', 'BugPin', app).reset;
    expect(report?.url).toBe(`${app}/console/reports/sample-123`);
    expect(invite).toMatchObject({
      url: `${app}/console/accept-invitation?token=sample-token-123`,
    });
    expect(reset).toMatchObject({ url: `${app}/console/reset-password?token=sample-token-123` });
  });

  it('has a sample value for every variable of the default templates', () => {
    for (const type of TYPES) {
      const template = resolveTemplate(type, 'en');
      const html = templateService.compileTemplate(
        template.html,
        getSampleDataForTemplate(type),
        getSampleMarkupForTemplate(type, 'https://example.com')
      );
      expect(html).not.toContain('{{');
    }
  });
});
