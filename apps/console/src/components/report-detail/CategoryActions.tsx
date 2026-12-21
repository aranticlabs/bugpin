import { useState } from 'react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Submission, User } from '@shared/types';
import { getDefaultPriorityId } from '@shared/priorities';
import { getDefaultStatusId } from '@shared/workflow';
import { api, getApiErrorMessage } from '../../api/client';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import { displayCategory, useReportCategories } from '../../hooks/useReportCategories';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { Label } from '../ui/label';
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

type Option = { id: string; label: string };
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="Uncategorized" />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function CategoryActions({ report, users }: { report: Submission; users: User[] }) {
  const bundle = useReportCategories();
  const settings = bundle?.projectCategories[report.projectId] ?? bundle?.categories;
  const { workflow, visibleStatuses } = useWorkflow(report.projectId);
  const { priorities, visiblePriorities } = usePriorities(report.projectId);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(report.categoryId ?? '');
  const [title, setTitle] = useState(report.title);
  const [description, setDescription] = useState(report.description ?? '');
  const [priority, setPriority] = useState('');
  const [status, setStatus] = useState('');
  const [assignee, setAssignee] = useState('default');
  const choices =
    settings?.categories.filter((item) => !item.archived || item.id === report.categoryId) ?? [];
  const categories: Option[] = choices.map(({ id, label }) => ({ id, label }));
  if (report.categoryId && !categories.some((item) => item.id === report.categoryId))
    categories.push({ id: report.categoryId, label: displayCategory(bundle, report).label });
  const save = useMutation({
    mutationFn: async (action: { categoryId: string } | 'promote') => {
      if (action !== 'promote') return api.patch(`/reports/${report.id}/category`, action);
      return api.post(`/reports/${report.id}/promote`, {
        title: title.trim(),
        description,
        categoryId: category || undefined,
        status: status || undefined,
        priority: priority || undefined,
        assignedTo: assignee === 'default' ? undefined : assignee === 'none' ? null : assignee,
      });
    },
    onSuccess: (_, action) => {
      for (const key of [
        'report',
        'reports',
        'report-history',
        'feedback',
        'dashboard',
        'recent-reports',
        'dashboard-stats',
        'projects',
      ])
        void client.invalidateQueries({ queryKey: [key] });
      setOpen(false);
      toast.success(
        action === 'promote'
          ? 'Promoted to Reports. It no longer appears in Feedback.'
          : 'Category updated'
      );
    },
    onError: (error) => toast.error(getApiErrorMessage(error, 'Could not update submission')),
  });
  return (
    <>
      {!!categories.length && (
        <Choice
          label="Category"
          value={report.categoryId ?? ''}
          options={categories}
          onChange={(categoryId) => save.mutate({ categoryId })}
        />
      )}
      {report.status === null && (
        <Dialog open={open} onOpenChange={setOpen}>
          <Button
            className="w-full"
            disabled={save.isPending}
            onClick={() => {
              setCategory(report.categoryId ?? '');
              setTitle(report.title);
              setDescription(report.description ?? '');
              setStatus('');
              setPriority('');
              setAssignee('default');
              setOpen(true);
            }}
          >
            Promote to report
          </Button>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Promote to report</DialogTitle>
              <DialogDescription>
                Promotion is permanent. The same item enters the project workflow and triggers
                configured report notifications and integrations. Its original content, rating,
                files and conversation are preserved.
              </DialogDescription>
            </DialogHeader>
            <DialogBody contentClassName="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="promotion-title">Title</Label>
                <Input
                  id="promotion-title"
                  value={title}
                  minLength={4}
                  maxLength={500}
                  required
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="promotion-description">Description</Label>
                <Textarea
                  id="promotion-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              {!!categories.length && (
                <Choice
                  label="Category"
                  value={category}
                  options={categories}
                  onChange={setCategory}
                />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice
                  label="Status"
                  value={status || getDefaultStatusId(workflow)}
                  options={visibleStatuses.filter((item) => item.category === 'open')}
                  onChange={setStatus}
                />
                <Choice
                  label="Priority"
                  value={priority || report.priority || getDefaultPriorityId(priorities)}
                  options={
                    report.priority && !visiblePriorities.some((p) => p.id === report.priority)
                      ? [...visiblePriorities, { id: report.priority, label: report.priority }]
                      : visiblePriorities
                  }
                  onChange={setPriority}
                />
              </div>
              <Choice
                label="Assignee"
                value={assignee}
                options={[
                  { id: 'default', label: 'Use project default' },
                  { id: 'none', label: 'Unassigned' },
                  ...users.map(({ id, name }) => ({ id, label: name })),
                ]}
                onChange={setAssignee}
              />
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" disabled={save.isPending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={save.isPending || title.trim().length < 4 || title.trim().length > 500}
                onClick={() => save.mutate('promote')}
              >
                Confirm promotion
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
