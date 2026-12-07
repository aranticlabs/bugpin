import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { navigationTarget } from '../../src/lib/live-annotation-dom';
import { installDom } from '../helpers/dom';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

let restoreDom: (() => void) | null = null;

beforeEach(() => {
  restoreDom = installDom('https://shop.example.com/checkout');
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

function clickTarget(origin: Element): string | null {
  let target: string | null = null;
  window.addEventListener('click', (event) => {
    target = navigationTarget(event);
  });
  origin.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  return target;
}

function svgLink(setHref: (link: Element) => void): Element {
  const svg = document.body.appendChild(document.createElementNS(SVG_NAMESPACE, 'svg'));
  const link = svg.appendChild(document.createElementNS(SVG_NAMESPACE, 'a'));
  setHref(link);
  return link.appendChild(document.createElementNS(SVG_NAMESPACE, 'text'));
}

describe('navigationTarget', () => {
  it('resolves an HTML link against the page', () => {
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    expect(clickTarget(link)).toBe('https://shop.example.com/orders');
  });

  it('reads the href attribute of an SVG link', () => {
    const text = svgLink((link) => link.setAttribute('href', '/orders'));
    expect(clickTarget(text)).toBe('https://shop.example.com/orders');
  });

  it('reads xlink:href of an SVG link', () => {
    const text = svgLink((link) => link.setAttributeNS(XLINK_NAMESPACE, 'xlink:href', '/account'));
    expect(clickTarget(text)).toBe('https://shop.example.com/account');
  });

  it('ignores an SVG link to the current page', () => {
    const text = svgLink((link) => link.setAttribute('href', '/checkout'));
    expect(clickTarget(text)).toBeNull();
  });
});
