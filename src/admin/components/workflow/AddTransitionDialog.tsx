import { useState } from 'react';
import { ANY_TRANSITION_SOURCE, type WorkflowSettings } from '@shared/workflow';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { getStatusLabel, getTransitionTargetOptions } from './workflowGraph';

interface AddTransitionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workflow: WorkflowSettings;
  initialFrom: string;
  onSubmit: (from: string, to: string, label: string) => void;
}

export function AddTransitionDialog({
  open,
  onOpenChange,
  workflow,
  initialFrom,
  onSubmit,
}: AddTransitionDialogProps) {
  const sourceStatuses = workflow.statuses.filter((s) => !s.archived);
  const [from, setFrom] = useState(initialFrom);
  const targets = getTransitionTargetOptions(workflow, from);
  const [to, setTo] = useState(() => targets[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const validTo = targets.some((s) => s.id === to) ? to : '';

  const handleFromChange = (next: string) => {
    setFrom(next);
    const nextTargets = getTransitionTargetOptions(workflow, next);
    if (!nextTargets.some((s) => s.id === to)) setTo(nextTargets[0]?.id ?? '');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Transition</DialogTitle>
          <DialogDescription>
            Allow reports to move from a specific status (or any status) to a target status.
          </DialogDescription>
        </DialogHeader>
        <DialogBody contentClassName="space-y-4 py-1">
          <div className="space-y-2">
            <Label htmlFor="new-transition-from">From Status</Label>
            <Select value={from} onValueChange={handleFromChange}>
              <SelectTrigger id="new-transition-from">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY_TRANSITION_SOURCE}>Any status (global)</SelectItem>
                {sourceStatuses.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-transition-to">To Status</Label>
            <Select value={validTo} onValueChange={setTo} disabled={targets.length === 0}>
              <SelectTrigger id="new-transition-to">
                <SelectValue placeholder="No status available" />
              </SelectTrigger>
              <SelectContent>
                {targets.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {targets.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {getStatusLabel(workflow, from)} already has a transition to every active status.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-transition-label">Label (optional)</Label>
            <Input
              id="new-transition-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Start Work"
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={!validTo} onClick={() => onSubmit(from, validTo, label)}>
            Add Transition
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
