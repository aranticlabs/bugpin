import type { ReactNode } from 'react';
import { UserAvatar } from './UserAvatar';
import { Link } from 'react-router-dom';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ArrowRight, Check, CircleCheck, UserPlus } from 'lucide-react';
import { api } from '../../api/client';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Spinner } from '../ui/spinner';
import { ReportPriorityLabel, ReportStatusLabel } from '../report/ReportStatusPriority';
import { StatusMenu } from '../report/StatusMenu';
import { useStatusChange } from '../report/useStatusChange';
import { LoadError } from './LoadError';
import { reportOriginState } from '../../lib/reportOrigin';
import { DASHBOARD_ORIGIN, daysSince, formatTimeAgo } from '../../lib/dashboard';
import { useWorkflow } from '../../hooks/useWorkflow';
import { useUpdateDashboardReport, type DashboardReportList } from '../../hooks/useDashboard';
import { getNextSteps } from '@shared/workflow';
import {
  ASSIGNED_TO_ME_FILTER,
  type DashboardAttentionItem,
  type Report,
  type User,
} from '@shared/types';

type ReportListQuery = Pick<UseQueryResult<DashboardReportList>, 'data' | 'isError' | 'refetch'>;

function ReportRow({
  id,
  title,
  detail,
  priority,
  trailing,
}: {
  id: string;
  title: string;
  detail: string;
  priority: Report['priority'];
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 px-6 py-3 transition-colors hover:bg-primary-tint sm:flex-row sm:items-center sm:gap-3">
      <Link
        to={`/reports/${id}`}
        state={reportOriginState(DASHBOARD_ORIGIN)}
        className="min-w-0 flex-1 rounded-sm focus-visible:focus-ring"
      >
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </Link>
      <div className="flex shrink-0 items-center gap-4">
        <ReportPriorityLabel priority={priority} />
        {trailing}
      </div>
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <CircleCheck className="size-8 text-success" />
      <p className="font-medium">{title}</p>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function attentionDetail(item: DashboardAttentionItem): string {
  switch (item.reason) {
    case 'reopened':
      return `Reopened ${formatTimeAgo(item.since)}`;
    case 'unassigned':
      return `Unassigned · received ${formatTimeAgo(item.since)}`;
    case 'stale':
      return `No update for ${daysSince(item.since)} days`;
  }
}

function AssignMenu({ reportId, currentUserId }: { reportId: string; currentUserId: string }) {
  const update = useUpdateDashboardReport();
  const { data: users = [] } = useQuery({
    queryKey: ['assignable-users'],
    queryFn: async () => (await api.get('/users/assignable')).data.users as User[],
  });
  const others = users.filter((user) => user.id !== currentUserId);
  const assign = (assignedTo: string) => update.mutate({ id: reportId, assignedTo });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-7" disabled={update.isPending}>
          <UserPlus />
          Assign
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => assign(currentUserId)}>Assign to me</DropdownMenuItem>
        {others.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">Team</DropdownMenuLabel>
            {others.map((user) => (
              <DropdownMenuItem key={user.id} onSelect={() => assign(user.id)}>
                {user.name}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NeedsAttentionList({
  items,
  canEdit,
  currentUserId,
}: {
  items: DashboardAttentionItem[];
  canEdit: boolean;
  currentUserId: string;
}) {
  if (items.length === 0) {
    return <EmptyState title="All clear" description="Nothing needs attention right now." />;
  }
  return (
    <div className="divide-y">
      {items.map((item) => (
        <ReportRow
          key={item.id}
          id={item.id}
          title={item.title}
          priority={item.priority}
          detail={`${item.projectName} · ${attentionDetail(item)}`}
          trailing={
            item.assignee ? (
              <UserAvatar
                id={item.assignee.id}
                name={item.assignee.name}
                avatarUrl={item.assignee.avatarUrl}
                showName
              />
            ) : canEdit ? (
              <AssignMenu reportId={item.id} currentUserId={currentUserId} />
            ) : (
              <span className="text-xs text-muted-foreground">Unassigned</span>
            )
          }
        />
      ))}
    </div>
  );
}

function AssignedList({
  query,
  resolveXp,
}: {
  query: ReportListQuery;
  /** XP each report would earn when resolved now; null when gamification is off */
  resolveXp: Record<string, number> | null;
}) {
  const { workflowForProject } = useWorkflow();
  const { changeStatus, retryWithReason, reasonDialog } = useStatusChange();
  const reports = query.data?.reports;
  const update = useUpdateDashboardReport((error, { id, status }) => {
    const report = reports?.find((item) => item.id === id);
    if (!report || !status) return false;
    return retryWithReason(error, [report], status, (reason) =>
      update.mutate({ id, status, reason })
    );
  });
  const moveTo = (report: Report, status: string) =>
    changeStatus([report], status, (reason) => update.mutate({ id: report.id, status, reason }));
  if (!reports && query.isError) {
    return <LoadError what="your assigned reports" onRetry={() => void query.refetch()} />;
  }
  if (!reports) return <Spinner className="mx-auto my-10 text-primary" label="Loading" />;
  if (reports.length === 0) {
    return (
      <>
        <EmptyState title="Your queue is clear" description="Nothing assigned to you right now." />
        {reasonDialog}
      </>
    );
  }
  return (
    <div className="divide-y">
      {reports.map((report) => {
        const xp = resolveXp?.[report.id] ?? 0;
        const workflow = workflowForProject(report.projectId);
        const canResolve = getNextSteps(workflow, report.status).some(
          (step) => step.status.id === 'resolved'
        );
        const saving = update.isPending && update.variables?.id === report.id;
        return (
          <ReportRow
            key={report.id}
            id={report.id}
            title={report.title}
            priority={report.priority}
            detail={`${report.projectName ?? 'Project'} · received ${formatTimeAgo(report.createdAt)}`}
            trailing={
              canResolve ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={saving}
                  onClick={() => moveTo(report, 'resolved')}
                >
                  <Check />
                  Resolve
                  {xp > 0 && <span className="text-xs text-muted-foreground">+{xp} XP</span>}
                </Button>
              ) : (
                <StatusMenu
                  status={report.status}
                  savedStatus={report.status}
                  workflow={workflow}
                  projectId={report.projectId}
                  disabled={saving}
                  className="h-7 w-auto"
                  onSelect={(status) => moveTo(report, status)}
                />
              )
            }
          />
        );
      })}
      {reasonDialog}
    </div>
  );
}

function RecentReportsTable({ query }: { query: ReportListQuery }) {
  const reports = query.data?.reports;
  if (!reports && query.isError) {
    return <LoadError what="recent reports" onRetry={() => void query.refetch()} />;
  }
  if (!reports) return <Spinner className="mx-auto my-10 text-primary" label="Loading" />;
  if (reports.length === 0) {
    return (
      <EmptyState
        title="No reports yet"
        description="Reports appear here as soon as the widget sends the first one."
      />
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-6">Report</TableHead>
          <TableHead className="hidden lg:table-cell">Project</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead className="hidden md:table-cell">Assignee</TableHead>
          <TableHead className="pr-6 text-right">Received</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reports.map((report) => (
          <TableRow key={report.id}>
            <TableCell className="max-w-0 pl-6 sm:max-w-none">
              <Link
                to={`/reports/${report.id}`}
                state={reportOriginState(DASHBOARD_ORIGIN)}
                className="block"
              >
                <p className="truncate font-medium hover:underline">{report.title}</p>
                <p className="truncate text-xs text-muted-foreground">{report.metadata?.url}</p>
              </Link>
            </TableCell>
            <TableCell className="hidden text-muted-foreground lg:table-cell">
              {report.projectName}
            </TableCell>
            <TableCell>
              <ReportStatusLabel status={report.status} />
            </TableCell>
            <TableCell>
              <ReportPriorityLabel priority={report.priority} />
            </TableCell>
            <TableCell className="hidden md:table-cell">
              {report.assignee ? (
                <div className="flex items-center gap-2">
                  <UserAvatar
                    id={report.assignee.id}
                    name={report.assignee.name}
                    avatarUrl={report.assignee.avatarUrl}
                    showName
                  />
                  <span className="text-sm">{report.assignee.name}</span>
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">Unassigned</span>
              )}
            </TableCell>
            <TableCell className="pr-6 text-right text-muted-foreground">
              {formatTimeAgo(report.createdAt)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function reportsUrl(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]))
  ).toString();
  return query ? `/reports?${query}` : '/reports';
}

function ListFooter({
  shown,
  total,
  to,
  label,
}: {
  shown: number;
  total: number;
  to: string;
  label: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-t px-6 py-3">
      <p className="text-xs text-muted-foreground">
        {total > shown ? `Showing ${shown} of ${total}` : ''}
      </p>
      <Button variant="ghost" size="sm" asChild>
        <Link to={to}>
          {label}
          <ArrowRight />
        </Link>
      </Button>
    </div>
  );
}

export function ReportListsCard({
  needsAttention,
  needsAttentionTotal,
  assigned,
  recent,
  projectId,
  canEdit,
  resolveXp,
  currentUserId,
}: {
  needsAttention: DashboardAttentionItem[];
  needsAttentionTotal: number;
  assigned: ReportListQuery;
  recent: ReportListQuery;
  projectId?: string;
  canEdit: boolean;
  resolveXp: Record<string, number> | null;
  currentUserId: string;
}) {
  return (
    <Card className="gap-0 pb-0">
      <Tabs defaultValue="attention" className="gap-0">
        <CardHeader className="border-b pb-4">
          <TabsList className="w-fit">
            <TabsTrigger value="attention">
              Needs attention
              <Badge variant="secondary" size="sm" className="ml-1">
                {needsAttentionTotal}
              </Badge>
            </TabsTrigger>
            {canEdit && (
              <TabsTrigger value="mine">
                Assigned to you
                <Badge variant="secondary" size="sm" className="ml-1">
                  {assigned.data?.total ?? 0}
                </Badge>
              </TabsTrigger>
            )}
            <TabsTrigger value="recent">Recent</TabsTrigger>
          </TabsList>
        </CardHeader>
        <CardContent className="p-0">
          <TabsContent value="attention" className="mt-0">
            <NeedsAttentionList
              items={needsAttention}
              canEdit={canEdit}
              currentUserId={currentUserId}
            />
            <ListFooter
              shown={needsAttention.length}
              total={needsAttentionTotal}
              to={reportsUrl({
                statusCategory: 'open',
                sort: 'priority',
                dir: 'desc',
                projectId,
              })}
              label="View open reports"
            />
          </TabsContent>
          {canEdit && (
            <TabsContent value="mine" className="mt-0">
              <AssignedList query={assigned} resolveXp={resolveXp} />
              <ListFooter
                shown={assigned.data?.reports.length ?? 0}
                total={assigned.data?.total ?? 0}
                to={reportsUrl({
                  assignedTo: ASSIGNED_TO_ME_FILTER,
                  statusCategory: 'open',
                  projectId,
                })}
                label="View all assigned to you"
              />
            </TabsContent>
          )}
          <TabsContent value="recent" className="mt-0">
            <RecentReportsTable query={recent} />
            <ListFooter
              shown={recent.data?.reports.length ?? 0}
              total={recent.data?.total ?? 0}
              to={reportsUrl({ projectId })}
              label="View all reports"
            />
          </TabsContent>
        </CardContent>
      </Tabs>
    </Card>
  );
}
