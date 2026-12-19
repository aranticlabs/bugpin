import type { WorkflowColor } from './item-primitives';
import type { LocaleCode } from './types';

export const CATEGORY_PRESETS = [
  'bug-report',
  'feature-request',
  'feedback',
  'rating',
  'custom',
] as const;
export const CATEGORY_FIELDS = [
  'title',
  'description',
  'priority',
  'media',
  'name',
  'email',
  'rating',
] as const;
export const CATEGORY_ICONS = [
  'bug',
  'lightbulb',
  'message',
  'star',
  'question',
  'heart',
  'flag',
  'tag',
] as const;
export type CategoryPreset = (typeof CATEGORY_PRESETS)[number];
export type CategoryField = (typeof CATEGORY_FIELDS)[number];
export type CategoryFieldRule = 'hidden' | 'optional' | 'required';
export type CategoryDestination = 'reports' | 'feedback';

export interface CategoryItem {
  id: string;
  label: string;
  description: string;
  icon: (typeof CATEGORY_ICONS)[number];
  color: WorkflowColor;
  public: boolean;
  archived?: boolean;
  preset: CategoryPreset;
  destination: CategoryDestination;
  diagnostics: boolean;
  fields: Record<CategoryField, CategoryFieldRule>;
  translations?: Partial<
    Record<Exclude<LocaleCode, 'en'>, { label?: string; description?: string }>
  >;
}

export interface CategorySettings {
  categories: CategoryItem[];
  defaultCategoryId: string;
}

export function categoryForm(preset: CategoryPreset): Pick<CategoryItem, 'fields' | 'diagnostics'> {
  const rating = preset === 'rating';
  const feedback = preset === 'feedback';
  return {
    diagnostics: preset === 'bug-report',
    fields: {
      title: feedback || rating ? 'hidden' : 'required',
      description: feedback ? 'required' : 'optional',
      priority: preset === 'bug-report' || preset === 'custom' ? 'optional' : 'hidden',
      media: rating ? 'hidden' : 'optional',
      name: rating ? 'hidden' : 'optional',
      email: 'optional',
      rating: rating ? 'required' : feedback ? 'optional' : 'hidden',
    },
  };
}

