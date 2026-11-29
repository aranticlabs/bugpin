import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installDom } from '../helpers/dom';
import { copiedStyleProperties, recordCustomProperties } from '../../src/capture/clone-styles';

let restoreDom: () => void;

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => restoreDom());

/** jsdom does not inherit or list custom properties, so the computed styles are described. */
function setComputed(styles: Map<Element, Record<string, string>>): void {
  window.getComputedStyle = ((element: Element) => {
    const declared = styles.get(element) ?? {};
    return Object.assign(Object.keys(declared), {
      getPropertyValue: (name: string) => declared[name] ?? '',
    });
  }) as unknown as typeof window.getComputedStyle;
}

describe('copiedStyleProperties', () => {
  it('leaves out custom properties and copies the font size under another name', () => {
    setComputed(
      new Map([[document.documentElement, { color: 'red', '--brand': 'red', 'font-size': '14px' }]])
    );

    expect(copiedStyleProperties()).toEqual(['color', 'Font-Size']);
  });
});

describe('recordCustomProperties', () => {
  it('sets the custom properties of the root and the body once', () => {
    setComputed(
      new Map<Element, Record<string, string>>([
        [document.documentElement, { '--brand': 'red', '--gap': '4px', color: 'red' }],
        [document.body, { '--brand': 'blue', '--gap': '4px' }],
      ])
    );
    const clone = document.createElement('html');
    clone.appendChild(document.createElement('body'));
    const cloneBody = clone.firstElementChild as HTMLElement;

    recordCustomProperties(document.documentElement).apply(clone);

    expect(clone.getAttribute('style')).toBe('--brand: red; --gap: 4px;');
    // The body only needs what differs from what it inherits.
    expect(cloneBody.getAttribute('style')).toBe('--brand: blue;');
  });

  describe('inline SVG', () => {
    const SVG = 'http://www.w3.org/2000/svg';

    /** A live SVG root inside a themed section, and the clone html-to-image builds for it. */
    function setup(cloneSvgCount = 1) {
      const live = document.createElementNS(SVG, 'svg');
      document.body.appendChild(live);
      setComputed(
        new Map<Element, Record<string, string>>([
          [document.documentElement, { '--icon': 'black', '--gap': '4px' }],
          [document.body, { '--icon': 'black', '--gap': '4px' }],
          [live, { '--icon': 'red', '--gap': '4px' }],
        ])
      );
      const clone = document.createElement('html');
      const cloneBody = clone.appendChild(document.createElement('body'));
      const svgs = Array.from({ length: cloneSvgCount }, () =>
        cloneBody.appendChild(document.createElementNS(SVG, 'svg'))
      );
      // SVG content is copied as it is, including nested SVG roots.
      const nested = svgs[0].appendChild(document.createElementNS(SVG, 'svg'));
      return { live, clone, svgs, nested };
    }

    it('gives each SVG root the values it overrides', () => {
      const { live, clone, svgs, nested } = setup();
      const recorder = recordCustomProperties(document.documentElement);

      expect(recorder.observe(() => true)(live as unknown as HTMLElement)).toBe(true);
      recorder.apply(clone);

      expect(svgs[0].getAttribute('style')).toBe('--icon: red;');
      expect(nested.getAttribute('style')).toBeNull();
    });

    it('leaves SVG roots unchanged when they cannot be matched', () => {
      const { live, clone, svgs } = setup(2);
      const recorder = recordCustomProperties(document.documentElement);

      recorder.observe(() => true)(live as unknown as HTMLElement);
      recorder.apply(clone);

      expect(svgs.map((svg) => svg.getAttribute('style'))).toEqual([null, null]);
    });

    it('does not measure SVG that is not cloned', () => {
      const { live, clone, svgs } = setup();
      const recorder = recordCustomProperties(document.documentElement);

      expect(recorder.observe(() => false)(live as unknown as HTMLElement)).toBe(false);
      recorder.apply(clone);

      expect(svgs[0].getAttribute('style')).toBeNull();
    });
  });
});
