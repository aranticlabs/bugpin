import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installDom } from '../helpers/dom';
import { shareRepeatedStyles } from '../../src/capture/shared-styles';

let restoreDom: () => void;

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => restoreDom());

const MARKUP =
  '<p style="color: red; margin: 0px">one</p>' +
  '<p style="color: red; margin: 0px">two</p>' +
  '<p style="color: blue !important">three</p>' +
  '<p>four</p>';

function cloneRoot(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = MARKUP;
  return root;
}

describe('shareRepeatedStyles', () => {
  it('leaves a clone of ordinary size unchanged', () => {
    const root = cloneRoot();

    shareRepeatedStyles(root);

    expect(root.innerHTML).toBe(MARKUP);
  });

  it('replaces repeated styles of a large clone with one shared rule', () => {
    const root = cloneRoot();

    shareRepeatedStyles(root, 0);

    const [one, two, three] = Array.from(root.querySelectorAll('p'));
    expect([one.getAttribute('style'), two.getAttribute('style')]).toEqual([null, null]);
    expect(two.getAttribute('data-bugpin-style')).toBe(one.getAttribute('data-bugpin-style'));
    // A style used once stays where it is.
    expect(three.getAttribute('style')).toBe('color: blue !important');

    const rules = root.querySelector('style')!.textContent!;
    const name = one.getAttribute('data-bugpin-style');
    expect(rules).toStartWith(`[data-bugpin-style="${name}"]:not(#_#_#_){`);
    expect(rules).toContain('color:red !important');
    expect(rules).toContain('margin-top:0px !important');
  });

  it('includes the root clone', () => {
    const root = cloneRoot();
    root.setAttribute('style', 'color: red; margin: 0px');

    shareRepeatedStyles(root, 0);

    expect(root.getAttribute('data-bugpin-style')).not.toBeNull();
  });
});
