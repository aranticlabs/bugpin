/*
 * A default template is the content of an email: the server places it inside the frame, whose
 * stylesheet defines the classes used here.
 */

export interface ReporterConfirmationCopy {
  headerTitle: string;
  intro: string;
  labelStatus: string;
  labelPriority: string;
  labelSubmitted: string;
  outro: string;
}

export interface ReporterStatusChangeCopy {
  headerTitle: string;
  intro: string;
}

export interface ReporterPriorityChangeCopy {
  headerTitle: string;
  intro: string;
}

export interface ReporterMessageCopy {
  headerTitle: string;
  intro: string;
}

export interface ReporterAssignmentCopy {
  headerTitle: string;
  introWithPrevious: string;
  introWithoutPrevious: string;
  labelProject: string;
  labelReport: string;
  labelStatus: string;
  ctaViewReport: string;
}

/** Centered headline at the top of the card, with an optional context line below it */
export function titleBlock(headline: string, context?: { text: string; display: string }): string {
  const line = context ? `\n  <p style="display: ${context.display};">${context.text}</p>` : '';
  return `<div class="title">
  <h1>${headline}</h1>${line}
</div>`;
}

export function actionBlock(href: string, label: string, display?: string): string {
  const style = display ? ` style="display: ${display};"` : '';
  return `<p class="actions"${style}><a class="button" href="${href}">${label}</a></p>`;
}

/** Labelled rows; each is a two cell table because Outlook ignores flex layouts */
export function detailRows(rows: readonly [label: string, value: string][]): string {
  return `<div class="meta">
${rows
  .map(
    ([label, value]) =>
      `  <table class="meta-row" role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="label">${label}</td><td align="right">${value}</td></tr></table>`
  )
  .join('\n')}
</div>`;
}

export function changeBlock(from: string, to: string): string {
  return `<div class="change">${from}<span class="arrow">&rarr;</span>${to}</div>`;
}

const SUBJECT = '<h2 class="subject">{{report.title}}</h2>';

const reporterAction = (href: string) =>
  actionBlock(href, '{{reporter.actionLabel}}', '{{reporter.portalDisplay}}');

export function reporterConfirmationHtml(copy: ReporterConfirmationCopy): string {
  return [
    titleBlock(copy.headerTitle),
    `<p class="lead">${copy.intro}</p>`,
    SUBJECT,
    '<p class="lead">{{report.description}}</p>',
    detailRows([
      [copy.labelStatus, '{{report.statusMark}}'],
      [copy.labelPriority, '{{report.priorityMark}}'],
      [copy.labelSubmitted, '{{report.createdAt}}'],
    ]),
    `<p class="note">${copy.outro}</p>`,
    reporterAction('{{reporter.loginUrl}}'),
  ].join('\n');
}

export function reporterStatusChangeHtml(copy: ReporterStatusChangeCopy): string {
  return [
    titleBlock(copy.headerTitle),
    SUBJECT,
    `<p class="lead">${copy.intro}</p>`,
    changeBlock('{{oldStatusMark}}', '{{newStatusMark}}'),
    reporterAction('{{reporter.updateUrl}}'),
  ].join('\n');
}

export function reporterPriorityChangeHtml(copy: ReporterPriorityChangeCopy): string {
  return [
    titleBlock(copy.headerTitle),
    SUBJECT,
    `<p class="lead">${copy.intro}</p>`,
    changeBlock('{{oldPriorityMark}}', '{{newPriorityMark}}'),
    reporterAction('{{reporter.updateUrl}}'),
  ].join('\n');
}

export function reporterAssignmentHtml(copy: ReporterAssignmentCopy): string {
  return [
    titleBlock(copy.headerTitle),
    SUBJECT,
    `<p class="lead" style="display: {{previousAssigneeDisplay}};">${copy.introWithPrevious}</p>`,
    `<p class="lead" style="display: {{noPreviousAssigneeDisplay}};">${copy.introWithoutPrevious}</p>`,
    detailRows([
      [copy.labelProject, '{{project.name}}'],
      [copy.labelReport, '{{report.title}}'],
      [copy.labelStatus, '{{report.statusMark}}'],
    ]),
    reporterAction('{{reporter.updateUrl}}'),
  ].join('\n');
}

export function reporterMessageHtml(copy: ReporterMessageCopy): string {
  return [
    titleBlock(copy.headerTitle),
    SUBJECT,
    `<p class="lead">${copy.intro}</p>`,
    `<div class="message">
  <p>{{message}}</p>
  <div class="files" style="display: {{messageFilesDisplay}};">{{messageFiles}}</div>
</div>`,
    '<p class="note" style="display: {{messageFilesDisplay}};">{{messageFilesHint}}</p>',
    reporterAction('{{reporter.updateUrl}}'),
  ].join('\n');
}

export function reporterLoginHtml(copy: {
  login: string;
  loginIntro: string;
  loginExpiry: string;
}): string {
  return [
    titleBlock(copy.login),
    `<p class="lead">${copy.loginIntro}</p>`,
    actionBlock('{{reporter.loginUrl}}', copy.login),
    `<p class="note">${copy.loginExpiry}</p>`,
  ].join('\n');
}
