import { categorySettingsPath } from '../../lib/feedbackSettings';
import { FeedbackSetup } from '../../components/dashboard/FeedbackSetup';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Check, CircleCheck, ExternalLink, Inbox, Mail, Search, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, isApiError } from '../../api/client';
import { useFeedbackReview } from '../../hooks/useFeedbackReview';
import { categoryOptions, useReportCategories } from '../../hooks/useReportCategories';
import { ReportCategoryBadge } from '../../components/report/ReportCategoryBadge';
import { RatingStars } from '../../components/feedback/RatingStars';
import { useAuth } from '../../contexts/AuthContext';
import { reportOriginState } from '../../lib/reportOrigin';
import { cn } from '../../lib/utils';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox } from '../../components/ui/checkbox';
import { Input } from '../../components/ui/input';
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
import type {
  FeedbackEntry,
  FeedbackFacets,
  FeedbackPage as Page,
  FeedbackRatingFilter,
  FeedbackStatus,
  FeedbackTab,
} from '@shared/feedback';
import type { ProjectSummary, ReportSource } from '@shared/types';

const TABS: Record<FeedbackTab, [string, string]> = {
  feedback: ['Feedback', 'Messages and ratings sent to Feedback.'],
  ratings: ['Ratings', 'Every scored submission, including ratings attached to reports.'],
  features: [
    'Feature Requests',
    'Submissions currently classified as feature requests across Reports and Feedback.',
  ],
};
const STATUS_TABS: [FeedbackStatus, string][] = [
  ['new', 'Needs review'],
  ['reviewed', 'Reviewed'],
  ['promoted', 'Promoted'],
  ['all', 'All'],
];
const SOURCES: Record<ReportSource, string> = {
  widget: 'Widget',
  portal: 'Reporter Portal',
  manual: 'Manual',
};
const STATES = { new: 'New', reviewed: 'Reviewed', promoted: 'Promoted' };
const STATE_STYLES = {
  new: 'border-transparent bg-primary/10 text-primary',
  reviewed: 'text-muted-foreground',
  promoted: 'border-transparent bg-violet-500/12 text-violet-700 dark:text-violet-300',
};
const RATINGS: [FeedbackRatingFilter, string][] = [
  ['5', 'bg-emerald-500'],
  ['4', 'bg-teal-500'],
  ['3', 'bg-slate-400'],
  ['2', 'bg-orange-500'],
  ['1', 'bg-red-500'],
];

type CategoryReference = Pick<
  FeedbackEntry,
  'projectId' | 'categoryId' | 'originalCategoryId' | 'originalCategoryLabel'
>;

interface Props {
  category: (reference: CategoryReference) => ReactNode;
  review: (change: { ids: string[]; reviewed: boolean }) => Promise<unknown>;
  pending: boolean;
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}

