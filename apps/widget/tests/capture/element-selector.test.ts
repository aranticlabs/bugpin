import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { PAGE_MARK_LIMITS, type PageMarkElement } from '@shared/page-marks';
import { JSDOM } from 'jsdom';
import { describeElement, resolveMarkElement } from '../../src/capture/element-selector';
import { installDom } from '../helpers/dom';

let restoreDom: () => void;
const preferredAttributes = ['data-cy', 'data-testid', 'data-test'];

beforeEach(() => {
  restoreDom = installDom();
});
afterEach(() => restoreDom());

function describeTarget(element: Element, attributes = preferredAttributes): PageMarkElement {
  const target = describeElement(element, { preferredAttributes: attributes });
  if (!target) throw new Error('Expected a selector for the element');
  return target;
}

function shadowHost(parent: ParentNode, id?: string): HTMLDivElement {
  const host = document.createElement('div');
  if (id) host.id = id;
  host.attachShadow({ mode: 'open' });
  parent.append(host);
  return host;
}

describe('describeElement', () => {
  it.each([
    [
      'first preferred attribute',
      '<button id="submit" data-testid="submit" data-cy="checkout"></button><button></button>',
      '[data-cy="checkout"]',
    ],
    [
      'next unique preferred attribute',
      '<button id="submit" data-testid="submit" data-cy="action"></button><button data-cy="action"></button>',
      '[data-testid="submit"]',
    ],
    ['stable id', '<button id="submit" aria-label="Submit"></button><button></button>', '#submit'],
    [
      'unique name',
      '<button name="submit" aria-label="Submit"></button><button></button>',
      'button[name="submit"]',
    ],
    [
      'unique label',
      '<button name="submit" aria-label="Submit"></button><button name="submit"></button>',
      'button[aria-label="Submit"]',
    ],
    [
      'role with label',
      '<div role="button" aria-label="Submit"></div><div role="link" aria-label="Submit"></div>',
      '[role="button"][aria-label="Submit"]',
    ],
    ['stable class', '<button class="primary" ></button><button></button>', '.primary'],
    [
      'ancestor chain',
      '<section class="checkout"><button></button></section><section><button></button></section>',
      '.checkout > button',
    ],
    ['positional fallback', '<button></button><button></button>', 'button:nth-of-type(1)'],
  ])('prefers %s', (_name, markup, expected) => {
    document.body.innerHTML = markup;
    const target = document.body.querySelector('button, div')!;
    const description = describeTarget(target);
    expect(description.selector).toBe(expected);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('skips full match lists for repeated selectors that find another element first', () => {
    const root = shadowHost(document.body, 'shell').shadowRoot!;
    root.innerHTML = '<article><button class="edit">Edit</button></article>'.repeat(3);
    const target = root.lastElementChild!.firstElementChild!;
    const queryAll = root.querySelectorAll.bind(root);
    const fullQueries: string[] = [];
    Object.defineProperty(root, 'querySelectorAll', {
      value: (selector: string) => {
        fullQueries.push(selector);
        return queryAll(selector);
      },
    });

    const description = describeTarget(target);
    expect(description).toEqual({
      selector: 'article:nth-of-type(3)>button',
      shadowHostSelectors: ['#shell'],
      tag: 'button',
      text: 'Edit',
    });
    expect(fullQueries).toEqual([description.selector]);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('skips a candidate when its first-match query throws', () => {
    document.body.innerHTML = '<button class="edit">Edit</button><button></button>';
    const target = document.body.firstElementChild!;
    const query = document.querySelector.bind(document);
    Object.defineProperty(document, 'querySelector', {
      value: (selector: string) => {
        if (selector === '.edit') throw new DOMException('Invalid selector', 'SyntaxError');
        return query(selector);
      },
    });
    const description = describeTarget(target);
    expect(description.selector).toBe('button.edit');
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('uses the first present test attribute even when it cannot identify the element', () => {
    document.body.innerHTML =
      '<button data-cy="shared" id="submit"></button><button data-cy="shared"></button>';
    expect(describeTarget(document.body.firstElementChild!)).toMatchObject({
      selector: '#submit',
      testAttribute: { name: 'data-cy', value: 'shared' },
    });
  });

  it.each([
    ':r42:',
    '_R_8_',
    '27b671c0-837b-7ff1-8c8a-89a6da8e822a',
    '1024',
    'css-cb5e802',
    'sc-iBPTik',
    'c5afe30d',
    'mui-12',
  ])('skips generated id %s', (id) => {
    document.body.innerHTML = '<button></button><button></button>';
    const target = document.body.firstElementChild!;
    target.id = id;
    expect(describeTarget(target).selector).toBe('button:nth-of-type(1)');
  });

  it('ignores utility and hashed classes and uses an unambiguous semantic chain before positions', () => {
    document.body.innerHTML =
      '<div class="cart"><button></button><a></a></div><div><button></button></div>';
    const target = document.body.querySelector('button')!;
    target.className = 'w-[100px] [&>span]:block Button_root__U5mdE css-17mke sc-frJXu';
    expect(describeTarget(target).selector).toBe('.cart > button');
  });

  it('uses a stable BEM class', () => {
    document.body.innerHTML = '<div class="card__title"></div><div></div>';
    const target = document.body.firstElementChild!;
    const description = describeTarget(target);
    expect(description.selector).toBe('.card__title');
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('uses a unique class selector at the exact length limit', () => {
    const className = 'x'.repeat(PAGE_MARK_LIMITS.maxSelectorLength - 1);
    document.body.innerHTML = `<button class="${className}"></button><button></button>`;
    const target = document.body.firstElementChild!;
    const description = describeTarget(target);
    expect(description.selector).toBe(`.${className}`);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it.each(['Button_root__u5mde', 'Button_root__UmdEe', 'Button_root__U5-dE', 'Button_root__U5_dE'])(
    'skips a CSS Modules hash in %s',
    (className) => {
      document.body.innerHTML = `<button class="${className}"></button><button></button>`;
      expect(describeTarget(document.body.firstElementChild!).selector).toBe(
        'button:nth-of-type(1)'
      );
    }
  );

  it.each([
    ['id="left"', '#left button'],
    ['data-testid="left" id="fallback"', '[data-testid="left"] button'],
  ])('anchors a compact selector to a distant ancestor with %s', (attributes, expected) => {
    const branch = `${'<div><div></div>'.repeat(44)}<button></button>${'</div>'.repeat(44)}`;
    document.body.innerHTML = `<section ${attributes}>${branch}</section><section>${branch}</section>`;
    const target = document.body.querySelector('button')!;
    target.parentElement!.id = ':r42:';
    target.parentElement!.setAttribute('data-cy', 'person@example.com');
    const description = describeTarget(target);
    expect(description.selector).toBe(expected);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('does not use semantic attributes on a noninteractive element', () => {
    document.body.innerHTML =
      '<div role="heading" name="first" aria-label="First"></div><div></div>';
    expect(describeTarget(document.body.firstElementChild!).selector).toBe('div:nth-of-type(1)');
  });

  it('escapes identifiers and quoted attribute values', () => {
    document.body.innerHTML = '<button id="cart:edit.price"></button><button></button>';
    const target = document.body.firstElementChild!;
    expect(describeTarget(target).selector).toBe('#cart\\:edit\\.price');
    const value = 'Edit "cart"';
    target.setAttribute('data-qa.action', value);
    const description = describeTarget(target, ['data-qa.action']);
    expect(description.selector).toBe(`[data-qa\\.action="${window.CSS.escape(value)}"]`);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('keeps selectors relative to their roots and lists nested hosts outermost first', () => {
    const external = shadowHost(document.body, 'shell');
    const internal = shadowHost(external.shadowRoot!, 'controls');
    document.body.insertAdjacentHTML('beforeend', '<button id="target"></button>');
    internal.shadowRoot!.innerHTML = '<button id="target">Save</button>';
    const target = internal.shadowRoot!.firstElementChild!;
    const description = describeTarget(target);
    expect(description).toEqual({
      selector: '#target',
      shadowHostSelectors: ['#shell', '#controls'],
      tag: 'button',
      text: 'Save',
    });
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('only traverses five shadow roots and identifies the deepest reachable host', () => {
    const outer = shadowHost(document.body, 'host-0');
    let host = outer;
    for (let depth = 1; depth <= PAGE_MARK_LIMITS.maxShadowHostSelectors; depth++) {
      host = shadowHost(host.shadowRoot!, `host-${depth}`);
    }
    host.shadowRoot!.innerHTML = '<button id="target"></button>';
    const description = describeTarget(host.shadowRoot!.firstElementChild!);
    expect(description.shadowHostSelectors).toEqual([
      '#host-0',
      '#host-1',
      '#host-2',
      '#host-3',
      '#host-4',
    ]);
    expect(description.selector).toBe('#host-5');
    expect(resolveMarkElement(description)).toBe(host);
  });

  it('looks for a shorter shadow host selector before substituting a host', () => {
    const host = shadowHost(
      document.body,
      'x'.repeat(PAGE_MARK_LIMITS.maxShadowHostSelectorLength)
    );
    host.shadowRoot!.innerHTML = '<button id="target"></button>';
    const target = host.shadowRoot!.firstElementChild!;
    const description = describeTarget(target);
    expect(description.shadowHostSelectors).toEqual(['div']);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('substitutes the deepest host when its selector fits the target limit but exceeds the host limit', () => {
    const outer = shadowHost(document.body, 'outer');
    const nested = outer.shadowRoot!;
    const longId = `branch-${'x'.repeat(PAGE_MARK_LIMITS.maxShadowHostSelectorLength)}`;
    const targetBranch = document.createElement('div');
    const otherBranch = document.createElement('div');
    nested.append(targetBranch, otherBranch);
    let branchA: Element = targetBranch;
    let branchB: Element = otherBranch;
    for (let depth = 0; depth < 31; depth++) {
      const a = document.createElement('x-wrapper-long-node');
      const b = document.createElement('x-wrapper-long-node');
      branchA.append(a);
      branchB.append(b);
      branchA = a;
      branchB = b;
    }
    const host = shadowHost(branchA, longId);
    shadowHost(branchB);
    host.shadowRoot!.innerHTML = '<button></button>';
    const description = describeTarget(host.shadowRoot!.firstElementChild!);
    expect(description.shadowHostSelectors).toEqual(['#outer']);
    expect(description.selector).toBe(`#${longId}`);
    expect(resolveMarkElement(description)).toBe(host);
  });

  it('returns null for an element outside the document', () => {
    expect(describeElement(document.createElement('button'), { preferredAttributes })).toBeNull();
  });

  it('honors server bounds without truncating selectors into invalid CSS', () => {
    const longAttribute = `data-${'a'.repeat(PAGE_MARK_LIMITS.maxAttributeNameLength)}`;
    const longTag = `x-${'a'.repeat(PAGE_MARK_LIMITS.maxTagLength)}`;
    const target = document.createElement(longTag);
    target.setAttribute(longAttribute, 'skip');
    target.setAttribute('data-cy', 'a'.repeat(800));
    target.id = 'b'.repeat(800);
    target.className = 'c'.repeat(800);
    target.textContent = 'd'.repeat(800);
    document.body.append(target, document.createElement(longTag));
    const description = describeTarget(target, ['id', longAttribute, 'data-cy']);
    expect(description.tag).toHaveLength(PAGE_MARK_LIMITS.maxTagLength);
    expect(description.text).toHaveLength(PAGE_MARK_LIMITS.maxTextLength);
    expect(description.testAttribute?.name).toBe('data-cy');
    expect(description.testAttribute?.value).toHaveLength(PAGE_MARK_LIMITS.maxAttributeValueLength);
    expect(description.selector.length).toBeLessThanOrEqual(PAGE_MARK_LIMITS.maxSelectorLength);
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('omits text and semantic selectors inside private light and shadow DOM', () => {
    document.body.innerHTML =
      '<div data-bugpin-private><button name="person" aria-label="Secret">Private</button><button></button></div>';
    const parent = document.body.firstElementChild!;
    const lightTarget = parent.firstElementChild!;
    const host = shadowHost(parent);
    host.shadowRoot!.innerHTML =
      '<button name="person" aria-label="Secret">Private</button><button></button>';
    const shadowTarget = host.shadowRoot!.firstElementChild!;
    for (const target of [lightTarget, shadowTarget]) {
      const description = describeTarget(target);
      expect(description.text).toBeUndefined();
      expect(description.selector).toBe('button:nth-of-type(1)');
      expect(resolveMarkElement(description)).toBe(target);
    }
  });

  it.each(['host', 'slotted element'] as const)(
    'omits text and semantic attributes when the closed shadow %s is marked private',
    (placement) => {
      const host = document.createElement('div');
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = '<slot></slot>';
      host.innerHTML =
        '<button name="person" aria-label="Secret">Private text</button><button></button>';
      document.body.append(host);
      const target = host.firstElementChild!;
      (placement === 'host' ? host : target).setAttribute('data-bugpin-private', '');
      expect(root.querySelector('slot')!.assignedElements()[0]).toBe(target);
      expect(target.assignedSlot).toBeNull();

      const description = describeTarget(target);
      expect(description.text).toBeUndefined();
      expect(description.selector).toBe('button:nth-of-type(1)');
      expect(resolveMarkElement(description)).toBe(target);
    }
  );

  it('omits text when a CSS rule hides a light DOM or shadow DOM ancestor', () => {
    document.head.insertAdjacentHTML('beforeend', '<style>.collapsed { display: none; }</style>');
    document.body.innerHTML = '<div class="collapsed"><span id="light">Hidden</span></div>';
    const hidden = document.body.firstElementChild!;
    const host = shadowHost(hidden, 'host');
    host.shadowRoot!.innerHTML = '<span id="shadow">Also hidden</span>';

    for (const target of [hidden.firstElementChild!, host.shadowRoot!.firstElementChild!]) {
      const description = describeTarget(target);
      expect(description.text).toBeUndefined();
      expect(resolveMarkElement(description)).toBe(target);
    }
  });

  it.each([
    ['node count', '<span></span>'.repeat(1100)],
    ['text length', 'x'.repeat(20_000)],
  ])('omits the optional snippet when the %s exceeds the extraction budget', (_name, content) => {
    document.body.innerHTML = `<section id="section">Safe beginning ${content}</section>`;
    const target = document.body.firstElementChild!;
    const description = describeTarget(target);
    expect(description.text).toBeUndefined();
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('omits text before reading computed styles when the ancestor chain exceeds the node budget', () => {
    document.body.innerHTML = `${'<div>'.repeat(1100)}<span id="deep">Text</span>${'</div>'.repeat(1100)}`;
    Object.defineProperty(window, 'getComputedStyle', {
      value: () => {
        throw new Error('Read a computed style after exhausting the node budget');
      },
    });
    const target = document.getElementById('deep')!;
    const description = describeTarget(target);
    expect(description.text).toBeUndefined();
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('omits text before materializing the assigned list of an oversized slot', () => {
    const host = shadowHost(document.body, 'host');
    host.innerHTML = '<span>Assigned</span>'.repeat(1100);
    host.shadowRoot!.innerHTML = '<div>Safe beginning <slot></slot></div>';
    const target = host.shadowRoot!.firstElementChild!;
    const slot = target.querySelector('slot')!;
    Object.defineProperty(slot, 'assignedNodes', {
      value: () => {
        throw new Error('Read slot assignments after exhausting the node budget');
      },
    });
    const description = describeTarget(target);
    expect(description.text).toBeUndefined();
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('includes assigned slot text and fallback text within the budget', () => {
    const host = shadowHost(document.body, 'host');
    host.innerHTML = '<span>Assigned</span>';
    host.shadowRoot!.innerHTML = '<div><slot></slot> <slot name="empty">Fallback</slot></div>';
    expect(describeTarget(host.shadowRoot!.firstElementChild!).text).toBe('Assigned Fallback');
  });

  it('extracts visible container text without excluded, editable, and form content', () => {
    document.body.innerHTML = `
      <section>Keep <span>this</span>
        <p data-bugpin-private>private</p><p data-bugpin-exclude>excluded</p>
        <input value="typed"><textarea>typed</textarea><select><option>choice</option></select>
        <script>script</script><style>.secret { color: red }</style>
        <div contenteditable>edited <span>more</span></div>
        <span style="display: none">hidden</span><span hidden>hidden</span>
        <span>text.</span>
      </section>`;
    const container = document.body.firstElementChild!;
    for (const node of container.querySelectorAll('input,textarea,select,[contenteditable]')) {
      Object.defineProperty(node, 'value', {
        get: () => {
          throw new Error('Read a form value');
        },
      });
      expect(describeTarget(node).text).toBeUndefined();
    }
    expect(describeTarget(container).text).toBe('Keep this text.');
    expect(describeTarget(container.querySelector('[contenteditable] span')!).text).toBeUndefined();
    const editableHost = shadowHost(container.querySelector('[contenteditable]')!);
    editableHost.shadowRoot!.innerHTML = '<span>Edited within shadow DOM</span>';
    expect(describeTarget(editableHost.shadowRoot!.firstElementChild!).text).toBeUndefined();
  });

  it('redacts text and preferred attribute values and rejects sensitive selector candidates', () => {
    document.body.innerHTML =
      '<button>Write to <span>person</span>@example.com now</button><button></button>';
    const target = document.body.firstElementChild!;
    target.id = 'person@example.com';
    target.setAttribute('data-cy', 'person@example.com');
    target.setAttribute('name', 'person@example.com');
    target.setAttribute('aria-label', 'person@example.com');
    target.className = 'person@example.com';
    const description = describeTarget(target);
    expect(description).toEqual({
      selector: 'button:nth-of-type(1)',
      tag: 'button',
      testAttribute: { name: 'data-cy', value: '[bugpin:redacted-email]' },
      text: 'Write to [bugpin:redacted-email] now',
    });
    expect(resolveMarkElement(description)).toBe(target);
  });

  it('filters sensitive selector values at every shadow host', () => {
    const external = shadowHost(document.body, 'person@example.com');
    const internal = shadowHost(external.shadowRoot!, 'other@example.com');
    internal.shadowRoot!.innerHTML = '<button></button>';
    const target = internal.shadowRoot!.firstElementChild!;
    const description = describeTarget(target);
    expect(description.shadowHostSelectors).toEqual(['div', 'div']);
    expect(resolveMarkElement(description)).toBe(target);
  });
});

describe('resolveMarkElement', () => {
  it('rejects invalid CSS, missing matches, and nonunique selectors in any scope', () => {
    const host = shadowHost(document.body, 'host');
    host.shadowRoot!.innerHTML = '<button></button><button></button>';
    for (const selector of ['[', '.missing', 'button']) {
      expect(resolveMarkElement({ shadowHostSelectors: ['#host'], selector })).toBeNull();
    }
    document.body.append(document.createElement('div'));
    for (const selector of ['[', '.missing', 'div']) {
      expect(
        resolveMarkElement({ shadowHostSelectors: [selector], selector: 'button' })
      ).toBeNull();
    }
  });

  it('returns null when the browser throws while querying a document or shadow root', () => {
    const host = shadowHost(document.body, 'host');
    const shadow = host.shadowRoot!;
    shadow.innerHTML = '<button></button>';
    const foreign = new JSDOM('', { runScripts: 'outside-only' });
    const queryDocument = document.querySelectorAll.bind(document);
    try {
      Object.defineProperty(document, 'querySelectorAll', {
        value: (selector: string) => {
          if (selector === 'div')
            throw new foreign.window.DOMException('Invalid selector', 'SyntaxError');
          return queryDocument(selector);
        },
      });
      expect(resolveMarkElement({ selector: 'div' })).toBeNull();

      Object.defineProperty(shadow, 'querySelectorAll', {
        value: () => {
          throw new Error('Selector evaluation failed');
        },
      });
      expect(resolveMarkElement({ selector: 'button', shadowHostSelectors: ['#host'] })).toBeNull();
    } finally {
      foreign.window.close();
    }
  });
});
