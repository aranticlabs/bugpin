import type { LocaleCode, TeamTemplateDefaults } from '@shared/types';
import { actionBlock, titleBlock } from '../styles.js';

const copy: Record<LocaleCode, { title: string; intro: string; action: string }> = {
  en: {
    title: 'New reporter activity',
    intro: 'A reporter replied or submitted a report in {{project.name}}.',
    action: 'View in the Admin Console',
  },
  de: {
    title: 'Neue Reporter-Aktivität',
    intro: 'Ein Reporter hat in {{project.name}} geantwortet oder eine Meldung eingereicht.',
    action: 'In der Admin Console ansehen',
  },
  es: {
    title: 'Nueva actividad del informante',
    intro: 'Un informante respondió o envió un informe en {{project.name}}.',
    action: 'Ver en la Admin Console',
  },
  fr: {
    title: 'Nouvelle activité du rapporteur',
    intro: 'Un rapporteur a répondu ou envoyé un signalement dans {{project.name}}.',
    action: 'Voir dans la Admin Console',
  },
  it: {
    title: 'Nuova attività del segnalatore',
    intro: 'Un segnalatore ha risposto o inviato una segnalazione in {{project.name}}.',
    action: 'Apri nella Admin Console',
  },
  ja: {
    title: '報告者の新しいアクティビティ',
    intro: '報告者が {{project.name}} で返信または報告を送信しました。',
    action: 'Admin Consoleで表示',
  },
  nl: {
    title: 'Nieuwe activiteit van de melder',
    intro: 'Een melder heeft geantwoord of een melding ingediend in {{project.name}}.',
    action: 'Bekijken in de Admin Console',
  },
  'pt-BR': {
    title: 'Nova atividade em um relato',
    intro: 'Um relator respondeu ou enviou um relato em {{project.name}}.',
    action: 'Ver no Admin Console',
  },
  zh: {
    title: '报告者的新动态',
    intro: '报告者在 {{project.name}} 中回复或提交了报告。',
    action: '在Admin Console中查看',
  },
};

function template(locale: LocaleCode) {
  const text = copy[locale];
  return {
    subject: `${text.title}: {{report.title}}`,
    html: [
      titleBlock(text.title, { text: '{{project.name}}', display: '{{project.contextDisplay}}' }),
      '<h2 class="subject">{{report.title}}</h2>',
      `<p class="lead">${text.intro}</p>`,
      actionBlock('{{report.url}}', text.action),
    ].join('\n'),
  };
}

export const reporterActivity: TeamTemplateDefaults = {
  en: template('en'),
  de: template('de'),
  es: template('es'),
  fr: template('fr'),
  it: template('it'),
  ja: template('ja'),
  nl: template('nl'),
  'pt-BR': template('pt-BR'),
  zh: template('zh'),
};
