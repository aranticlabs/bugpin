import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible';
import { cn } from '../lib/utils';

export function Disclosure({
  label,
  children,
  className,
  contentClassName,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={className}>
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-sm font-medium hover:text-primary focus-visible:focus-ring">
        {label}
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180'
          )}
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent className={cn('mt-3 space-y-3', contentClassName)}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
