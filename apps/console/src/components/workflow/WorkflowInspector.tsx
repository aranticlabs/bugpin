import { useState, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowRightLeft,
  Cable,
  CornerRightDown,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import {
  ANY_TRANSITION_SOURCE,
  hasGlobalTransition,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowTransition,
} from '@shared/workflow';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../ui/sheet';
import { Switch } from '../ui/switch';
import {
  canArchiveStatus,
  canBeInitialStatus,
  canDeleteStatus,
  describeTransition,
  getStatusLabel,
  getTransitionTargetOptions,
} from './workflowGraph';

export interface StatusInspectorActions {
  onSetInitial: (statusId: string) => void;
  onEditStatus: () => void;
  onToggleArchive: (statusId: string) => void;
  onDeleteStatus: (statusId: string) => void;
  onToggleGlobal: (statusId: string, enabled: boolean) => void;
  onConnect: (from: string, to: string) => void;
}

export interface TransitionInspectorActions {
  onDeleteTransition: (transitionId: string) => void;
  onLabelChange: (transitionId: string, label: string) => void;
  onRequiresReasonChange: (transitionId: string, requiresReason: boolean) => void;
}

interface WorkflowInspectorProps extends StatusInspectorActions, TransitionInspectorActions {
  workflow: WorkflowSettings;
  status: WorkflowStatus | null;
  transition: WorkflowTransition | null;
  compact: boolean;
  onSelectTransition: (transitionId: string) => void;
  onClose: () => void;
}

function TransitionChip({
  workflow,
  transition,
  direction,
  onSelect,
  onDelete,
}: {
  workflow: WorkflowSettings;
  transition: WorkflowTransition;
  direction: 'incoming' | 'outgoing';
  onSelect: (transitionId: string) => void;
  onDelete: (transitionId: string) => void;
}) {
  const otherId = direction === 'outgoing' ? transition.to : transition.from;
  const otherLabel = getStatusLabel(workflow, otherId);
  const isGlobal = transition.from === ANY_TRANSITION_SOURCE;
  const text = direction === 'outgoing' ? `To ${otherLabel}` : `From ${otherLabel}`;
  return (
    <span className="inline-flex items-center rounded-md border bg-muted/50 text-xs">
      <button
        type="button"
        onClick={() => onSelect(transition.id)}
        className="inline-flex items-center gap-1.5 rounded-l-md py-1 pl-2.5 pr-1.5 hover:bg-accent hover:text-accent-foreground focus-visible:focus-ring"
        aria-label={`Select transition ${describeTransition(workflow, transition)}`}
      >
        {isGlobal ? (
          <CornerRightDown className="size-3 opacity-70" aria-hidden />
        ) : (
          <ArrowRight className="size-3 opacity-70" aria-hidden />
        )}
        <span>
          {transition.label ? `${transition.label} · ` : ''}
          {text}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onDelete(transition.id)}
        className="rounded-r-md py-1 pl-1 pr-2 text-muted-foreground hover:text-destructive focus-visible:focus-ring"
        aria-label={`Remove transition ${describeTransition(workflow, transition)}`}
      >
        <Trash2 className="size-3" aria-hidden />
      </button>
    </span>
  );
}

function TransitionList({
  title,
  emptyText,
  transitions,
  ...chipProps
}: {
  title: string;
  emptyText: string;
  transitions: WorkflowTransition[];
  workflow: WorkflowSettings;
  direction: 'incoming' | 'outgoing';
  onSelect: (transitionId: string) => void;
  onDelete: (transitionId: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        {title} ({transitions.length})
      </span>
      {transitions.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {transitions.map((transition) => (
            <TransitionChip key={transition.id} transition={transition} {...chipProps} />
          ))}
        </div>
      )}
    </div>
  );
}

