import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { __resetI18nForTests, getLocale, setLocale, subscribe, t } from '../../src/i18n/index';
import en from '../../src/i18n/locales/en';
import de from '../../src/i18n/locales/de';
import es from '../../src/i18n/locales/es';
import fr from '../../src/i18n/locales/fr';
import italian from '../../src/i18n/locales/it';
import ja from '../../src/i18n/locales/ja';
import nl from '../../src/i18n/locales/nl';
import ptBR from '../../src/i18n/locales/pt-BR';
import zh from '../../src/i18n/locales/zh';

describe('widget i18n runtime', () => {
  beforeEach(() => {
    __resetI18nForTests();
  });

  afterEach(() => {
    __resetI18nForTests();
  });

  describe('t()', () => {
    it('defines every recording and upload key in all locales', () => {
      const keys = Object.keys(en).filter(
        (key) =>
          key.startsWith('recording.') ||
          key.startsWith('screenCapture.recording.') ||
          key.startsWith('submit.') ||
          key.startsWith('dialog.tabs.recording') ||
          key === 'screenCapture.confirmRecording' ||
          key === 'screenshot.helperText'
      );

      for (const catalog of [de, es, fr, italian, ja, nl, ptBR, zh]) {
        for (const key of keys) {
          const translated = (catalog as Record<string, string>)[key];
          expect(translated).toBeTruthy();
          expect(translated?.match(/\{\w+\}/g)?.sort() ?? []).toEqual(
            (en as Record<string, string>)[key]?.match(/\{\w+\}/g)?.sort() ?? []
          );
        }
      }
    });

    it('translates every Live annotation string in all locales', () => {
      const keys = Object.keys(en).filter(
        (key) => key.startsWith('liveAnnotation.') || key === 'dialog.tabs.liveAnnotation'
      );
      // Words that are the same in English and the locale, not English placeholders
      const sameWord: Record<string, string[]> = {
        de: ['liveAnnotation.bar.element'],
        nl: ['liveAnnotation.bar.element'],
      };
      const catalogs = { de, es, fr, it: italian, ja, nl, 'pt-BR': ptBR, zh };

      for (const [locale, catalog] of Object.entries(catalogs)) {
        const entries = catalog as Record<string, string>;
        for (const key of keys) {
          const english = (en as Record<string, string>)[key];
          expect(entries[key]).toBeTruthy();
          expect(entries[key]?.match(/\{\w+\}/g)?.sort() ?? []).toEqual(
            english.match(/\{\w+\}/g)?.sort() ?? []
          );
          if (!sameWord[locale]?.includes(key)) {
            expect({ locale, key, value: entries[key] }).not.toEqual({
              locale,
              key,
              value: english,
            });
          }
        }
        // One term for the feature per locale: the tab and the marking bar share it.
        expect(entries['liveAnnotation.bar.label']).toBe(entries['dialog.tabs.liveAnnotation']);
      }
    });

    it('returns the active locale entry when present', () => {
      setLocale('en');
      expect(t('tooltip.launcher')).toBe('Found a bug?');
      expect(t('dialog.title')).toBe('Report a Bug');
      expect(t('aria.close')).toBe('Close');
    });

    it('returns the active locale entry for a non-English active locale', () => {
      setLocale('de');
      expect(t('tooltip.launcher')).toBe('Bug gefunden?');
      setLocale('fr');
      expect(t('tooltip.launcher')).toBe('Vous avez trouvé un bug ?');
    });

    it('returns the Brazilian Portuguese entry for pt-BR', () => {
      setLocale('pt-BR');
      expect(t('dialog.title')).toBe('Relatar um problema');
      expect(t('aria.close')).toBe('Fechar');
    });

    it('returns the key itself when no entry exists in either locale', () => {
      // Casting through unknown to bypass the closed key union for this negative test.
      expect((t as unknown as (k: string) => string)('totally.missing.key')).toBe(
        'totally.missing.key'
      );
    });

    it('interpolates {var} placeholders from vars', () => {
      expect(t('annotation.toolbar.strokeWidth', { width: 4 })).toBe('4px');
    });

    it('coerces numeric vars to strings', () => {
      expect(t('annotation.toolbar.strokeWidth', { width: 8 })).toBe('8px');
    });

    it('leaves unknown placeholders intact', () => {
      expect(t('annotation.toolbar.strokeWidth')).toBe('{width}px');
    });

    it('interpolates the missing-key fallback string with vars', () => {
      const tLoose = t as unknown as (k: string, vars?: Record<string, string | number>) => string;
      expect(tLoose('unknown {name}', { name: 'Ada' })).toBe('unknown Ada');
    });
  });

  describe('getLocale / setLocale', () => {
    it('starts at en and updates on setLocale', () => {
      expect(getLocale()).toBe('en');
      setLocale('fr');
      expect(getLocale()).toBe('fr');
    });

    it('is a no-op when the locale is unchanged', () => {
      let calls = 0;
      subscribe(() => {
        calls += 1;
      });
      setLocale('en');
      expect(calls).toBe(0);
    });
  });

  describe('subscribe()', () => {
    it('notifies listeners on setLocale changes', () => {
      const seen: string[] = [];
      subscribe((locale) => {
        seen.push(locale);
      });
      setLocale('de');
      setLocale('fr');
      expect(seen).toEqual(['de', 'fr']);
    });

    it('returns an unsubscribe function', () => {
      const seen: string[] = [];
      const unsubscribe = subscribe((locale) => {
        seen.push(locale);
      });
      setLocale('de');
      unsubscribe();
      setLocale('fr');
      expect(seen).toEqual(['de']);
    });
  });
});
