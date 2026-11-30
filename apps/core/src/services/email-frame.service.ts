import type { WhiteLabelConfig } from '../types/ee-plugin.js';
import { applyBrandColor, DEFAULT_BRAND_COLOR } from '../constants/email-templates.js';
import { isValidHexColor } from '../utils/validators.js';
import { escapeHtml } from './template.service.js';
import type { LocaleCode } from '@shared/types';

export interface EmailFrame {
  /** Compiled template content that goes inside the card */
  content: string;
  locale: LocaleCode;
  appName: string;
  brandColor: string;
  /** Absolute image URLs; without them the app name stands in as text */
  logo: { light: string; dark: string; width?: number } | null;
  whiteLabel?: WhiteLabelConfig;
  /** Plain text, shown below the card with its line breaks */
  legalFooter?: string;
  notificationLink?: { label: string; url: string };
}

interface Palette {
  canvas: string;
  card: string;
  box: string;
  border: string;
  text: string;
  body: string;
  subtle: string;
  link: string;
}

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const LIGHT: Omit<Palette, 'link'> = {
  canvas: '#f3f4f6',
  card: '#ffffff',
  box: '#f5f5f5',
  border: '#e5e7eb',
  text: '#0a0a0a',
  body: '#404040',
  subtle: '#737373',
};

const DARK: Omit<Palette, 'link'> = {
  canvas: '#0f0f10',
  card: '#1c1c1f',
  box: '#27272a',
  border: '#2e2e32',
  text: '#fafafa',
  body: '#d4d4d4',
  subtle: '#a1a1a1',
};

