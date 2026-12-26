import {
  DATA_ATTRIBUTE_NAME_PATTERN,
  PAGE_MARK_LIMITS,
  type PageMarkElement,
} from '@shared/page-marks';
import { redactSensitiveText } from '@shared/privacy';
import { closestAcrossShadow, parentInFlatTree } from '../lib/page-geometry';

type SelectorRoot = Document | ShadowRoot;
type PreferredAttributes = readonly string[];

const PRIVATE = '[data-bugpin-private]';
const EDITABLE = '[contenteditable]';
const OMIT_TEXT = `${PRIVATE},${EDITABLE},[data-bugpin-exclude],input,textarea,select,script,style,[hidden]`;
const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[tabindex]';
const INTERACTIVE_ROLE =
  /^(?:button|checkbox|combobox|gridcell|link|listbox|menuitem(?:checkbox|radio)?|option|radio|scrollbar|searchbox|slider|spinbutton|switch|tab|textbox|treeitem)$/;
const GENERATED_ID =
  /^(?::r[\da-z]+:|_[rR]_[\da-z]+_|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\d+|[\da-f]{8,})$|^(?:css-|sc-|radix-|mui-|ember\d|react-select-\d)/i;
const GENERATED_CLASS = /^(?:css-|sc-)|[\[\]]|-\(/i;
const CSS_MODULES_HASH = /__+(?=[\w-]*[A-Z\d])[\w-]{5,}$/;
const MAX_COMPACT_LEVELS = 5;
const MAX_TEXT_NODES = 1024;
const MAX_TEXT_SCAN_LENGTH = 16_384;

function isSafe(value: string): boolean {
  return redactSensitiveText(value) === value;
}

function uniqueMatch(root: SelectorRoot, selector: string, expected?: Element): Element | null {
  if (!selector) return null;
  try {
    // A different first match rules out the candidate without collecting every match.
    if (expected && root.querySelector(selector) !== expected) return null;
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  }
}

function attributeSelector(name: string, value: string): string {
  return `[${window.CSS.escape(name)}="${window.CSS.escape(value)}"]`;
}

function* preferredValues(element: Element, attributes: PreferredAttributes) {
  for (const name of attributes) {
    if (
      name.length > PAGE_MARK_LIMITS.maxAttributeNameLength ||
      !DATA_ATTRIBUTE_NAME_PATTERN.test(name)
    ) {
      continue;
    }
    const value = element.getAttribute(name);
    if (value !== null) yield { name, value };
  }
}

function* stableSelectors(element: Element, attributes: PreferredAttributes) {
  for (const { name, value } of preferredValues(element, attributes)) {
    if (isSafe(value)) yield attributeSelector(name, value);
  }

  const { id } = element;
  if (id && !GENERATED_ID.test(id) && isSafe(id)) yield `#${window.CSS.escape(id)}`;
}

function* directSelectors(element: Element, attributes: PreferredAttributes) {
  yield* stableSelectors(element, attributes);

  if (closestAcrossShadow(element, PRIVATE)) return;
  const role = element.getAttribute('role');
  if (
    !element.matches(INTERACTIVE) &&
    !role
      ?.trim()
      .split(/\s+/)
      .some((value) => INTERACTIVE_ROLE.test(value))
  )
    return;

  const tag = window.CSS.escape(element.localName);
  const name = element.getAttribute('name');
  if (name && isSafe(name)) yield `${tag}${attributeSelector('name', name)}`;

  const label = element.getAttribute('aria-label');
  if (label && isSafe(label)) {
    const labelSelector = attributeSelector('aria-label', label);
    yield `${tag}${labelSelector}`;
    if (role && isSafe(role)) yield `${attributeSelector('role', role)}${labelSelector}`;
  }
}

function compactSelector(
  element: Element,
  fits: (selector: string) => boolean,
  limit: number,
  anchor: Element | null = null
): string | undefined {
  let tags = '';
  let withClasses = '';
  let node: Element | null = element;
  for (
    let depth = 0;
    node && node !== anchor && depth < MAX_COMPACT_LEVELS;
    depth++, node = node.parentElement
  ) {
    const tag = window.CSS.escape(node.localName);
    const classes = Array.from(node.classList)
      .filter((name) => !GENERATED_CLASS.test(name) && !CSS_MODULES_HASH.test(name) && isSafe(name))
      .map((name) => `.${window.CSS.escape(name)}`)
      .filter((name) => name.length <= limit);
    let compound = tag;
    for (const name of classes) {
      if (compound.length + name.length <= limit) compound += name;
    }
    const prefixes = new Set([tag, ...classes, ...classes.map((name) => tag + name), compound]);
    for (const prefix of prefixes) {
      for (const suffix of new Set([tags, withClasses])) {
        const candidate = suffix ? `${prefix} > ${suffix}` : prefix;
        if (fits(candidate)) return candidate;
      }
    }
    tags = tags ? `${tag} > ${tags}` : tag;
    withClasses = withClasses ? `${compound} > ${withClasses}` : compound;
  }
  return undefined;
}

function anchoredSelector(
  element: Element,
  attributes: PreferredAttributes,
  fits: (selector: string) => boolean,
  limit: number
): string | undefined {
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    for (const anchor of stableSelectors(ancestor, attributes)) {
      const remainingLength = limit - anchor.length - 1;
      if (remainingLength < 1) continue;
      const suffix = compactSelector(
        element,
        (part) => fits(`${anchor} ${part}`),
        remainingLength,
        ancestor
      );
      if (suffix) return `${anchor} ${suffix}`;
    }
  }
  return undefined;
}

