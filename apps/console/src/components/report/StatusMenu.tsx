import { ChevronDown } from 'lucide-react';
import { getNextSteps, type WorkflowSettings } from '@shared/workflow';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { NextStepLabel } from './NextStepLabel';
import { ReportStatusLabel } from './ReportStatusPriority';

interface StatusMenuProps {
  /** The status on screen, which can be ahead of the saved one while a change is saving */
  status: string;
  /** The saved status, which decides the steps on offer */
  savedStatus: string;
  workflow: WorkflowSettings;
  projectId?: string | null;
  disabled?: boolean;
  onSelect: (statusId: string) => void;
}

/** Shows a report's status and the steps its workflow offers from there */
export function StatusMenu({
  status,
  savedStatus,
  workflow,
  projectId,
  disabled,
  onSelect,
}: StatusMenuProps) {
  const steps = getNextSteps(workflow, savedStatus);
  const label = workflow.statuses.find((item) => item.id === status)?.label ?? status;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-between px-3 font-normal"
          disabled={disabled}
          aria-label={`Status: ${label}`}
        >
          <ReportStatusLabel status={status} projectId={projectId} />
          <ChevronDown className="opacity-50" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-[var(--radix-dropdown-menu-trigger-width)]"
      >
        {steps.length === 0 ? (
          <DropdownMenuItem disabled>The workflow has no step from here</DropdownMenuItem>
        ) : (
          steps.map((step) => (
            <DropdownMenuItem key={step.transition.id} onSelect={() => onSelect(step.status.id)}>
              <NextStepLabel step={step} projectId={projectId} />
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