type BuiltinId = 'bug-report' | 'feature-request' | 'feedback' | 'rating' | 'question';
type Copy = Record<LocaleCode, [string, string]>;
const copy: Record<BuiltinId, Copy> = {
  'bug-report': {
    en: ['Bug Report', 'Tell us what went wrong.'],
    de: ['Fehlerbericht', 'Beschreibe, was schiefgelaufen ist.'],
    fr: ['Signaler un bug', 'Décrivez le problème rencontré.'],
    nl: ['Bug melden', 'Vertel ons wat er misging.'],
    es: ['Informar de un error', 'Cuéntanos qué salió mal.'],
    it: ['Segnala un errore', 'Descrivi cosa è andato storto.'],
    ja: ['不具合の報告', '発生した問題をお知らせください。'],
    'pt-BR': ['Relatar um erro', 'Conte o que deu errado.'],
    zh: ['报告错误', '请告诉我们遇到了什么问题。'],
  },
  'feature-request': {
    en: ['Feature Request', 'Suggest a new feature or improvement.'],
    de: ['Funktionswunsch', 'Schlage eine neue Funktion oder Verbesserung vor.'],
    fr: ['Demande de fonctionnalité', 'Proposez une fonctionnalité ou une amélioration.'],
    nl: ['Functie aanvragen', 'Stel een nieuwe functie of verbetering voor.'],
    es: ['Solicitar una función', 'Sugiere una nueva función o mejora.'],
    it: ['Richiedi una funzionalità', 'Suggerisci una nuova funzionalità o un miglioramento.'],
    ja: ['機能のリクエスト', '新機能や改善案をお聞かせください。'],
    'pt-BR': ['Solicitar um recurso', 'Sugira um novo recurso ou uma melhoria.'],
    zh: ['功能建议', '提出新功能或改进建议。'],
  },
  feedback: {
    en: ['General Feedback', 'Share your thoughts about the product.'],
    de: ['Allgemeines Feedback', 'Teile uns deine Meinung zum Produkt mit.'],
    fr: ['Avis général', 'Partagez votre avis sur le produit.'],
    nl: ['Algemene feedback', 'Vertel ons wat je van het product vindt.'],
    es: ['Comentarios generales', 'Comparte tu opinión sobre el producto.'],
    it: ['Feedback generale', 'Condividi la tua opinione sul prodotto.'],
    ja: ['ご意見・ご感想', '製品についてのご意見をお聞かせください。'],
    'pt-BR': ['Feedback geral', 'Compartilhe sua opinião sobre o produto.'],
    zh: ['一般反馈', '分享您对产品的看法。'],
  },
  rating: {
    en: ['Product Rating', 'Rate your experience from one to five stars.'],
    de: ['Produktbewertung', 'Bewerte deine Erfahrung mit einem bis fünf Sternen.'],
    fr: ['Évaluation du produit', 'Donnez une à cinq étoiles à votre expérience.'],
    nl: ['Productbeoordeling', 'Geef je ervaring één tot vijf sterren.'],
    es: ['Valoración del producto', 'Valora tu experiencia con una a cinco estrellas.'],
    it: ['Valutazione del prodotto', 'Valuta la tua esperienza da una a cinque stelle.'],
    ja: ['製品の評価', '使用感を星1〜5個で評価してください。'],
    'pt-BR': ['Avaliação do produto', 'Avalie sua experiência de uma a cinco estrelas.'],
    zh: ['产品评分', '请用一到五星评价您的体验。'],
  },
  question: {
    en: ['Question', 'Ask us about the product.'],
    de: ['Frage', 'Stelle uns eine Frage zum Produkt.'],
    fr: ['Question', 'Posez une question sur le produit.'],
    nl: ['Vraag', 'Stel een vraag over het product.'],
    es: ['Pregunta', 'Haznos una pregunta sobre el producto.'],
    it: ['Domanda', 'Facci una domanda sul prodotto.'],
    ja: ['質問', '製品についてご質問ください。'],
    'pt-BR': ['Pergunta', 'Faça uma pergunta sobre o produto.'],
    zh: ['提问', '询问有关产品的问题。'],
  },
};

function builtin(id: BuiltinId, icon: CategoryItem['icon'], color: WorkflowColor): CategoryItem {
  const preset = id === 'question' ? 'custom' : id;
  const [label, description] = copy[id].en;
  return {
    id,
    label,
    description,
    color,
    icon,
    public: id === 'bug-report',
    preset,
    destination: preset === 'feedback' || preset === 'rating' ? 'feedback' : 'reports',
    ...categoryForm(preset),
  };
}

export function defaultCategorySettings(): CategorySettings {
  return {
    defaultCategoryId: 'bug-report',
    categories: [
      builtin('bug-report', 'bug', 'red'),
      builtin('feature-request', 'lightbulb', 'violet'),
      builtin('feedback', 'message', 'sky'),
      builtin('rating', 'star', 'amber'),
      builtin('question', 'question', 'emerald'),
    ],
  };
}

export function localizeCategory(category: CategoryItem, locale: LocaleCode): CategoryItem {
  if (locale === 'en') return category;
  const overrides = category.translations?.[locale];
  const builtinCopy = Object.prototype.hasOwnProperty.call(copy, category.id)
    ? copy[category.id as BuiltinId]
    : undefined;
  return {
    ...category,
    label:
      overrides?.label ||
      (builtinCopy && category.label === builtinCopy.en[0]
        ? builtinCopy[locale][0]
        : category.label),
    description:
      overrides?.description ||
      (builtinCopy && category.description === builtinCopy.en[1]
        ? builtinCopy[locale][1]
        : category.description),
  };
}

export function publicCategories(
  settings: CategorySettings = defaultCategorySettings()
): CategoryItem[] {
  return settings.categories
    .filter((item) => item.public && !item.archived)
    .sort(
      (a, b) =>
        Number(b.id === settings.defaultCategoryId) - Number(a.id === settings.defaultCategoryId)
    );
}
