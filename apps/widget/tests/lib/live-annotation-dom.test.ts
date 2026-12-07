import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { hasHostModal, navigationTarget } from '../../src/lib/live-annotation-dom';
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

  it('follows the target of <base> for a link without its own', () => {
    const base = document.head.appendChild(document.createElement('base'));
    base.setAttribute('target', '_blank');
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    expect(clickTarget(link)).toBeNull();

    link.setAttribute('target', '_self');
    expect(clickTarget(link)).toBe('https://shop.example.com/orders');

    // SVG links have no <base target> fallback and open in the page.
    const svgText = svgLink((svgAnchor) => svgAnchor.setAttribute('href', '/account'));
    expect(clickTarget(svgText)).toBe('https://shop.example.com/account');

    // HTML takes an element's own target attribute even when empty, and an empty target opens
    // in the current page; <base target> applies only without the attribute.
    link.setAttribute('target', '');
    expect(clickTarget(link)).toBe('https://shop.example.com/orders');
  });
});

describe('hasHostModal', () => {
  /** jsdom has no modal dialogs, so a root reports one through its querySelector. */
  function withModal(root: Document | ShadowRoot, dialog: Element) {
    const querySelectorAll = root.querySelectorAll.bind(root);
    root.querySelectorAll = ((selector: string) =>
      selector === 'dialog:modal'
        ? [dialog]
        : querySelectorAll(selector)) as typeof root.querySelectorAll;
  }

  it('finds a modal dialog in an open shadow root of the page', () => {
    const host = document.body.appendChild(document.createElement('app-shell'));
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = shadow.appendChild(document.createElement('nested-panel'));
    const nested = inner.attachShadow({ mode: 'open' });
    expect(hasHostModal()).toBe(false);

    withModal(nested, nested.appendChild(document.createElement('dialog')));
    expect(hasHostModal()).toBe(true);
  });

  it('never counts a dialog of the widget in the light DOM', () => {
    const widget = document.body.appendChild(document.createElement('div'));
    widget.setAttribute('data-bugpin-exclude', 'true');
    const own = widget.appendChild(document.createElement('dialog'));
    const querySelectorAll = document.querySelectorAll.bind(document);
    let modals: Element[] = [own];
    document.querySelectorAll = ((selector: string) =>
      selector === 'dialog:modal'
        ? modals
        : querySelectorAll(selector)) as typeof document.querySelectorAll;
    expect(hasHostModal()).toBe(false);

    modals = [own, document.body.appendChild(document.createElement('dialog'))];
    expect(hasHostModal()).toBe(true);
  });

  it("never counts the widget's own dialogs", () => {
    const widget = document.body.appendChild(document.createElement('div'));
    widget.setAttribute('data-bugpin-exclude', 'true');
    const shadow = widget.attachShadow({ mode: 'open' });
    withModal(shadow, shadow.appendChild(document.createElement('dialog')));

    expect(hasHostModal()).toBe(false);
  });
});
