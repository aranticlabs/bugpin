import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Inbox, Star } from 'lucide-react';
import { toast } from 'sonner';
import { api, isApiError } from '../../api/client';
import { useFeedbackReview } from '../../hooks/useFeedbackReview';
import { ReportCategoryBadge } from '../../components/report/ReportCategoryBadge';
import { useAuth } from '../../contexts/AuthContext';
import { reportOriginState } from '../../lib/reportOrigin';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox } from '../../components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import { Spinner } from '../../components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { LoadError } from '../../components/dashboard/LoadError';
import type { FeedbackEntry, FeedbackPage as Page, FeedbackTab } from '@shared/feedback';
import type { ProjectSummary } from '@shared/types';

const TABS = {
  feedback: ['Feedback', 'Review messages and ratings sent to Feedback.'],
  ratings: ['Ratings', 'See every scored submission, including ratings attached to reports.'],
  features: [
    'Feature Requests',
    'Find submissions currently classified as feature requests across Reports and Feedback.',
  ],
};
const SOURCES = { widget: 'Widget', portal: 'Reporter Portal', manual: 'Manual' };
const STATES = { new: 'New', reviewed: 'Reviewed', promoted: 'Promoted' };

interface Props {
  category: (entry: FeedbackEntry) => ReactNode;
  review: (change: { ids: string[]; reviewed: boolean }) => Promise<unknown>;
  pending: boolean;
}