function typedPosition(element: Element): string {
  const sameType = (sibling: Element) =>
    sibling.localName === element.localName && sibling.namespaceURI === element.namespaceURI;
  const tag = window.CSS.escape(element.localName);
  let position = 1;
  for (
    let sibling = element.previousElementSibling;
    sibling;
    sibling = sibling.previousElementSibling
  ) {
    if (sameType(sibling)) position++;
  }
  if (position === 1) {
    let sibling = element.nextElementSibling;
    while (sibling && !sameType(sibling)) sibling = sibling.nextElementSibling;
    if (!sibling) return tag;
  }
  return `${tag}:nth-of-type(${position})`;
}

function positionalSelector(
  element: Element,
  root: SelectorRoot,
  fits: (selector: string) => boolean,
  limit: number
): string | undefined {
  let typed = '';
  let untyped = '';
  for (let node: Element | null = element; node; node = node.parentElement) {
    const typedPart = typedPosition(node);
    typed = typed ? `${typedPart}>${typed}` : typedPart;
    if (fits(typed)) return typed;

    const siblings = node.parentNode?.children;
    const index = siblings ? Array.from(siblings).indexOf(node) + 1 : 0;
    const position = siblings?.length === 1 ? ':only-child' : `:nth-child(${index})`;
    untyped = untyped ? `${position}>${untyped}` : position;
    if (fits(untyped)) return untyped;
    if (typed.length > limit && untyped.length > limit) break;
    if (node.parentNode === root && 'host' in root) {
      const anchored = `:not(* *)${untyped}`;
      if (fits(anchored)) return anchored;
    }
  }
  return undefined;
}

function findSelector(
  element: Element,
  root: SelectorRoot,
  attributes: PreferredAttributes,
  limit: number
): string | undefined {
  const allowed = (selector: string) => selector.length <= limit && isSafe(selector);
  // Direct selectors are often unique, so check them in a single query.
  for (const selector of directSelectors(element, attributes)) {
    if (allowed(selector) && uniqueMatch(root, selector) === element)
      return redactSensitiveText(selector);
  }
  const fits = (selector: string) =>
    allowed(selector) && uniqueMatch(root, selector, element) === element;
  const selector =
    compactSelector(element, fits, limit) ??
    anchoredSelector(element, attributes, fits, limit) ??
    positionalSelector(element, root, fits, limit);
  return selector === undefined ? undefined : redactSensitiveText(selector);
}

