import type { LocaleCode } from '@shared/types';
import type { WidgetCatalog } from './catalog.js';
import en from './locales/en.js';
import de from './locales/de.js';
import fr from './locales/fr.js';
import nl from './locales/nl.js';
import es from './locales/es.js';
import it from './locales/it.js';
import ja from './locales/ja.js';
import ptBR from './locales/pt-BR.js';
import zh from './locales/zh.js';

const catalogs: Record<LocaleCode, WidgetCatalog> = {
  en,
  de,
  fr,
  nl,
  es,
  it,
  ja,
  'pt-BR': ptBR,
  zh,
};

export default catalogs;