export function Feedback({ category, review, pending }: Props) {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'editor';
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [selected, setSelected] = useState<string[]>([]);
  const section = params.get('tab');
  const tab: FeedbackTab = section === 'features' || section === 'ratings' ? section : 'feedback';
  const projectId = params.get('projectId') || undefined;
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const onlyNew = tab === 'feedback' && params.get('new') === 'true';
  const includePromoted = tab === 'feedback' && !onlyNew && params.get('promoted') === 'true';
  const change = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSelected([]);
    setParams(next);
  };
  const { data: projects = [] } = useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/projects/summaries')).data.projects,
  });
  const filters = { projectId, tab, page, includePromoted, onlyNew };
  const query = useQuery({
    queryKey: ['feedback', 'submissions', user?.id, filters],
    queryFn: async () =>
      (await api.get<{ submissions: Page }>('/dashboard/submissions', { params: filters })).data
        .submissions,
    enabled: !!user,
    refetchInterval: 30000,
  });
  const unavailable =
    !!projectId && isApiError(query.error) && query.error.response?.status === 404;
  const data = unavailable ? undefined : query.data;
  const chosen =
    data?.entries.filter(
      (entry) =>
        selected.includes(entry.id) && (entry.review === 'new' || entry.review === 'reviewed')
    ) ?? [];
  const apply = async (ids: string[], reviewed: boolean) => {
    try {
      await review({ ids, reviewed });
      setSelected([]);
      toast.success(reviewed ? 'Marked as reviewed' : 'Returned to New');
    } catch {
      toast.error('Could not update feedback. Refresh and try again.');
    }
  };
  const origin = reportOriginState({
    path: location.pathname + location.search,
    label: 'Feedback',
  });
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => change({ tab: value, new: undefined, promoted: undefined })}
      className="min-w-0 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Feedback</h1>
        <Select
          value={projectId ?? 'all'}
          onValueChange={(value) => change({ projectId: value === 'all' ? undefined : value })}
        >
          <SelectTrigger aria-label="Filter by project" className="w-48">
            <SelectValue>{unavailable ? 'Project unavailable' : undefined}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects
              .filter((p) => !p.licenseLocked)
              .map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      <TabsList variant="line" aria-label="Feedback workspace">
        {Object.entries(TABS).map(([key, [label]]) => (
          <TabsTrigger key={key} value={key}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">{TABS[tab][1]}</p>
          {tab === 'feedback' && (
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={onlyNew}
                  onCheckedChange={(value) =>
                    change({ new: value ? 'true' : undefined, promoted: undefined })
                  }
                />
                Needs review
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={includePromoted}
                  onCheckedChange={(value) =>
                    change({ promoted: value ? 'true' : undefined, new: undefined })
                  }
                />
                Include promoted
              </label>
            </div>
          )}
        </div>
        {canEdit && chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{chosen.length} selected</span>
            {([true, false] as const).map((reviewed) => {
              const ids = chosen
                .filter((item) => item.review === (reviewed ? 'new' : 'reviewed'))
                .map((item) => item.id);
              return (
                ids.length > 0 && (
                  <Button
                    key={String(reviewed)}
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => apply(ids, reviewed)}
                  >
                    {reviewed ? 'Mark reviewed' : 'Return to New'} ({ids.length})
                  </Button>
                )
              );
            })}
          </div>
        )}
        {unavailable ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-10 text-sm">
            <p>This project is unavailable.</p>
            <Button variant="outline" size="sm" onClick={() => change({ projectId: undefined })}>
              Show all projects
            </Button>
          </div>
        ) : !data ? (
          query.isError ? (
            <LoadError what="feedback" onRetry={() => query.refetch()} />
          ) : (
            <Spinner label="Loading feedback" />
          )
        ) : (
          <>
            <Card className="min-w-0 gap-0 divide-y py-0">
              {!data.entries.length && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <Inbox className="size-8 text-muted-foreground" aria-hidden />
                  <h2 className="font-medium">
                    {onlyNew ? 'All caught up' : `No matching ${TABS[tab][0].toLowerCase()}`}
                  </h2>
                  <p className="max-w-md text-sm text-muted-foreground">
                    {onlyNew
                      ? 'New submissions that need review will appear here.'
                      : tab === 'ratings'
                        ? 'Ratings from the widget, Reporter Portal and manual submissions will appear here.'
                        : tab === 'features'
                          ? 'Submissions with a Feature Request category will appear here.'
                          : 'Choose Feedback as the destination for a category to collect submissions here.'}
                  </p>
                  {user?.role === 'admin' && (
                    <Button asChild size="sm" variant="outline" className="mt-2">
                      <Link to="/settings/priorities-channels?tab=categories">
                        Configure categories
                      </Link>
                    </Button>
                  )}
                </div>
              )}
              {data.entries.map((item) => {
                const editable = canEdit && (item.review === 'new' || item.review === 'reviewed');
                const path = '/reports/' + item.id;
                return (
                  <div key={item.id} className="flex min-w-0 items-start gap-3 p-4">
                    {editable && (
                      <Checkbox
                        className="mt-1"
                        aria-label={`Select ${item.title}`}
                        checked={selected.includes(item.id)}
                        onCheckedChange={(value) =>
                          setSelected((current) =>
                            value ? [...current, item.id] : current.filter((id) => id !== item.id)
                          )
                        }
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Link
                          to={path}
                          state={origin}
                          className="min-w-0 font-medium wrap-anywhere hover:underline"
                        >
                          {item.title}
                        </Link>
                        {item.rating !== null && (
                          <span className="flex items-center gap-1 text-sm">
                            <Star className="size-4 text-amber-500" aria-hidden />
                            {item.rating}/5
                          </span>
                        )}
                        {item.review && (
                          <Badge variant={item.review === 'new' ? 'default' : 'secondary'}>
                            {STATES[item.review]}
                          </Badge>
                        )}
                        {category(item)}
                      </div>
                      {item.message && (
                        <p className="line-clamp-3 text-sm wrap-anywhere">{item.message}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground wrap-anywhere">
                        <span>{item.projectName}</span>
                        <time dateTime={item.createdAt}>
                          {new Date(item.createdAt).toLocaleString()}
                        </time>
                        <span>{SOURCES[item.source]}</span>
                        <span>
                          {item.invitationId || item.invitationQuestion
                            ? `Invited · ${item.invitationId ?? item.invitationQuestion}`
                            : 'Voluntary'}
                        </span>
                        {item.originalCategoryLabel && (
                          <span>Submitted as {item.originalCategoryLabel}</span>
                        )}
                        {item.review === 'promoted' && (
                          <Link to={path} state={origin} className="text-primary hover:underline">
                            View report
                          </Link>
                        )}
                        {editable && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="sm:ml-auto"
                            disabled={pending}
                            onClick={() => apply([item.id], item.review === 'new')}
                          >
                            {item.review === 'new' ? 'Mark reviewed' : 'Return to New'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </Card>
            {(page > 1 || data.total > data.pageSize) && (
              <div className="flex flex-wrap items-center justify-end gap-3 text-sm">
                <span>
                  {data.total} submissions · Page {page}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => change({ page: String(page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page * data.pageSize >= data.total}
                  onClick={() => change({ page: String(page + 1) })}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </TabsContent>
    </Tabs>
  );
}

export function FeedbackPage() {
  const review = useFeedbackReview();
  return (
    <Feedback
      review={review.mutateAsync}
      pending={review.isPending}
      category={(item) => (
        <ReportCategoryBadge
          projectId={item.projectId}
          categoryId={item.categoryId ?? undefined}
          originalCategoryId={item.originalCategoryId ?? undefined}
          originalCategoryLabel={item.originalCategoryLabel ?? undefined}
        />
      )}
    />
  );
}
