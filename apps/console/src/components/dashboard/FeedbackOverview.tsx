import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import { api } from '../../api/client';
import { browserTimeZone, DASHBOARD_ORIGIN, intervalLabel } from '../../lib/dashboard';
import { reportOriginState } from '../../lib/reportOrigin';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Select, SelectTrigger, SelectValue, SelectItem, SelectContent } from '../ui/select';
import { ReportCategoryBadge } from '../report/ReportCategoryBadge';
import { Spinner } from '../ui/spinner';
import { LoadError } from './LoadError';
import { TrendChart } from './DashboardCharts';
import type { DashboardSelection } from '../../hooks/useDashboard';
import type {
  FeedbackOverview as Overview,
  FeedbackMetrics,
  FeedbackEntry,
} from '@shared/feedback';
import type { ReportSource } from '@shared/types';

const KPIS = [
  ['average', 'Average rating'],
  ['ratings', 'Ratings received'],
  ['written', 'Written feedback'],
  ['requests', 'Feature requests'],
] as const;

function percent(value: number | null) {
  return value === null ? '—' : value.toFixed(2) + '%';
}

function comparison(data: Overview, field: keyof FeedbackMetrics) {
  if (!data.previous) return 'All time';
  const current = data.current[field];
  const previous = data.previous[field];
  if (current === null || previous === null || (previous === 0 && field !== 'satisfaction'))
    return 'No comparison available';
  const change = current - previous;
  const amount =
    field === 'average'
      ? change.toFixed(2) + ' stars'
      : field === 'satisfaction'
        ? change.toFixed(2) + ' percentage points'
        : ((change * 100) / previous).toFixed(1) + '%';
  return (change > 0 ? '+' : '') + amount + ' vs previous period';
}

function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="min-w-0 max-w-full sm:w-48">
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

