import { ArrowRight } from 'lucide-react';
import type { NextStep } from '@shared/workflow';
import { ReportStatusLabel } from './ReportStatusPriority';

/** A step of the workflow in a menu, such as "Start work → In Progress" */
export function NextStepLabel({ step, projectId }: { step: NextStep; projectId?: string | null }) {
  if (!step.name) return <span>Move to {step.status.label}</span>;
  return (
    <span className="flex items-center gap-2">
      <span>{step.name}</span>
      <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
      <ReportStatusLabel status={step.status.id} projectId={projectId} />
    </span>
  );
}
