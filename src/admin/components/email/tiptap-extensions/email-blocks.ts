import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core';

/*
 * The email frame styles template content by class, and templates hide blocks with inline styles.
 * Without these extensions the editor would drop both, along with the containers and the detail
 * row tables, as soon as the content is edited visually.
 */

/*
 * ProseMirror writes a style through the CSS object model, which discards values that are not
 * valid CSS, such as `display: {{variable}}`. The value travels in a data attribute instead.
 */
const STYLE_CARRIER = 'data-email-style';

const styleAttribute = (read: (style: string) => string = (style) => style) => ({
  default: null,
  parseHTML: (element: HTMLElement) => {
    const style = element.getAttribute(STYLE_CARRIER) ?? element.getAttribute('style');
    return (style && read(style)) || null;
  },
  renderHTML: (attributes: { style?: string | null }) =>
    attributes.style ? { [STYLE_CARRIER]: attributes.style } : {},
});

const keep = (names: readonly string[], readStyle?: (style: string) => string) =>
  Object.fromEntries(
    names.map((name) => [name, name === 'style' ? styleAttribute(readStyle) : { default: null }])
  );

const STYLING = ['class', 'style'] as const;

/* Text alignment has its own editor attribute, which writes it back */
const withoutTextAlign = (style: string) =>
  style.replace(/(^|;)\s*text-align\s*:[^;]*;?/gi, '$1').trim();

/** Turn the carried styles of editor output back into style attributes */
export function restoreEmailStyles(html: string): string {
  if (!html.includes(STYLE_CARRIER)) return html;
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const element of body.querySelectorAll(`[${STYLE_CARRIER}]`)) {
    const styles = [element.getAttribute(STYLE_CARRIER), element.getAttribute('style')]
      .filter(Boolean)
      .map((style) => style!.replace(/;\s*$/, ''));
    element.removeAttribute(STYLE_CARRIER);
    element.setAttribute('style', styles.join('; '));
  }
  return body.innerHTML;
}

const BLOCK_TAGS = /^(DIV|P|H[1-6]|TABLE|UL|OL|BLOCKQUOTE|PRE|HR)$/;

const holdsBlocks = (element: HTMLElement) =>
  Array.from(element.children).some((child) => BLOCK_TAGS.test(child.tagName));

const EmailAttributes = Extension.create({
  name: 'emailAttributes',
  addGlobalAttributes() {
    return [
      { types: ['paragraph', 'heading'], attributes: keep(STYLING, withoutTextAlign) },
      // Links keep their class themselves
      { types: ['link'], attributes: keep(['style']) },
    ];
  },
});

/* A div is one of two nodes, since a node holds either blocks or inline content */
function divNode(name: string, content: string, blocks: boolean) {
  return Node.create({
    name,
    group: 'block',
    content,
    defining: true,
    addAttributes: () => keep(STYLING),
    parseHTML: () => [
      {
        tag: 'div',
        getAttrs: (element: HTMLElement) => (holdsBlocks(element) === blocks ? null : false),
      },
    ],
    renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes), 0],
  });
}

const EmailTable = Node.create({
  name: 'emailTable',
  group: 'block',
  content: 'emailRow+',
  isolating: true,
  addAttributes: () => keep([...STYLING, 'role', 'width', 'cellpadding', 'cellspacing']),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: ({ HTMLAttributes }) => [
    'table',
    mergeAttributes(HTMLAttributes),
    ['tbody', 0] as const,
  ],
});

const EmailRow = Node.create({
  name: 'emailRow',
  content: 'emailCell+',
  addAttributes: () => keep(STYLING),
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: ({ HTMLAttributes }) => ['tr', mergeAttributes(HTMLAttributes), 0],
});

const EmailCell = Node.create({
  name: 'emailCell',
  content: 'inline*',
  isolating: true,
  addAttributes: () => keep([...STYLING, 'align']),
  parseHTML: () => [{ tag: 'td' }],
  renderHTML: ({ HTMLAttributes }) => ['td', mergeAttributes(HTMLAttributes), 0],
});

const EmailSpan = Mark.create({
  name: 'emailSpan',
  addAttributes: () => keep(['class']),
  parseHTML: () => [{ tag: 'span[class]:not([data-variable])' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes), 0],
});

export const emailBlockExtensions = [
  EmailAttributes,
  divNode('emailBlock', 'block+', true),
  divNode('emailLine', 'inline*', false),
  EmailTable,
  EmailRow,
  EmailCell,
  EmailSpan,
];
