import type { LocaleCode } from './types';

const ratingTitles: Record<LocaleCode, string> = {
  en: 'Product rating',
  de: 'Produktbewertung',
  fr: 'Note du produit',
  nl: 'Productbeoordeling',
  es: 'Valoración del producto',
  it: 'Valutazione del prodotto',
  ja: '製品評価',
  'pt-BR': 'Avaliação do produto',
  zh: '产品评分',
};

function excerpt(message: string): string {
  const characters = Array.from(message.replace(/\s+/gu, ' ').trim());
  if (characters.length <= 80) return characters.join('');
  const head = characters.slice(0, 79).join('');
  const boundary = characters[79] === ' ' ? head.length : head.lastIndexOf(' ');
  return (boundary > 0 ? head.slice(0, boundary) : head).trimEnd() + '…';
}

export function submissionTitle(
  preset: string,
  {
    title,
    description,
    rating,
    reporterLocale = 'en',
  }: {
    title?: string;
    description?: string;
    rating?: number;
    reporterLocale?: LocaleCode;
  }
): string {
  const explicit = title?.trim();
  if (explicit) return explicit;
  const summary = excerpt(description ?? '');
  if (preset === 'feedback') return summary;
  if (preset !== 'rating' || rating === undefined) return '';
  const score = rating + '/5';
  return summary ? score + ' — ' + summary : ratingTitles[reporterLocale] + ' — ' + score;
}