function ConnectFromHere({
  workflow,
  status,
  onConnect,
}: {
  workflow: WorkflowSettings;
  status: WorkflowStatus;
  onConnect: (from: string, to: string) => void;
}) {
  const options = getTransitionTargetOptions(workflow, status.id);
  const [target, setTarget] = useState('');
  const validTarget = options.some((s) => s.id === target) ? target : '';

  return (
    <div className="space-y-1.5">
      <Label
        htmlFor="workflow-connect-target"
        className="text-xs font-medium text-muted-foreground"
      >
        Connect from here
      </Label>
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {status.label} already connects to every active status.
        </p>
      ) : (
        <div className="flex items-center gap-2">
          <Select value={validTarget} onValueChange={setTarget}>
            <SelectTrigger id="workflow-connect-target" className="h-8 flex-1">
              <SelectValue placeholder="Choose a target status" />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            disabled={!validTarget}
            onClick={() => {
              onConnect(status.id, validTarget);
              setTarget('');
            }}
          >
            <Cable className="mr-1.5 size-3.5" />
            Connect
          </Button>
        </div>
      )}
    </div>
  );
}

function StatusInspectorBody({
  workflow,
  status,
  onSelectTransition,
  onDeleteTransition,
  ...actions
}: StatusInspectorActions & {
  workflow: WorkflowSettings;
  status: WorkflowStatus;
  onSelectTransition: (transitionId: string) => void;
  onDeleteTransition: (transitionId: string) => void;
}) {
  const outgoing = workflow.transitions.filter((t) => t.from === status.id);
  const incoming = workflow.transitions.filter((t) => t.to === status.id);
  const isInitial = workflow.initialStatusId === status.id;
  const archiveAllowed = status.archived || canArchiveStatus(workflow, status.id);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {!isInitial && canBeInitialStatus(status) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => actions.onSetInitial(status.id)}
          >
            Set as initial status
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={actions.onEditStatus}>
          <Pencil className="mr-1.5 size-3.5" />
          Edit Status
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!archiveAllowed}
          onClick={() => actions.onToggleArchive(status.id)}
          title={archiveAllowed ? undefined : 'At least one status must stay active'}
        >
          {status.archived ? (
            <ArchiveRestore className="mr-1.5 size-3.5" />
          ) : (
            <Archive className="mr-1.5 size-3.5" />
          )}
          {status.archived ? 'Restore' : 'Archive'}
        </Button>
        <Button
          type="button"
          variant="outline-destructive"
          size="sm"
          disabled={!canDeleteStatus(workflow)}
          onClick={() => actions.onDeleteStatus(status.id)}
          title={canDeleteStatus(workflow) ? undefined : 'A workflow needs at least one status'}
        >
          <Trash2 className="mr-1.5 size-3.5" />
          Delete
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border px-3 py-2">
        <div>
          <Label htmlFor="workflow-any-toggle" className="text-sm font-medium">
            Allow from any status
          </Label>
          <p className="text-xs text-muted-foreground">
            When enabled, reports in any status can move directly to {status.label}.
          </p>
        </div>
        <Switch
          id="workflow-any-toggle"
          checked={hasGlobalTransition(workflow, status.id)}
          onCheckedChange={(checked) => actions.onToggleGlobal(status.id, checked)}
        />
      </div>

      {!status.archived && (
        <ConnectFromHere
          key={status.id}
          workflow={workflow}
          status={status}
          onConnect={actions.onConnect}
        />
      )}

      <TransitionList
        title="Outgoing transitions"
        emptyText={`No outgoing transitions yet. Drag from a handle on ${status.label} to another status, or use Connect from here.`}
        transitions={outgoing}
        workflow={workflow}
        direction="outgoing"
        onSelect={onSelectTransition}
        onDelete={onDeleteTransition}
      />
      <TransitionList
        title="Incoming transitions"
        emptyText={`No transitions lead to ${status.label} yet.`}
        transitions={incoming}
        workflow={workflow}
        direction="incoming"
        onSelect={onSelectTransition}
        onDelete={onDeleteTransition}
      />
    </div>
  );
}