function dayLabel(iso: string, now: Date) {
  const date = new Date(iso);
  const start = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((start(now) - start(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function groupByDay(entries: FeedbackEntry[]) {
  const now = new Date();
  const groups: { label: string; entries: FeedbackEntry[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.createdAt, now);
    const group = groups[groups.length - 1];
    if (group?.label === label) group.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

function FacetButton({
  name,
  active,
  onClick,
  count,
  children,
}: {
  name: string;
  active: boolean;
  onClick: () => void;
  count: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={`${name} (${count})`}
      onClick={onClick}
      className={cn(
        'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:focus-ring',
        active && 'bg-primary-tint font-medium text-primary hover:bg-primary-tint'
      )}
    >
      {children}
      <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
    </button>
  );
}

function Facets({
  facets,
  rating,
  categoryId,
  source,
  category,
  categoryName,
  onChange,
}: {
  facets: FeedbackFacets;
  categoryName: (id: string) => string;
  rating?: FeedbackRatingFilter;
  categoryId?: string;
  source?: ReportSource;
  category: Props['category'];
  onChange: (changes: Record<string, string | undefined>) => void;
}) {
  const highest = Math.max(1, ...RATINGS.map(([value]) => facets.ratings[value]));
  const heading = 'mb-1.5 px-2 text-xs font-medium text-muted-foreground';
  return (
    <aside aria-label="Filters" className="hidden w-52 shrink-0 space-y-5 lg:block">
      <div>
        <h2 className={heading}>Rating</h2>
        {RATINGS.map(([value, color]) => (
          <FacetButton
            key={value}
            name={`${value} stars`}
            active={rating === value}
            count={facets.ratings[value]}
            onClick={() => onChange({ rating: rating === value ? undefined : value })}
          >
            <span className="w-7 shrink-0">{value} ★</span>
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className={cn('block h-full rounded-full', color)}
                style={{ width: `${(100 * facets.ratings[value]) / highest}%` }}
              />
            </span>
          </FacetButton>
        ))}
        <FacetButton
          name="No rating"
          active={rating === 'none'}
          count={facets.ratings.none}
          onClick={() => onChange({ rating: rating === 'none' ? undefined : 'none' })}
        >
          No rating
        </FacetButton>
      </div>
      {facets.categories.length > 0 && (
        <div>
          <h2 className={heading}>Category</h2>
          {facets.categories.map((item) => (
            <FacetButton
              key={item.id}
              name={categoryName(item.id)}
              active={categoryId === item.id}
              count={item.count}
              onClick={() => onChange({ category: categoryId === item.id ? undefined : item.id })}
            >
              {item.id === 'uncategorized' ? (
                <span className="text-muted-foreground">Uncategorized</span>
              ) : (
                category({
                  projectId: item.projectId,
                  categoryId: item.id,
                  originalCategoryId: null,
                  originalCategoryLabel: null,
                })
              )}
            </FacetButton>
          ))}
        </div>
      )}
      {facets.sources.length > 0 && (
        <div>
          <h2 className={heading}>Source</h2>
          {facets.sources.map((item) => (
            <FacetButton
              key={item.source}
              name={SOURCES[item.source]}
              active={source === item.source}
              count={item.count}
              onClick={() => onChange({ source: source === item.source ? undefined : item.source })}
            >
              {SOURCES[item.source]}
            </FacetButton>
          ))}
        </div>
      )}
    </aside>
  );
}

function CompactFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value?: string;
  options: [string, string][];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Select
      value={value ?? 'any'}
      onValueChange={(next) => onChange(next === 'any' ? undefined : next)}
    >
      <SelectTrigger aria-label={label} className="min-w-32 flex-1 sm:flex-none">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Feedback({ category, review, pending }: Props) {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'editor';
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [selected, setSelected] = useState<string[]>([]);
  const tab = pick(params.get('tab'), ['feedback', 'ratings', 'features'] as const) ?? 'feedback';
  const projectId = params.get('projectId') || undefined;
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const status: FeedbackStatus =
    tab === 'feedback'
      ? (pick(params.get('status'), ['all', 'new', 'reviewed', 'promoted'] as const) ?? 'new')
      : 'all';
  const rating = pick(params.get('rating'), ['1', '2', '3', '4', '5', 'none'] as const);
  const categoryId = params.get('category') || undefined;
  const source = pick(params.get('source'), ['widget', 'portal', 'manual'] as const);
  const search = params.get('q')?.trim() || undefined;
  const [draft, setDraft] = useState(search ?? '');
  useEffect(() => setDraft(search ?? ''), [search]);
  const narrowed = Boolean(rating || categoryId || source || search);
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
  const categoryBundle = useReportCategories();
  const { data: projects = [] } = useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/projects/summaries')).data.projects,
  });
  const filters = { projectId, tab, page, status, rating, categoryId, source, search };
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
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    change({ q: draft.trim() || undefined });
  };
  const origin = reportOriginState({
    path: location.pathname + location.search,
    label: 'Feedback',
  });
  const facets = data?.facets;
  const categoryNames = new Map(
    categoryOptions(categoryBundle, projectId ?? '', projects).map((item) => [item.id, item.label])
  );
  const categoryName = (id: string) =>
    id === 'uncategorized' ? 'Uncategorized' : (categoryNames.get(id) ?? id);
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => change({ tab: value, status: undefined })}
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
      <TabsList aria-label="Feedback workspace">
        {Object.entries(TABS).map(([key, [label]]) => (
          <TabsTrigger key={key} value={key}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="space-y-4">
        <p className="text-sm text-muted-foreground">{TABS[tab][1]}</p>
        <div
          className={cn(
            'flex flex-wrap items-end gap-2',
            tab === 'feedback' && 'justify-between shadow-[inset_0_-1px_0_var(--border)]'
          )}
        >
          {tab === 'feedback' && (
            <Tabs
              value={status}
              onValueChange={(value) => change({ status: value === 'new' ? undefined : value })}
            >
              <TabsList variant="line" aria-label="Review status" className="w-auto shadow-none">
                {STATUS_TABS.map(([value, label]) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    aria-label={facets ? `${label} (${facets.status[value]})` : undefined}
                  >
                    {label}
                    {facets && (
                      <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">
                        {facets.status[value]}
                      </span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          <form
            onSubmit={submitSearch}
            className={cn('relative min-w-48 flex-1 sm:max-w-72', tab === 'feedback' && 'pb-2')}
          >
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search feedback"
              placeholder="Search feedback"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="pl-10"
            />
          </form>
        </div>
        {(facets || narrowed) && (
          <div className={cn('flex flex-wrap items-center gap-2', !narrowed && 'lg:hidden')}>
            {facets && (
              <div className="flex w-full flex-wrap gap-2 sm:w-auto lg:hidden">
                <CompactFilter
                  label="Filter by rating"
                  value={rating}
                  onChange={(value) => change({ rating: value })}
                  options={[
                    ['any', 'Any rating'],
                    ...RATINGS.map(([value]): [string, string] => [value, `${value} stars`]),
                    ['none', 'No rating'],
                  ]}
                />
                <CompactFilter
                  label="Filter by category"
                  value={categoryId}
                  onChange={(value) => change({ category: value })}
                  options={[
                    ['any', 'All categories'],
                    ...facets.categories.map((item): [string, string] => [
                      item.id,
                      categoryName(item.id),
                    ]),
                  ]}
                />
              </div>
            )}
            {narrowed && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  change({
                    rating: undefined,
                    category: undefined,
                    source: undefined,
                    q: undefined,
                  })
                }
              >
                Clear filters
              </Button>
            )}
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
        ) : data.collection && !data.entries.length ? (
          <div className="rounded-xl border bg-card">
            <FeedbackSetup
              collection={data.collection}
              projectId={projectId}
              ratings={tab === 'ratings'}
            />
          </div>
        ) : (
          <div className="flex min-w-0 gap-6">
            <Facets
              facets={data.facets}
              rating={rating}
              categoryId={categoryId}
              source={source}
              category={category}
              categoryName={categoryName}
              onChange={change}
            />
            <div className="min-w-0 flex-1">
              {!data.entries.length &&
                (status === 'new' && !narrowed ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                    <CircleCheck className="size-8 text-success" aria-hidden />
                    <h2 className="font-medium">All caught up</h2>
                    <p className="max-w-md text-sm text-muted-foreground">
                      New submissions that need review will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                    <Inbox className="size-8 text-muted-foreground" aria-hidden />
                    <h2 className="font-medium">No matching {TABS[tab][0].toLowerCase()}</h2>
                    <p className="max-w-md text-sm text-muted-foreground">
                      {narrowed
                        ? 'Try removing a filter or changing the search.'
                        : tab === 'ratings'
                          ? 'Ratings from the widget, Reporter Portal and manual submissions will appear here.'
                          : tab === 'features'
                            ? 'Submissions with a Feature Request category will appear here.'
                            : 'Choose Feedback as the destination for a category to collect submissions here.'}
                    </p>
                    {!narrowed && user?.role === 'admin' && (
                      <Button asChild size="sm" variant="outline" className="mt-2">
                        <Link to={categorySettingsPath(projectId)}>Configure categories</Link>
                      </Button>
                    )}
                  </div>
                ))}
              {groupByDay(data.entries).map((group) => (
                <section key={group.label} aria-label={group.label} className="mb-5 last:mb-0">
                  <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground after:h-px after:flex-1 after:bg-border">
                    {group.label}
                  </h2>
                  <div className="space-y-2">
                    {group.entries.map((item) => {
                      const editable =
                        canEdit && (item.review === 'new' || item.review === 'reviewed');
                      const path = '/reports/' + item.id;
                      const text =
                        item.review === null
                          ? item.title
                          : item.message || (item.rating === null ? item.title : null);
                      const moved =
                        item.originalCategoryLabel &&
                        item.originalCategoryId &&
                        item.originalCategoryId !== item.categoryId;
                      const invitation = item.invitationId ?? item.invitationQuestion;
                      return (
                        <article
                          key={item.id}
                          className={cn(
                            'flex min-w-0 gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/15',
                            status === 'new' && item.review === 'reviewed' && 'opacity-60'
                          )}
                        >
                          {editable && (
                            <Checkbox
                              className="mt-0.5"
                              aria-label={`Select ${item.title}`}
                              checked={selected.includes(item.id)}
                              onCheckedChange={(value) =>
                                setSelected((current) =>
                                  value
                                    ? [...current, item.id]
                                    : current.filter((id) => id !== item.id)
                                )
                              }
                            />
                          )}
                          <div className="min-w-0 flex-1 space-y-1.5">
                            {(item.rating !== null || item.categoryId) && (
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                {item.rating !== null && <RatingStars rating={item.rating} />}
                                {category(item)}
                              </div>
                            )}
                            <Link
                              to={path}
                              state={origin}
                              className={cn(
                                'block rounded-sm wrap-anywhere hover:underline focus-visible:focus-ring',
                                text
                                  ? 'line-clamp-4 text-[15px] leading-relaxed'
                                  : 'text-sm italic text-muted-foreground'
                              )}
                            >
                              {text ?? 'Rating only, no written message'}
                            </Link>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground wrap-anywhere">
                              <span>{item.projectName}</span>
                              <span aria-hidden>·</span>
                              <time
                                dateTime={item.createdAt}
                                title={new Date(item.createdAt).toLocaleString()}
                              >
                                {new Date(item.createdAt).toLocaleTimeString(undefined, {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </time>
                              <span aria-hidden>·</span>
                              <span>{SOURCES[item.source]}</span>
                              {invitation && (
                                <>
                                  <span aria-hidden>·</span>
                                  <span className="inline-flex items-center gap-1">
                                    <Mail className="size-3" aria-hidden />
                                    Invited · {invitation}
                                  </span>
                                </>
                              )}
                              {moved && (
                                <>
                                  <span aria-hidden>·</span>
                                  <span>Moved from {item.originalCategoryLabel}</span>
                                </>
                              )}
                              {item.review === 'promoted' && (
                                <>
                                  <span aria-hidden>·</span>
                                  <Link
                                    to={path}
                                    state={origin}
                                    className="font-medium text-primary hover:underline"
                                  >
                                    View report
                                  </Link>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-2">
                            {item.review && (
                              <Badge variant="outline" className={STATE_STYLES[item.review]}>
                                {STATES[item.review]}
                              </Badge>
                            )}
                            <div className="flex items-center gap-0.5">
                              {editable && (
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  disabled={pending}
                                  title={item.review === 'new' ? 'Mark reviewed' : 'Return to New'}
                                  aria-label={
                                    item.review === 'new' ? 'Mark reviewed' : 'Return to New'
                                  }
                                  onClick={() => apply([item.id], item.review === 'new')}
                                >
                                  {item.review === 'new' ? <Check /> : <Undo2 />}
                                </Button>
                              )}
                              <Button
                                asChild
                                size="icon-sm"
                                variant="ghost"
                                title="Open"
                                aria-label={`Open ${item.title}`}
                              >
                                <Link to={path} state={origin}>
                                  <ExternalLink />
                                </Link>
                              </Button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
              {(page > 1 || data.total > data.pageSize) && (
                <div className="mt-4 flex flex-wrap items-center justify-end gap-3 text-sm">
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
              {canEdit && chosen.length > 0 && (
                <div className="sticky bottom-4 z-10 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl bg-foreground py-1.5 pr-1.5 pl-4 text-sm text-background shadow-lg">
                  <span className="font-medium">{chosen.length} selected</span>
                  {([true, false] as const).map((reviewed) => {
                    const ids = chosen
                      .filter((item) => item.review === (reviewed ? 'new' : 'reviewed'))
                      .map((item) => item.id);
                    return (
                      ids.length > 0 && (
                        <Button
                          key={String(reviewed)}
                          size="sm"
                          variant="ghost"
                          className="text-background hover:bg-background/15 hover:text-background"
                          disabled={pending}
                          onClick={() => apply(ids, reviewed)}
                        >
                          {reviewed ? 'Mark reviewed' : 'Return to New'} ({ids.length})
                        </Button>
                      )
                    );
                  })}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-background hover:bg-background/15 hover:text-background"
                    onClick={() => setSelected([])}
                  >
                    Clear
                  </Button>
                </div>
              )}
            </div>
          </div>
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