function Submissions({
  title,
  entries,
  empty,
  href,
}: {
  title: string;
  entries: FeedbackEntry[];
  empty: string;
  href?: string;
}) {
  return (
    <Card className="min-w-0 gap-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        {href && (
          <Link to={href} className="text-sm text-primary hover:underline">
            Open review queue
          </Link>
        )}
      </CardHeader>
      <CardContent>
        {href && (
          <p className="mb-1 text-xs text-muted-foreground">
            All dates and sources. Only the project filter applies.
          </p>
        )}
        <div className="divide-y">
          {!entries.length && <p className="py-3 text-sm text-muted-foreground">{empty}</p>}
          {entries.map((item) => (
            <Link
              key={item.id}
              state={reportOriginState(DASHBOARD_ORIGIN)}
              to={`/reports/${item.id}`}
              className="flex items-start gap-3 py-3 text-sm hover:underline"
            >
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 wrap-anywhere">{item.message || item.title}</div>
                <div className="mt-1 truncate text-xs text-muted-foreground">
                  {item.projectName} · {new Date(item.createdAt).toLocaleDateString()} ·{' '}
                  {item.invitationQuestion || item.invitationId ? 'Invited' : 'Voluntary'}
                </div>
              </div>
              {item.rating !== null && (
                <span className="flex items-center gap-1">
                  <Star className="size-4 text-amber-500" aria-hidden />
                  {item.rating}/5
                </span>
              )}
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function Bar({ value }: { value: number }) {
  return (
    <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-chart-1" style={{ width: value + '%' }} />
    </div>
  );
}

export function FeedbackOverview({ selection }: { selection: DashboardSelection }) {
  const [source, setSource] = useState('all');
  const [category, setCategory] = useState('*');
  const [invitation, setInvitation] = useState('all');
  const [invitationProjectId, invitationId] = invitation.includes(':')
    ? invitation.split(':')
    : [undefined, undefined];
  const params = {
    ...selection,
    timeZone: browserTimeZone(),
    source: source === 'all' ? undefined : source,
    categoryId: category === '*' ? undefined : category,
    invitation: invitationId || invitation === 'all' ? undefined : invitation,
    invitationId,
    invitationProjectId,
  };
  const query = useQuery({
    queryKey: ['dashboard', 'feedback', params],
    queryFn: async () =>
      (await api.get<{ overview: Overview }>('/dashboard/feedback', { params })).data.overview,
    placeholderData: keepPreviousData,
    refetchInterval: 30000,
  });
  const { data } = query;
  const total = data?.categories.reduce((sum, c) => sum + c.count, 0) ?? 0;
  const projectQuery = selection.projectId
    ? 'projectId=' + encodeURIComponent(selection.projectId) + '&'
    : '';
  return (
    <div className="space-y-4" aria-busy={query.isPlaceholderData}>
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <Filter
          label="Original category"
          value={category}
          onChange={setCategory}
          options={[
            ['*', 'All categories'],
            ...(data?.categoryOptions ?? []).map((item): [string, string] => [
              item.id,
              item.projectName ? item.label + ' · ' + item.projectName : item.label,
            ]),
          ]}
        />
        <Filter
          label="Submission source"
          value={source}
          onChange={setSource}
          options={[['all', 'All sources'], ...Object.entries(sourceLabels)]}
        />
        <Filter
          label="Invitation"
          value={invitation}
          onChange={setInvitation}
          options={[
            ['all', 'All invitations'],
            ['voluntary', 'Voluntary'],
            ['invited', 'Invited'],
            ...(data?.invitations ?? []).map((p): [string, string] => [
              p.projectId + ':' + p.id,
              p.projectName + ' · ' + p.id,
            ]),
          ]}
        />
      </div>
      {!data ? (
        query.isError ? (
          <LoadError what="feedback analytics" onRetry={() => query.refetch()} />
        ) : (
          <Spinner label="Loading feedback analytics" />
        )
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {KPIS.map(([field, label]) => (
              <Card key={field} className="min-w-0 gap-0 py-0">
                <CardContent className="space-y-2 p-5">
                  <div className="text-sm text-muted-foreground">{label}</div>
                  <div className="text-3xl font-semibold tracking-tight">
                    {field === 'average'
                      ? (data.current.average?.toFixed(2) ?? '—')
                      : data.current[field]}
                  </div>
                  <p className="text-xs text-muted-foreground">{comparison(data, field)}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="min-w-0 xl:col-span-2">
              <CardHeader>
                <CardTitle>Satisfaction over time</CardTitle>
                <CardDescription>
                  Share of four- and five-star ratings per {data.period.interval} ·{' '}
                  {data.period.start} – {data.period.end}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.current.ratings ? (
                  <TrendChart
                    title="Satisfaction"
                    percentage
                    labels={data.trend.map((t) => intervalLabel(t.date, data.period.interval))}
                    series={[
                      {
                        label: 'Satisfied',
                        tone: 'chart-1',
                        values: data.trend.map((t) => t.satisfaction),
                        format: percent,
                        dots: true,
                      },
                    ]}
                  />
                ) : (
                  <div className="grid h-55 place-items-center text-sm text-muted-foreground">
                    No ratings in this period.
                  </div>
                )}
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Rating distribution</CardTitle>
                <CardDescription>
                  {percent(data.current.satisfaction)} four or five stars
                  <br />
                  {comparison(data, 'satisfaction')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {[5, 4, 3, 2, 1].map((score) => (
                  <div key={score} className="flex items-center gap-3 text-sm">
                    <span className="w-12">
                      {score} {score === 1 ? 'star' : 'stars'}
                    </span>
                    <Bar
                      value={
                        data.current.ratings
                          ? (100 * data.distribution[score - 1]) / data.current.ratings
                          : 0
                      }
                    />
                    <span>{data.distribution[score - 1]}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Submissions by original category</CardTitle>
              <CardDescription>
                Each submission is counted once, even when it contributes to multiple metrics.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {!total && <p className="text-sm text-muted-foreground">No matching submissions.</p>}
              {data.categories.map((item) => (
                <div key={item.id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 w-2/5 wrap-anywhere sm:w-56">
                    <ReportCategoryBadge
                      projectId={item.projectId ?? ''}
                      categoryId={item.id === 'uncategorized' ? undefined : item.id}
                      originalCategoryLabel={item.label}
                    />
                    {item.projectName && (
                      <span className="text-muted-foreground"> · {item.projectName}</span>
                    )}
                  </span>
                  <Bar value={(100 * item.count) / total} />
                  <span>{item.count}</span>
                  <span className="w-16 text-right text-muted-foreground">
                    {percent((100 * item.count) / total)}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Submissions
              title={`Needs review (${data.outstanding})`}
              entries={data.needsReview}
              empty="No feedback needs review."
              href={`/feedback?${projectQuery}new=true`}
            />
            <Submissions
              title="Recent feedback"
              entries={data.recent}
              empty="No feedback in this period."
            />
          </div>
        </>
      )}
    </div>
  );
}

const sourceLabels: Record<ReportSource, string> = {
  widget: 'Widget',
  portal: 'Reporter Portal',
  manual: 'Manual',
};
