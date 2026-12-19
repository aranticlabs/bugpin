import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import type { PageMark, StoredPageMarkGroup } from '@shared/types';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import { sortMarks } from '../../lib/liveAnnotation';

interface LiveAnnotationPanelProps {
  group: StoredPageMarkGroup;
  activeMark: number | null;
  onHoverMarkChange: (mark: number | null) => void;
  onFocusMarkChange: (mark: number | null) => void;
}

export function LiveAnnotationPanel({
  group,
  activeMark,
  onHoverMarkChange,
  onFocusMarkChange,
}: LiveAnnotationPanelProps) {
  const marks = sortMarks(group.marks);
  return (
    <aside
      aria-labelledby="live-annotation-panel-title"
      className="flex shrink-0 flex-col gap-4 rounded-lg border bg-background p-4 text-foreground lg:h-full lg:w-96 lg:overflow-y-auto"
    >
      <div className="space-y-1">
        <h2 id="live-annotation-panel-title" className="text-base font-semibold">
          Live annotation
        </h2>
        <p className="text-xs text-muted-foreground">Page</p>
        {group.page && <p className="break-all font-mono text-xs">{group.page.url}</p>}
      </div>
      <ul className="space-y-2" aria-label="Marks">
        {marks.map((mark) => (
          <MarkRow
            key={mark.number}
            mark={mark}
            active={activeMark === mark.number}
            onHoverMarkChange={onHoverMarkChange}
            onFocusMarkChange={onFocusMarkChange}
          />
        ))}
      </ul>
    </aside>
  );
}

function MarkRow({
  mark,
  active,
  onHoverMarkChange,
  onFocusMarkChange,
}: {
  mark: PageMark;
  active: boolean;
  onHoverMarkChange: (mark: number | null) => void;
  onFocusMarkChange: (mark: number | null) => void;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const element = mark.element;

  useEffect(() => {
    if (active && rowRef.current && !rowRef.current.contains(document.activeElement)) {
      rowRef.current.scrollIntoView?.({ block: 'nearest' });
    }
  }, [active]);

  return (
    <li
      ref={rowRef}
      tabIndex={0}
      aria-label={`Mark ${mark.number}`}
      data-active={active || undefined}
      onMouseEnter={() => onHoverMarkChange(mark.number)}
      onMouseLeave={() => onHoverMarkChange(null)}
      onFocus={() => onFocusMarkChange(mark.number)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocusMarkChange(null);
      }}
      className={cn(
        'space-y-2 rounded-md border p-3 text-sm transition-colors focus-visible:focus-ring',
        active ? 'border-primary bg-primary-tint' : 'border-border'
      )}
    >
      <div className="flex items-start gap-2">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        >
          {mark.number}
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          {mark.note?.trim() && <p className="whitespace-pre-wrap break-words">{mark.note}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {element ? (
              <>
                <Badge variant="secondary" className="font-mono">
                  {element.tag}
                </Badge>
                {element.testAttribute && (
                  <Badge variant="outline" className="max-w-full font-mono">
                    <span className="truncate">
                      {element.testAttribute.name}="{element.testAttribute.value}"
                    </span>
                  </Badge>
                )}
              </>
            ) : (
              <Badge variant="secondary">Region</Badge>
            )}
          </div>
          {element?.text?.trim() && (
            <p className="truncate text-xs text-muted-foreground" title={element.text}>
              “{element.text}”
            </p>
          )}
        </div>
      </div>
      {element && <SelectorRow mark={mark.number} element={element} />}
    </li>
  );
}

function SelectorRow({
  mark,
  element,
}: {
  mark: number;
  element: NonNullable<PageMark['element']>;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(element.selector);
      setCopied(true);
      toast.success('Selector copied');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Failed to copy to clipboard');
    }
  };

  return (
    <div className="flex items-start gap-2 rounded-md bg-muted/60 p-2">
      <div className="min-w-0 flex-1 space-y-1 font-mono text-xs">
        {element.shadowHostSelectors && element.shadowHostSelectors.length > 0 && (
          <p className="break-all text-muted-foreground">
            <span className="sr-only">Shadow host path: </span>
            {element.shadowHostSelectors.join(' › ')}
          </p>
        )}
        <p className="break-all">
          <span className="sr-only">Selector: </span>
          {element.selector}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 gap-1 px-2 text-xs"
        aria-label={copied ? `Copied selector of mark ${mark}` : `Copy selector of mark ${mark}`}
        onClick={copy}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
