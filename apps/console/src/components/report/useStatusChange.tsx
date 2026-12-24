import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  TRANSITION_REASON_MAX_LENGTH,
  findTransition,
  getStatusLabelFromWorkflow,
  getTransitionName,
  type WorkflowSettings,
} from '@shared/workflow';
import { useWorkflow, workflowKeys } from '../../hooks/useWorkflow';
import { apiErrorCode } from '../../lib/apiError';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';

interface StatusChangeReport {
  title?: string;
  projectId: string;
  status: string;
}

interface ReasonRequest {
  id: number;
  title: string;
  description: string;
  /** Sends the change with the reason that was entered */
  submit: (reason: string) => void;
}

function stepName(workflow: WorkflowSettings, from: string, to: string): string {
  const transition = findTransition(workflow, from, to);
  return (
    (transition && getTransitionName(transition)) ??
    `Move to ${getStatusLabelFromWorkflow(workflow, to)}`
  );
}

function ReasonForm({
  request,
  onSubmit,
  onCancel,
}: {
  request: ReasonRequest;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // The dialog is rendered inside the page, whose own forms must not react to this one.
    event.stopPropagation();
    const text = reason.trim();
    if (text) onSubmit(text);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{request.title}</DialogTitle>
        <DialogDescription>{request.description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="transition-reason">Reason</Label>
        <Textarea
          id="transition-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={TRANSITION_REASON_MAX_LENGTH}
          rows={4}
          autoFocus
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!reason.trim()}>
          {request.title}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Sends status changes, after asking for a reason when a report's workflow step needs one.
 * `retry` handles a server that asks for a reason because the workflow changed in the meantime.
 */
export function useStatusChange(): {
  changeStatus: (
    reports: readonly StatusChangeReport[],
    status: string,
    send: (reason: string | undefined) => void
  ) => void;
  /** Asks for the reason and sends again when the error says one is missing */
  retryWithReason: (
    error: unknown,
    reports: readonly StatusChangeReport[],
    status: string,
    send: (reason: string) => void
  ) => boolean;
  /** Whether changing these reports to the status asks for a reason first */
  needsReason: (reports: readonly StatusChangeReport[], status: string) => boolean;
  reasonDialog: ReactNode;
} {
  const queryClient = useQueryClient();
  const { workflowForProject } = useWorkflow();
  // A server can ask for a reason while another dialog is open, so requests wait their turn.
  const [requests, setRequests] = useState<readonly ReasonRequest[]>([]);
  const nextId = useRef(0);
  const request = requests[0] ?? null;
  const closeRequest = () => setRequests((current) => current.slice(1));
  // Keeps the text on screen while the dialog fades out.
  const lastRequest = useRef<ReasonRequest | null>(null);
  if (request) lastRequest.current = request;
  const shown = request ?? lastRequest.current;

  const askingReports = (reports: readonly StatusChangeReport[], status: string) =>
    reports.filter(
      (report) =>
        findTransition(workflowForProject(report.projectId), report.status, status)?.requiresReason
    );

  const ask = (
    reports: readonly StatusChangeReport[],
    asking: number,
    status: string,
    submit: (reason: string) => void,
    retriedTitle?: string
  ) => {
    const names = new Set(
      reports
        .filter((report) => report.status !== status)
        .map((report) => stepName(workflowForProject(report.projectId), report.status, status))
    );
    const [first] = names;
    const target = reports[0] && workflowForProject(reports[0].projectId);
    const id = nextId.current++;
    const added: ReasonRequest = {
      id,
      title:
        names.size === 1 && first
          ? first
          : `Move to ${target ? getStatusLabelFromWorkflow(target, status) : status}`,
      description:
        reports.length > 1 && asking > 0 && asking < reports.length
          ? `${asking} of the ${reports.length} reports ${asking === 1 ? 'needs' : 'need'} a reason. Only your team can see it.`
          : retriedTitle
            ? `"${retriedTitle}" needs a reason for this step. Only your team can see it.`
            : 'Give a reason for this step. Only your team can see it.',
      submit,
    };
    setRequests((current) => [...current, added]);
  };

  return {
    needsReason: (reports, status) => askingReports(reports, status).length > 0,
    changeStatus: (reports, status, send) => {
      const asking = askingReports(reports, status).length;
      if (asking > 0) ask(reports, asking, status, send);
      else send(undefined);
    },
    retryWithReason: (error, reports, status, send) => {
      if (apiErrorCode(error) !== 'TRANSITION_REASON_REQUIRED') return false;
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all });
      ask(reports, 0, status, send, reports.length === 1 ? reports[0].title : undefined);
      return true;
    },
    reasonDialog: (
      <Dialog open={request !== null} onOpenChange={(open) => !open && closeRequest()}>
        <DialogContent className="max-w-md">
          {shown && (
            <ReasonForm
              key={shown.id}
              request={shown}
              onCancel={closeRequest}
              onSubmit={(reason) => {
                if (!request) return;
                closeRequest();
                request.submit(reason);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    ),
  };
}
