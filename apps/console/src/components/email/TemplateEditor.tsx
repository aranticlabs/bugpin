import { useState, useCallback, useEffect } from 'react';
import { cn } from '../../lib/utils';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { EditorState } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import { ScrollArea } from '../ui/scroll-area';
import { VariableNode } from './tiptap-extensions/variable-node';
import { emailBlockExtensions, restoreEmailStyles } from './tiptap-extensions/email-blocks';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Link as LinkIcon,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Code,
  List,
  ListOrdered,
  Undo,
  Redo,
  Variable,
} from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '../ui/tooltip';

interface TemplateEditorProps {
  value: string;
  onChange: (value: string) => void;
  availableVariables: string[];
  placeholder?: string;
}

type EditorMode = 'wysiwyg' | 'source';

// Convert plain text {{variable}} to span elements that Tiptap can parse as VariableNodes
function convertTextVariablesToNodes(html: string): string {
  // Match {{variable.name}} patterns that are in text content, NOT inside HTML attributes
  // We need to avoid converting variables inside href="{{...}}", style="...", etc.

  // Strategy: Only convert variables that are NOT inside an HTML tag's attributes
  // A variable is in an attribute if it's between < and > with an = before it

  return html.replace(
    /(\{\{([a-zA-Z][a-zA-Z0-9_.]*)\}\})/g,
    (match, fullMatch, varName, offset, string) => {
      // Check if this match is inside an HTML attribute
      // Look backwards for the nearest < or > to determine context
      const beforeMatch = string.substring(0, offset);
      const lastOpenTag = beforeMatch.lastIndexOf('<');
      const lastCloseTag = beforeMatch.lastIndexOf('>');

      // If we're inside a tag (last < is after last >), don't convert
      if (lastOpenTag > lastCloseTag) {
        // We're inside a tag - check if we're in an attribute value
        const tagContent = beforeMatch.substring(lastOpenTag);
        // A value stays open until its own kind of quote, so the other kind may appear inside it
        if (/=\s*("[^"]*|'[^']*)$/.test(tagContent)) {
          return match; // Don't convert - it's inside an attribute value
        }
      }

      // Check if already wrapped in a span with data-variable
      const before20Chars = string.substring(Math.max(0, offset - 30), offset);
      if (before20Chars.includes('data-variable="')) {
        return match; // Already converted
      }

      return `<span data-variable="${varName}" class="variable-node">${fullMatch}</span>`;
    }
  );
}

// Turn editor output back into the stored template: variable chips become plain text again
function toTemplateHtml(html: string): string {
  // Convert <span data-variable="var" class="variable-node">{{var}}</span> back to {{var}}
  const text = html.replace(
    /<span[^>]*data-variable="([^"]*)"[^>]*>\{\{[^}]*\}\}<\/span>/g,
    '{{$1}}'
  );
  return restoreEmailStyles(text);
}

/*
 * Content from outside replaces the document together with its undo history, so that undo cannot
 * bring back another template or turn the stored source into the editor's own markup.
 */
function loadContent(editor: Editor, value: string): void {
  editor.commands.setContent(convertTextVariablesToNodes(value), { emitUpdate: false });
  const { doc, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ doc, plugins }));
}

