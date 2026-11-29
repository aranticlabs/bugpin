import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TemplateEditor } from '../../../src/components/email/TemplateEditor';

const options = { availableVariables: ['app.name'], placeholder: 'Template HTML' };

const content = [
  '<div class="title"><h1>Headline</h1><p style="display: {{project.contextDisplay}};">{{project.name}}</p></div>',
  '<h2 class="subject">{{report.title}}</h2>',
  '<div class="meta"><table class="meta-row" role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="label">URL:</td><td align="right"><span class="url">{{report.pageUrl}}</span></td></tr></table></div>',
  '<div class="change">{{oldStatusMark}}<span class="arrow">→</span>{{newStatusMark}}</div>',
  '<div class="message"><p style="text-align: center">{{message}}</p><div class="files" style="display: {{messageFilesDisplay}};">{{messageFiles}}</div></div>',
  '<p class="actions"><a class="button" href="{{report.url}}" style="color: {{brand}};">View Report</a></p>',
].join('');

/** Element names, attributes and text, independent of how the HTML is spelled */
function shape(html: string): string {
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    const element = node as Element;
    const children = Array.from(element.childNodes).map(walk).join('');
    if (element.tagName === 'TBODY') return children;
    const attributes = Array.from(element.attributes)
      .map((attribute) => `${attribute.name}="${attribute.value.replace(/;\s*$/, '')}"`)
      .sort();
    return `<${element.tagName} ${attributes.join(' ')}>${children}</${element.tagName}>`;
  };
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return Array.from(body.childNodes).map(walk).join('');
}

it('loads templates without marking edits', async () => {
  const onChange = vi.fn();
  const { rerender } = render(<TemplateEditor {...options} onChange={onChange} value="" />);
  const fragment = '<p>Fragment B {{app.name}}</p>';
  rerender(<TemplateEditor {...options} onChange={onChange} value={fragment} />);
  await waitFor(() => expect(screen.getByPlaceholderText('Template HTML')).toHaveValue(fragment));
  fireEvent.click(screen.getByRole('button', { name: 'Visual' }));
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps classes, containers, tables and display toggles through a visual edit', async () => {
  const onChange = vi.fn();
  render(<TemplateEditor {...options} onChange={onChange} value={content} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Visual' }));
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  const source = screen.getByPlaceholderText<HTMLTextAreaElement>('Template HTML');
  expect(shape(source.value)).toBe(shape(content));

  fireEvent.click(screen.getByRole('button', { name: 'Visual' }));
  fireEvent.click(screen.getByRole('button', { name: 'Insert Variable' }));
  fireEvent.click(await screen.findByRole('button', { name: '{{app.name}}' }));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  const edited = onChange.mock.lastCall![0] as string;
  expect(edited).toContain('{{app.name}}');
  expect(edited).not.toContain('data-email-style');
  expect(edited).not.toContain('data-variable');
  expect(shape(edited.replace('{{app.name}}', ''))).toBe(shape(content));
});

function ControlledEditor({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <TemplateEditor {...options} onChange={setValue} value={value} />;
}

it('keeps the cursor in place when the parent feeds a visual edit back', async () => {
  const { container } = render(<ControlledEditor initial={content} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Visual' }));

  // Put the cursor at the start of the headline, inside the title block
  const surface = container.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  act(() => {
    surface.editor.commands.setTextSelection(2);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Insert Variable' }));
  const variable = await screen.findByRole('button', { name: '{{app.name}}' });
  fireEvent.click(variable);
  fireEvent.click(variable);

  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  const source = screen.getByPlaceholderText<HTMLTextAreaElement>('Template HTML');
  await waitFor(() => expect(source.value).toContain('<h1>{{app.name}}{{app.name}}Headline</h1>'));
});

// The editor has no node for images or comments, so an edit is the only thing that may drop them
const unsupported =
  '<!--[if mso]><p>Outlook</p><![endif]--><img src="https://example.com/a.png"><p align="center">x</p>';

it('leaves unsupported markup alone when the visual view is only looked at', async () => {
  const onChange = vi.fn();
  render(<TemplateEditor {...options} onChange={onChange} value={unsupported} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Visual' }));
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  expect(screen.getByPlaceholderText('Template HTML')).toHaveValue(unsupported);
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps variables inside an attribute value that holds the other kind of quote', async () => {
  const quoted = `<p style="font-family: 'Arial'; display: {{reporter.portalDisplay}};">x</p>`;
  const onChange = vi.fn();
  const { container } = render(<TemplateEditor {...options} onChange={onChange} value={quoted} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Visual' }));
  const surface = container.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  act(() => {
    surface.editor.commands.insertContentAt(1, 'y');
  });
  const edited = onChange.mock.lastCall![0] as string;
  expect(shape(edited)).toBe(shape(quoted.replace('>x<', '>yx<')));
});

it('cannot undo into content that was loaded before', async () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <TemplateEditor {...options} onChange={onChange} value="<p>First template</p>" />
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Visual' }));
  const surface = document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  rerender(<TemplateEditor {...options} onChange={onChange} value="<p>Second template</p>" />);
  await waitFor(() => expect(surface).toHaveTextContent('Second template'));
  act(() => {
    surface.editor.commands.undo();
  });
  expect(surface).toHaveTextContent('Second template');
  expect(onChange).not.toHaveBeenCalled();
});
