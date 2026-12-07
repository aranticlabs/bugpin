import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import {
  liveAnnotationSession,
  type PersistedLiveAnnotationPass,
} from '../../src/storage/live-annotation-session';
import { installDom } from '../helpers/dom';

let restoreDom: (() => void) | null = null;

const pass: PersistedLiveAnnotationPass = {
  url: 'https://example.com/checkout?order=42',
  scrollX: 0,
  scrollY: 320,
  mode: 'interact',
  touchTool: 'box',
  marks: [
    {
      rect: { left: 10, top: 20, width: 100, height: 40 },
      note: 'Wrong total',
      element: { selector: '[data-testid="total"]', tag: 'span', text: '$12' },
    },
    { rect: { left: 200, top: 300, width: 50, height: 50 } },
  ],
};

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

describe('liveAnnotationSession', () => {
  it('keeps one pass per API key in sessionStorage', () => {
    liveAnnotationSession.save('proj_a', pass);

    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).not.toBeNull();
    expect(liveAnnotationSession.load('proj_a')).toEqual(pass);
    expect(liveAnnotationSession.load('proj_b')).toBeNull();

    liveAnnotationSession.clear('proj_a');
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
  });

  it('never stores element references', () => {
    const target = document.createElement('span');
    liveAnnotationSession.save('proj_a', {
      ...pass,
      marks: [{ ...pass.marks[0], target } as PersistedLiveAnnotationPass['marks'][number]],
    });

    const raw = window.sessionStorage.getItem('bugpin-live-annotation-proj_a') ?? '';
    expect(raw).not.toContain('target');
  });

  it('ignores and clears an entry it cannot read', () => {
    window.sessionStorage.setItem('bugpin-live-annotation-proj_a', '{not json');
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).toBeNull();

    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, marks: [{ rect: { left: 'x' } }] })
    );
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).toBeNull();
  });

  it('applies the pass limits to a stored entry', () => {
    const marks = Array.from({ length: PAGE_MARK_LIMITS.maxMarksPerPass + 3 }, () => ({
      rect: { left: 0, top: 0, width: 1, height: 1 },
      note: 'n'.repeat(PAGE_MARK_LIMITS.maxNoteLength + 20),
    }));
    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, marks })
    );

    const loaded = liveAnnotationSession.load('proj_a');
    expect(loaded?.marks).toHaveLength(PAGE_MARK_LIMITS.maxMarksPerPass);
    expect(loaded?.marks[0].note).toHaveLength(PAGE_MARK_LIMITS.maxNoteLength);
  });

  it('stops reading marks at the pass cap, so entries past it cost nothing', () => {
    const marks: unknown[] = Array.from({ length: PAGE_MARK_LIMITS.maxMarksPerPass }, () => ({
      rect: { left: 0, top: 0, width: 1, height: 1 },
    }));
    // Past the cap, even an unreadable mark does not reject the pass.
    marks.push({ rect: 'broken' }, ...Array.from({ length: 5000 }, () => ({ rect: null })));
    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, marks })
    );

    expect(liveAnnotationSession.load('proj_a')?.marks).toHaveLength(
      PAGE_MARK_LIMITS.maxMarksPerPass
    );
  });

  it('refuses and clears an unreasonably large entry before parsing it', () => {
    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, url: `https://example.com/${'a'.repeat(300 * 1024)}` })
    );

    expect(liveAnnotationSession.load('proj_a')).toBeNull();
    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).toBeNull();
  });

  describe('stored element metadata', () => {
    const rect = { left: 10, top: 20, width: 100, height: 40 };

    function loadElement(element: unknown) {
      window.sessionStorage.setItem(
        'bugpin-live-annotation-proj_a',
        JSON.stringify({ ...pass, marks: [{ rect, note: 'kept', element }] })
      );
      const loaded = liveAnnotationSession.load('proj_a');
      expect(loaded?.marks).toHaveLength(1);
      expect(loaded?.marks[0].rect).toEqual(rect);
      expect(loaded?.marks[0].note).toBe('kept');
      return loaded?.marks[0].element;
    }

    it('keeps a valid element', () => {
      const element = {
        selector: '#total',
        shadowHostSelectors: ['app-shell', 'cart-panel'],
        tag: 'span',
        text: 'Total',
        testAttribute: { name: 'data-testid', value: 'total' },
      };
      expect(loadElement(element)).toEqual(element);
    });

    it('redacts every stored string again', () => {
      const loaded = loadElement({
        selector: '[title="jane@example.com"]',
        shadowHostSelectors: ['[data-user="jane@example.com"]'],
        tag: 'span',
        text: 'Mail jane@example.com',
        testAttribute: { name: 'data-testid', value: 'jane@example.com' },
      });

      expect(JSON.stringify(loaded)).not.toContain('jane@example.com');
      expect(loaded?.selector).toBe('[title="[bugpin:redacted-email]"]');
      expect(loaded?.shadowHostSelectors).toEqual(['[data-user="[bugpin:redacted-email]"]']);
      expect(loaded?.text).toBe('Mail [bugpin:redacted-email]');
      expect(loaded?.testAttribute?.value).toBe('[bugpin:redacted-email]');
    });

    const hostile: Array<[string, unknown]> = [
      ['a non-object', 'span'],
      ['an empty selector', { selector: '', tag: 'span' }],
      [
        'a selector over its limit',
        { selector: 'a'.repeat(PAGE_MARK_LIMITS.maxSelectorLength + 1), tag: 'span' },
      ],
      ['a missing tag', { selector: '#a' }],
      ['an empty tag', { selector: '#a', tag: '' }],
      [
        'a tag over its limit',
        { selector: '#a', tag: 't'.repeat(PAGE_MARK_LIMITS.maxTagLength + 1) },
      ],
      ['shadow hosts that are not a list', { selector: '#a', tag: 'a', shadowHostSelectors: 'x' }],
      [
        'too many shadow hosts',
        {
          selector: '#a',
          tag: 'a',
          shadowHostSelectors: Array.from(
            { length: PAGE_MARK_LIMITS.maxShadowHostSelectors + 1 },
            () => 'x-host'
          ),
        },
      ],
      [
        'a shadow host over its limit',
        {
          selector: '#a',
          tag: 'a',
          shadowHostSelectors: ['h'.repeat(PAGE_MARK_LIMITS.maxShadowHostSelectorLength + 1)],
        },
      ],
      ['an empty shadow host', { selector: '#a', tag: 'a', shadowHostSelectors: [''] }],
      ['a shadow host that is not text', { selector: '#a', tag: 'a', shadowHostSelectors: [7] }],
      ['text that is not a string', { selector: '#a', tag: 'a', text: { toString: 'x' } }],
      [
        'a test attribute that is not data-*',
        { selector: '#a', tag: 'a', testAttribute: { name: 'onclick', value: 'x' } },
      ],
      [
        'a test attribute name over its limit',
        {
          selector: '#a',
          tag: 'a',
          testAttribute: {
            name: `data-${'n'.repeat(PAGE_MARK_LIMITS.maxAttributeNameLength)}`,
            value: 'x',
          },
        },
      ],
      [
        'a test attribute without a value',
        { selector: '#a', tag: 'a', testAttribute: { name: 'data-testid' } },
      ],
    ];

    it('cuts text that outgrows its limit and keeps the selector', () => {
      // Within the limit when stored, longer once the 14-digit run is redacted on load.
      const text = `${'a'.repeat(185)} 00000000000000`;
      expect(text.length).toBeLessThanOrEqual(PAGE_MARK_LIMITS.maxTextLength);
      const loaded = loadElement({ selector: '#total', tag: 'span', text });

      expect(loaded?.selector).toBe('#total');
      expect(loaded?.text).toHaveLength(PAGE_MARK_LIMITS.maxTextLength);
      expect(loaded?.text).not.toContain('00000000000000');
    });

    it('drops only a test attribute whose value outgrows its limit', () => {
      const loaded = loadElement({
        selector: '#total',
        tag: 'span',
        text: 'Total',
        testAttribute: {
          // Within the limit as stored: redacting the card number makes it longer than that.
          name: 'data-testid',
          value: `${'v'.repeat(PAGE_MARK_LIMITS.maxAttributeValueLength - 14)}-4222222222222`,
        },
      });

      expect(loaded).toEqual({ selector: '#total', tag: 'span', text: 'Total' });
    });

    for (const [name, element] of hostile) {
      it(`keeps the mark as a region box for ${name}`, () => {
        expect(loadElement(element)).toBeUndefined();
      });
    }
  });

  describe('storage that throws', () => {
    function throwingStorage() {
      const fail = () => {
        throw new Error('SecurityError');
      };
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        value: { getItem: fail, setItem: fail, removeItem: fail },
      });
    }

    it('loads nothing and never throws when every call fails', () => {
      throwingStorage();
      const warn = console.warn;
      console.warn = () => undefined;
      try {
        expect(() => liveAnnotationSession.save('proj_a', pass)).not.toThrow();
        expect(liveAnnotationSession.load('proj_a')).toBeNull();
        expect(() => liveAnnotationSession.clear('proj_a')).not.toThrow();
      } finally {
        console.warn = warn;
      }
    });

    it('loads nothing when reading sessionStorage itself throws', () => {
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get() {
          throw new Error('SecurityError');
        },
      });

      expect(liveAnnotationSession.load('proj_a')).toBeNull();
      expect(() => liveAnnotationSession.save('proj_a', pass)).not.toThrow();
      expect(() => liveAnnotationSession.clear('proj_a')).not.toThrow();
    });
  });
});