export function TemplateEditor({
  value,
  onChange,
  availableVariables,
  placeholder,
}: TemplateEditorProps) {
  const [mode, setMode] = useState<EditorMode>('source');
  const [sourceValue, setSourceValue] = useState(value);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: {
          levels: [1, 2, 3],
        },
        link: false,
        underline: false,
        // An appended empty paragraph would add space at the end of the email
        trailingNode: false,
      }),
      // What is set here ends up in the email, so the editor styles its links with CSS instead
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { target: null, rel: null },
      }),
      Underline,
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      TextStyle,
      Color,
      VariableNode,
      ...emailBlockExtensions,
    ],
    content: convertTextVariablesToNodes(value),
    onUpdate: ({ editor }) => {
      const html = toTemplateHtml(editor.getHTML());
      onChange(html);
      setSourceValue(html);
    },
    editorProps: {
      attributes: {
        class:
          'prose prose-sm max-w-none min-h-75 p-4 focus:outline-none [&_a]:text-primary [&_a]:underline [&_.variable-node]:variable-chip',
      },
    },
  });

  // Sync editor content when value prop changes externally
  useEffect(() => {
    if (editor) {
      // Compared as stored templates: the editor's own markup differs from the stored one, and
      // replacing the content after its own edit would move the cursor to the end
      if (value !== toTemplateHtml(editor.getHTML())) {
        loadContent(editor, value);
      }
      setSourceValue(value);
    }
  }, [editor, value]);

  // The editor cannot hold every kind of markup, so only an edit may rewrite the source
  const handleModeToggle = useCallback(() => {
    if (mode === 'wysiwyg') {
      setMode('source');
    } else {
      if (editor) loadContent(editor, sourceValue);
      setMode('wysiwyg');
    }
  }, [mode, editor, sourceValue]);

  const handleSourceChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      setSourceValue(newValue);
      onChange(newValue);
    },
    [onChange]
  );

  const insertVariable = useCallback(
    (variable: string) => {
      if (mode === 'wysiwyg' && editor) {
        editor.chain().focus().insertVariable(variable).run();
      } else {
        // In source mode, insert at cursor position
        const textarea = document.querySelector(
          '[data-source-editor]'
        ) as HTMLTextAreaElement | null;
        if (textarea) {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          const newValue =
            sourceValue.substring(0, start) + `{{${variable}}}` + sourceValue.substring(end);
          setSourceValue(newValue);
          onChange(newValue);
          // Reset cursor position after insert
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(start + variable.length + 4, start + variable.length + 4);
          }, 0);
        }
      }
    },
    [mode, editor, sourceValue, onChange]
  );

  const setLink = useCallback(() => {
    if (!editor) return;

    const previousUrl = editor.getAttributes('link').href;
    const url = window.prompt('URL', previousUrl);

    if (url === null) return;

    if (url === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }

    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  }, [editor]);

  if (!editor) {
    return null;
  }

  return (
    <TooltipProvider>
      <div className="border rounded-lg overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-1 p-2 border-b bg-muted/30">
          {mode === 'wysiwyg' && (
            <>
              {/* Text formatting */}
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleBold().run()}
                isActive={editor.isActive('bold')}
                tooltip="Bold"
              >
                <Bold className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleItalic().run()}
                isActive={editor.isActive('italic')}
                tooltip="Italic"
              >
                <Italic className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleUnderline().run()}
                isActive={editor.isActive('underline')}
                tooltip="Underline"
              >
                <UnderlineIcon className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton onClick={setLink} isActive={editor.isActive('link')} tooltip="Link">
                <LinkIcon className="h-4 w-4" />
              </ToolbarButton>

              <div className="w-px h-6 bg-border mx-1" />

              {/* Alignment */}
              <ToolbarButton
                onClick={() => editor.chain().focus().setTextAlign('left').run()}
                isActive={editor.isActive({ textAlign: 'left' })}
                tooltip="Align left"
              >
                <AlignLeft className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().setTextAlign('center').run()}
                isActive={editor.isActive({ textAlign: 'center' })}
                tooltip="Align center"
              >
                <AlignCenter className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().setTextAlign('right').run()}
                isActive={editor.isActive({ textAlign: 'right' })}
                tooltip="Align right"
              >
                <AlignRight className="h-4 w-4" />
              </ToolbarButton>

              <div className="w-px h-6 bg-border mx-1" />

              {/* Lists */}
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                isActive={editor.isActive('bulletList')}
                tooltip="Bullet list"
              >
                <List className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                isActive={editor.isActive('orderedList')}
                tooltip="Numbered list"
              >
                <ListOrdered className="h-4 w-4" />
              </ToolbarButton>

              <div className="w-px h-6 bg-border mx-1" />

              {/* Undo/Redo */}
              <ToolbarButton
                onClick={() => editor.chain().focus().undo().run()}
                disabled={!editor.can().undo()}
                tooltip="Undo"
              >
                <Undo className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().redo().run()}
                disabled={!editor.can().redo()}
                tooltip="Redo"
              >
                <Redo className="h-4 w-4" />
              </ToolbarButton>

              <div className="w-px h-6 bg-border mx-1" />
            </>
          )}

          {/* Variable insertion */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5">
                <Variable className="h-4 w-4" />
                Insert Variable
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="start">
              <div className="grid gap-1">
                <p className="text-xs text-muted-foreground px-2 py-1">
                  Click to insert a variable
                </p>
                <ScrollArea className="max-h-48">
                  {availableVariables.map((variable) => (
                    <Button
                      key={variable}
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => insertVariable(variable)}
                      className="w-full justify-start font-mono text-sm font-normal"
                    >
                      {`{{${variable}}}`}
                    </Button>
                  ))}
                </ScrollArea>
              </div>
            </PopoverContent>
          </Popover>

          {/* Spacer */}
          <div className="flex-1" />

          {/* Mode toggle */}
          <Button variant="outline" size="sm" onClick={handleModeToggle} className="gap-1.5">
            <Code className="h-4 w-4" />
            {mode === 'wysiwyg' ? 'Source' : 'Visual'}
          </Button>
        </div>

        {/* Editor content */}
        {mode === 'wysiwyg' ? (
          <EditorContent
            editor={editor}
            className="bg-background [&_.ProseMirror]:min-h-75 [&_.ProseMirror]:p-4 [&_.ProseMirror:focus]:outline-none [&_.ProseMirror:focus-visible]:ring-2 [&_.ProseMirror:focus-visible]:ring-inset [&_.ProseMirror:focus-visible]:ring-ring"
          />
        ) : (
          <Textarea
            data-source-editor
            value={sourceValue}
            onChange={handleSourceChange}
            placeholder={placeholder}
            className="min-h-75 font-mono text-sm rounded-none border-0 resize-none focus-visible:ring-0"
          />
        )}
      </div>
    </TooltipProvider>
  );
}

interface ToolbarButtonProps {
  onClick: () => void;
  isActive?: boolean;
  disabled?: boolean;
  tooltip: string;
  children: React.ReactNode;
}

function ToolbarButton({ onClick, isActive, disabled, tooltip, children }: ToolbarButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClick}
          disabled={disabled}
          className={cn('h-8 w-8 p-0', isActive ? 'bg-muted' : '')}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}