function TransitionInspectorBody({
  transition,
  onDeleteTransition,
  onLabelChange,
  onRequiresReasonChange,
}: TransitionInspectorActions & { transition: WorkflowTransition }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="workflow-transition-label">Transition Label</Label>
        <div className="flex items-center gap-2">
          <Input
            id="workflow-transition-label"
            className="flex-1"
            value={transition.label ?? ''}
            onChange={(event) => onLabelChange(transition.id, event.target.value)}
            placeholder="e.g. Start Work, Send to QA"
          />
          <Button
            type="button"
            variant="outline-destructive"
            className="shrink-0"
            onClick={() => onDeleteTransition(transition.id)}
          >
            <Trash2 aria-hidden />
            Delete
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          People see this name when they change the status of a report.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border px-3 py-2">
        <div>
          <Label htmlFor="workflow-reason-toggle" className="text-sm font-medium">
            Ask for a reason
          </Label>
          <p className="text-xs text-muted-foreground">
            The report moves only after a reason is given. Reporters never see it.
          </p>
        </div>
        <Switch
          id="workflow-reason-toggle"
          checked={Boolean(transition.requiresReason)}
          onCheckedChange={(checked) => onRequiresReasonChange(transition.id, checked)}
        />
      </div>
    </div>
  );
}

function InspectorTitle({
  workflow,
  status,
  transition,
}: {
  workflow: WorkflowSettings;
  status: WorkflowStatus | null;
  transition: WorkflowTransition | null;
}) {
  if (transition) {
    return (
      <span className="flex items-center gap-2 text-sm font-medium">
        <ArrowRightLeft className="size-4 text-primary" aria-hidden />
        <span>{describeTransition(workflow, transition)}</span>
      </span>
    );
  }
  if (!status) return null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{status.label}</span>
      <span className="font-mono text-xs text-muted-foreground">{status.id}</span>
      {workflow.initialStatusId === status.id && (
        <Badge variant="secondary" className="text-xs">
          Initial status
        </Badge>
      )}
      {status.archived && (
        <Badge variant="outline" className="text-xs">
          Archived
        </Badge>
      )}
    </span>
  );
}

export function WorkflowInspector({
  workflow,
  status,
  transition,
  compact,
  onSelectTransition,
  onClose,
  onDeleteTransition,
  onLabelChange,
  onRequiresReasonChange,
  ...statusActions
}: WorkflowInspectorProps) {
  const open = Boolean(status || transition);
  const kind = transition ? 'transition' : 'status';
  const closeLabel = `Close ${kind} inspector`;

  let body: ReactNode = null;
  if (transition) {
    body = (
      <TransitionInspectorBody
        transition={transition}
        onDeleteTransition={onDeleteTransition}
        onLabelChange={onLabelChange}
        onRequiresReasonChange={onRequiresReasonChange}
      />
    );
  } else if (status) {
    body = (
      <StatusInspectorBody
        workflow={workflow}
        status={status}
        onSelectTransition={onSelectTransition}
        onDeleteTransition={onDeleteTransition}
        {...statusActions}
      />
    );
  }

  if (compact) {
    return (
      <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
        <SheetContent
          side="bottom"
          closeLabel={closeLabel}
          className="max-h-[75dvh] overflow-y-auto rounded-t-lg p-4"
          data-testid="workflow-inspector"
        >
          <SheetHeader className="pr-8 text-left">
            <SheetTitle asChild>
              <div>
                <InspectorTitle workflow={workflow} status={status} transition={transition} />
              </div>
            </SheetTitle>
            <SheetDescription className="sr-only">
              {transition ? 'Edit the selected transition' : 'Edit the selected status'}
            </SheetDescription>
          </SheetHeader>
          {body}
        </SheetContent>
      </Sheet>
    );
  }

  if (!open) return null;

  return (
    <div
      role="region"
      aria-label={kind === 'transition' ? 'Transition inspector' : 'Status inspector'}
      data-testid="workflow-inspector"
      className="absolute right-3 top-3 left-3 z-10 ml-auto max-h-[calc(100%-1.5rem)] max-w-md space-y-3 overflow-y-auto rounded-lg border bg-card/95 p-4 shadow-lg backdrop-blur-xs sm:left-auto sm:w-full"
    >
      <div className="flex items-start justify-between gap-2">
        <InspectorTitle workflow={workflow} status={status} transition={transition} />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mr-1 -mt-1 size-8 shrink-0"
          onClick={onClose}
          aria-label={closeLabel}
        >
          <X className="size-4" />
        </Button>
      </div>
      {body}
    </div>
  );
}