function lighten(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  return `#${[value >> 16, (value >> 8) & 0xff, value & 0xff]
    .map((channel) =>
      Math.round(channel + (255 - channel) * amount)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

/*
 * Everything that differs between the light and the dark theme.
 *
 * Some mail apps recolor emails for dark mode themselves, and would recolor the dark palette a
 * second time. They also replace the html and body elements, so the dark rules are scoped under
 * both to leave those apps the light design to work from.
 */
function colorRules(p: Palette, theme: 'light' | 'dark'): string {
  const dark = theme === 'dark';
  const body = dark ? 'html > body' : 'body';
  const on = (...selectors: string[]) =>
    selectors.map((selector) => (dark ? `${body} ${selector}` : selector)).join(', ');
  const flag = dark ? ' !important' : '';
  return `
    ${body}, ${on('.canvas')} { background-color: ${p.canvas}${flag}; color: ${p.text}${flag}; }
    ${on('.card')} { background-color: ${p.card}${flag}; border-color: ${p.border}${flag}; color: ${p.text}${flag}; }
    ${on('a', '.url')} { color: ${p.link}${flag}; }
    ${on('h1', 'h2', 'h3', '.mark', '.message p')} { color: ${p.text}${flag}; }
    ${on('.brand')} { color: ${p.link}${flag}; }
    ${on('.lead')} { color: ${p.body}${flag}; }
    ${on('.title p', '.label', '.arrow', '.note', '.below', '.below p', '.below a')} { color: ${p.subtle}${flag}; }
    ${on('.meta', '.change', '.message')} { background-color: ${p.box}${flag}; }
    ${on('.meta-row', '.files')} { border-color: ${p.border}${flag}; }
    ${on('.button')} { color: #ffffff !important; }`;
}

/* The card outline is scoped like the dark colors, since apps that recolor emails turn it bright */
function stylesheet(brandColor: string): string {
  const light: Palette = { ...LIGHT, link: brandColor };
  const dark: Palette = { ...DARK, link: lighten(brandColor, 0.5) };
  return `
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body { margin: 0; padding: 0; width: 100%; font-family: ${FONT}; font-size: 15px; line-height: 1.6; }
    table, td { font-family: ${FONT}; }
    p { margin: 0 0 12px; }
    img { border: 0; }
    .canvas { width: 100%; }
    .container { padding: 40px 16px; }
    .column { max-width: 600px; margin: 0 auto; text-align: left; }
    .card { width: 100%; border-radius: 14px; border-collapse: separate; }
    html > body .card { border-width: 1px; border-style: solid; }
    .inner { padding: 40px; font-size: 15px; line-height: 1.6; word-break: break-word; }
    .inner img { max-width: 100%; }
    .brand { margin: 0 0 44px; font-size: 21px; text-align: center; }
    .logo { height: 34px; width: auto; max-width: 100%; object-fit: contain; vertical-align: middle; }
    .logo-dark { display: none; }
    .title { margin: 0 0 28px; text-align: center; }
    .title h1 { margin: 0; font-size: 22px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; }
    .title p { margin: 4px 0 0; font-size: 14px; }
    .subject { margin: 0 0 6px; font-size: 18px; line-height: 1.35; font-weight: 600; }
    .lead { margin: 0 0 16px; }
    .mark { white-space: nowrap; font-weight: 500; }
    .mark img { width: 16px; height: 16px; margin-right: 6px; vertical-align: -3px; }
    .arrow { margin: 0 12px; }
    .change { margin: 16px 0; padding: 12px 16px; border-radius: 10px; text-align: center; font-size: 14px; }
    .meta { margin: 16px 0; padding: 2px 16px; border-radius: 10px; }
    .meta-row { width: 100%; border-collapse: collapse; border-width: 0 0 1px; border-style: solid; }
    .meta-row:last-child { border-bottom: 0; }
    .meta-row td { padding: 10px 0; font-size: 14px; line-height: 1.6; vertical-align: top; }
    .meta-row td + td { text-align: right; }
    .meta-row td.label { padding-right: 16px; white-space: nowrap; }
    .url { word-break: break-all; }
    .message { margin: 16px 0; padding: 16px 18px; border-radius: 10px; }
    .message p { margin: 0; }
    .files { margin: 14px 0 0; padding-top: 12px; border-width: 1px 0 0; border-style: solid; }
    .message .file { margin: 0 0 6px; font-size: 14px; word-break: break-all; }
    .message .file:last-child { margin: 0; }
    .file img { width: 16px; height: 16px; margin-right: 8px; vertical-align: -3px; }
    .actions { margin: 20px 0 0; }
    .button { display: inline-block; background-color: ${brandColor}; padding: 9px 16px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 500; }
    .button:hover { background-color: __BRAND_COLOR_HOVER__; }
    .note { margin: 16px 0 0; font-size: 13px; }
    .below { padding: 24px 40px 0; font-size: 12px; line-height: 1.6; text-align: center; }
    .below p { margin: 0 0 10px; }
    .below a { text-decoration: underline; white-space: nowrap; }
    .inner > :last-child { margin-bottom: 0; }
    @media (max-width: 480px) {
      .container { padding: 16px 12px; }
      .inner { padding: 24px; }
      .below { padding: 20px 8px 0; }
    }${colorRules(light, 'light')}
    @media (prefers-color-scheme: dark) {${colorRules(dark, 'dark')}
    .logo-light { display: none !important; }
    .logo-dark { display: inline-block !important; }
    }`;
}

function logoHtml({ logo, appName }: EmailFrame): string {
  const name = escapeHtml(appName);
  if (!logo) return `<strong>${name}</strong>`;
  const width = logo.width ? ` width="${logo.width}"` : '';
  const image = (classes: string, url: string, style = '') =>
    `<img class="${classes}" src="${escapeHtml(url)}" alt="${name}" height="34"${width}${style}>`;
  if (logo.light === logo.dark) return image('logo', logo.light);
  const dark = image('logo logo-dark', logo.dark, ' style="display: none; mso-hide: all;"');
  // Outlook for Windows ignores display on images, so it must not see the dark logo at all
  return `${image('logo logo-light', logo.light)}<!--[if !mso]><!-->${dark}<!--<![endif]-->`;
}

function footerHtml({ whiteLabel, legalFooter, notificationLink }: EmailFrame): string {
  const copyright = whiteLabel?.enabled ? whiteLabel.customCopyright?.trim() : undefined;
  const hidden = whiteLabel?.enabled && whiteLabel.hideEmailBranding;
  const parts: string[] = [];
  if (copyright) parts.push(multilineText(copyright));
  else if (!hidden) {
    parts.push(
      'Powered by <a href="https://bugpin.io">BugPin</a>',
      '<a href="https://github.com/aranticlabs/bugpin">GitHub</a>'
    );
  }
  if (notificationLink) {
    parts.push(
      `<a href="${escapeHtml(notificationLink.url)}">${escapeHtml(notificationLink.label)}</a>`
    );
  }

  const legal = legalFooter?.trim();
  const lines = [
    legal ? `<p class="imprint">${multilineText(legal)}</p>` : '',
    parts.length ? `<p>${parts.join(' &nbsp;&middot;&nbsp; ')}</p>` : '',
  ].join('');
  return lines ? `<div class="below" align="center">${lines}</div>` : '';
}

function multilineText(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

/** The complete HTML document of an email: canvas, card, logo, content and footer */
export function renderEmailFrame(frame: EmailFrame): string {
  const brandColor = isValidHexColor(frame.brandColor) ? frame.brandColor : DEFAULT_BRAND_COLOR;
  /*
   * Outlook for Windows ignores max-width, so it gets a fixed width table around the column. The
   * bgcolor attributes keep the fills where it drops the stylesheet rules.
   */
  return `<!DOCTYPE html>
<html lang="${frame.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<style>${applyBrandColor(stylesheet(brandColor), brandColor)}
</style>
</head>
<body>
<table class="canvas" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${LIGHT.canvas}">
<tr><td class="container" align="center">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<div class="column">
<table class="card" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${LIGHT.card}">
<tr><td class="inner" align="left">
<div class="brand" align="center">${logoHtml(frame)}</div>
${applyBrandColor(frame.content, brandColor)}
</td></tr>
</table>
${footerHtml(frame)}
</div>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}