function visibleText(element: Element): string | undefined {
  // Only collect text that can be redacted in full within the extraction budget.
  let remainingNodes = MAX_TEXT_NODES - 1;
  let remainingTextLength = MAX_TEXT_SCAN_LENGTH;
  const ancestors: Element[] = [];
  for (
    let ancestor = parentInFlatTree(element, true);
    ancestor;
    ancestor = parentInFlatTree(ancestor, true)
  ) {
    if (--remainingNodes < 0) return undefined;
    ancestors.push(ancestor);
  }
  if (closestAcrossShadow(element, OMIT_TEXT)) return undefined;
  const view = element.ownerDocument.defaultView;
  if (ancestors.some((ancestor) => view?.getComputedStyle(ancestor).display === 'none'))
    return undefined;

  const fragments: string[] = [];
  const pending: Node[] = [element];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.nodeType === Node.TEXT_NODE) {
      const fragment = node.nodeValue ?? '';
      remainingTextLength -= fragment.length;
      if (remainingTextLength < 0) return undefined;
      fragments.push(fragment);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const container = node as Element;
    if (container.matches(OMIT_TEXT)) continue;
    const style = view?.getComputedStyle(container);
    if (
      style?.display === 'none' ||
      style?.visibility === 'hidden' ||
      style?.visibility === 'collapse'
    )
      continue;
    const slot = view && container instanceof view.HTMLSlotElement ? container : null;
    const slotRoot = slot?.getRootNode();
    if (slot && slotRoot && 'host' in slotRoot) {
      // The slot's assigned nodes can only come from the host's direct children.
      const { host } = slotRoot as ShadowRoot;
      for (let child = host.firstChild; child; child = child.nextSibling) {
        if (--remainingNodes < 0) return undefined;
      }
      const assigned = slot.assignedNodes();
      if (assigned.length) {
        for (let index = assigned.length - 1; index >= 0; index--) pending.push(assigned[index]);
        continue;
      }
    }
    for (
      let child = (container.shadowRoot ?? container).lastChild;
      child;
      child = child.previousSibling
    ) {
      if (--remainingNodes < 0) return undefined;
      pending.push(child);
    }
  }
  const text = fragments.join('').replace(/\s+/g, ' ').trim();
  return text ? redactSensitiveText(text).slice(0, PAGE_MARK_LIMITS.maxTextLength) : undefined;
}

/** Describes the picked element, or the deepest reachable host when the shadow path exceeds the limits. */
export function describeElement(
  element: Element,
  options: { preferredAttributes: PreferredAttributes }
): PageMarkElement | null {
  const { preferredAttributes } = options;
  const path = [element];
  let root = element.getRootNode();
  while ('host' in root) {
    const { host } = root as ShadowRoot;
    path.push(host);
    root = host.getRootNode();
  }
  if (root !== element.ownerDocument) return null;

  const shadowHostSelectors: string[] = [];
  let target: { element: Element; selector: string } | undefined;
  for (const candidate of path.reverse()) {
    const scope = candidate.getRootNode() as SelectorRoot;
    const selector = findSelector(
      candidate,
      scope,
      preferredAttributes,
      PAGE_MARK_LIMITS.maxSelectorLength
    );
    if (selector === undefined) break;
    if (target) {
      const hostLimit = PAGE_MARK_LIMITS.maxShadowHostSelectorLength;
      const hostSelector =
        target.selector.length <= hostLimit
          ? target.selector
          : findSelector(
              target.element,
              target.element.getRootNode() as SelectorRoot,
              preferredAttributes,
              hostLimit
            );
      if (!hostSelector) break;
      shadowHostSelectors.push(hostSelector);
    }
    target = { element: candidate, selector };
    if (
      !candidate.shadowRoot ||
      shadowHostSelectors.length === PAGE_MARK_LIMITS.maxShadowHostSelectors
    )
      break;
  }
  if (!target) return null;

  const result: PageMarkElement = {
    selector: target.selector,
    tag: target.element.localName.slice(0, PAGE_MARK_LIMITS.maxTagLength),
  };
  if (shadowHostSelectors.length) result.shadowHostSelectors = shadowHostSelectors;
  const text = visibleText(target.element);
  if (text) result.text = text;
  const attribute = preferredValues(target.element, preferredAttributes).next().value;
  if (attribute) {
    result.testAttribute = {
      name: attribute.name,
      value: redactSensitiveText(attribute.value).slice(
        0,
        PAGE_MARK_LIMITS.maxAttributeValueLength
      ),
    };
  }
  return result;
}

export function resolveMarkElement(
  target: Pick<PageMarkElement, 'selector' | 'shadowHostSelectors'>
): Element | null {
  let root: SelectorRoot = document;
  for (const selector of target.shadowHostSelectors ?? []) {
    const shadow: ShadowRoot | null | undefined = uniqueMatch(root, selector)?.shadowRoot;
    if (!shadow) return null;
    root = shadow;
  }
  return uniqueMatch(root, target.selector);
}
