import { FeedbackSetup } from './FeedbackSetup';
import { useId, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import { WORKFLOW_COLOR_BG } from '@shared-ui/lib/status';
import { api } from '../../api/client';
import { browserTimeZone, DASHBOARD_ORIGIN, intervalLabel } from '../../lib/dashboard';
import { reportOriginState } from '../../lib/reportOrigin';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../ui/chart';
import {
  DashboardFilters,
  SOURCE_LABELS,
  filterParams,
  isFiltered,
  type DashboardFilterState,
} from './DashboardFilters';
import { ReportCategoryBadge } from '../report/ReportCategoryBadge';
import { RatingStars } from '../feedback/RatingStars';
import { Spinner } from '../ui/spinner';
import { LoadError } from './LoadError';
import { TrendBadge } from './TrendBadge';
import type { DashboardSelection } from '../../hooks/useDashboard';
import type { FeedbackOverview as Overview, FeedbackEntry } from '@shared/feedback';

// Same palette as the priority bar on the Reports dashboard, so both views read alike.
const SENTIMENT = [
  {
    key: 'positive',
    label: 'Positive',
    stars: '4–5 ★',
    color: 'var(--color-emerald-500)',
    bg: WORKFLOW_COLOR_BG.emerald,
  },
  {
    key: 'neutral',
    label: 'Neutral',
    stars: '3 ★',
    color: 'var(--muted-foreground)',
    bg: WORKFLOW_COLOR_BG.slate,
  },
  {
    key: 'negative',
    label: 'Negative',
    stars: '1–2 ★',
    color: 'var(--color-red-500)',
    bg: WORKFLOW_COLOR_BG.red,
  },
] as const;

function share(part: number, total: number) {
  return total ? Math.round((100 * part) / total) : 0;
}

function Delta({
  current,
  previous,
  kind,
}: {
  current: number | null;
  previous?: number | null;
  kind: 'stars' | 'count';
}) {
  if (current === null || previous === null || previous === undefined) return null;
  const change = current - previous;
  if (change === 0 || (kind === 'count' && previous === 0)) return null;
  const text =
    kind === 'stars'
      ? `${change > 0 ? '+' : ''}${change.toFixed(2)} stars`
      : `${change > 0 ? '+' : ''}${Math.round((100 * change) / previous)}%`;
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <TrendBadge good={change > 0}>
      <Icon className="size-3" aria-hidden />
      {text}
    </TrendBadge>
  );
}

const REVIEW_LABELS = { new: 'Needs review', reviewed: 'Reviewed' };

function EntryList({
  entries,
  empty,
  inbox = false,
}: {
  entries: FeedbackEntry[];
  empty: string;
  /** Shows which inbox each entry lives in */
  inbox?: boolean;
}) {
  if (!entries.length) return <p className="px-6 py-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="divide-y border-t">
      {entries.map((item) => (
        <Link
          key={item.id}
          state={reportOriginState(DASHBOARD_ORIGIN)}
          to={`/reports/${item.id}`}
          className="flex items-center gap-3 px-6 py-3 transition-colors hover:bg-primary-tint focus-visible:focus-ring"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{item.message || item.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              {item.projectName} · {new Date(item.createdAt).toLocaleDateString()}
            </p>
          </div>
          {item.rating !== null && <RatingStars rating={item.rating} />}
          {inbox && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {item.review === null || item.review === 'promoted'
                ? 'Reports'
                : `Feedback · ${REVIEW_LABELS[item.review]}`}
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}

function Breakdown({
  rows,
}: {
  rows: { key: string; label: ReactNode; count: number; color: string }[];
}) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (!total) return <p className="text-sm text-muted-foreground">No matching submissions.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2.5 text-sm">
      {rows.map((row) => (
        <div key={row.key} className="contents">
          <span className="min-w-0 truncate">{row.label}</span>
          <span className="h-2 overflow-hidden rounded-full bg-muted">
            <span
              className={`block h-full rounded-full ${row.color}`}
              style={{ width: `${(100 * row.count) / total}%` }}
            />
          </span>
          <span className="text-right tabular-nums">{row.count}</span>
          <span className="w-10 text-right tabular-nums text-muted-foreground">
            {share(row.count, total)}%
          </span>
        </div>
      ))}
    </div>
  );
}

function trendWindow(interval: Overview['period']['interval']) {
  return interval === 'day' ? 7 : 1;
}

function stars(value: number) {
  return `${value.toFixed(2)} ★`;
}

function RatingTrendChart({ data }: { data: Overview }) {
  const id = useId().replace(/:/g, '');
  const span = trendWindow(data.period.interval);
  const averageLabel = span > 1 ? `${span}-day average` : 'Average rating';
  const config: ChartConfig = {
    average: { label: averageLabel, color: 'var(--chart-1)' },
    ratings: { label: 'Ratings', color: 'var(--chart-1)' },
  };
  const highest = Math.max(1, ...data.trend.map((point) => point.ratings));
  // Days without ratings keep a short muted stub so gaps in volume stay visible.
  const stub = highest * 0.04;
  const rows = data.trend.map((point, index) => {
    const recent = data.trend.slice(Math.max(0, index - span + 1), index + 1);
    const count = recent.reduce((sum, item) => sum + item.ratings, 0);
    const total = recent.reduce((sum, item) => sum + item.stars, 0);
    const average = count ? total / count : null;
    return {
      date: point.date,
      label: intervalLabel(point.date, data.period.interval),
      average,
      marker: point.ratings ? average : null,
      ratings: point.ratings,
      empty: point.ratings ? 0 : stub,
    };
  });
  const table = (
    <table className="sr-only">
      <caption>Average rating over time</caption>
      <thead>
        <tr>
          <th scope="col">Period</th>
          <th scope="col">{averageLabel}</th>
          <th scope="col">Ratings</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.date}>
            <th scope="row">{row.label}</th>
            <td>{row.average === null ? 'No data' : stars(row.average)}</td>
            <td>{row.ratings}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <ChartContainer
      config={config}
      initialHeight={220}
      title="Average rating over time"
      dataTable={table}
      className="aspect-auto h-55 w-full min-w-0"
    >
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`${id}-average`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-average)" stopOpacity={0.3} />
            <stop offset="100%" stopColor="var(--color-average)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis
          yAxisId="stars"
          width={36}
          domain={[1, 5]}
          ticks={[1, 2, 3, 4, 5]}
          tickFormatter={(value: number) => `${value} ★`}
          tickLine={false}
          axisLine={false}
        />
        {/* The volume scale is four times the busiest day so the bars stay in the bottom quarter. */}
        <YAxis yAxisId="volume" hide domain={[0, highest * 4]} />
        <ChartTooltip
          isAnimationActive={false}
          cursor={{ strokeDasharray: '3 3' }}
          content={
            <ChartTooltipContent
              valueFormatter={(value, key) => (key === 'average' ? stars(value) : value)}
            />
          }
        />
        <Bar
          yAxisId="volume"
          dataKey="ratings"
          stackId="volume"
          fill="var(--color-ratings)"
          fillOpacity={0.2}
          maxBarSize={14}
          isAnimationActive={false}
        />
        <Bar
          yAxisId="volume"
          dataKey="empty"
          stackId="volume"
          fill="var(--muted)"
          maxBarSize={14}
          tooltipType="none"
          activeBar={false}
          isAnimationActive={false}
        />
        {data.current.average !== null ? (
          <ReferenceLine
            yAxisId="stars"
            y={data.current.average}
            stroke="var(--muted-foreground)"
            strokeDasharray="5 4"
            strokeOpacity={0.7}
          />
        ) : null}
        <Area
          yAxisId="stars"
          type="monotone"
          dataKey="average"
          baseValue={1}
          stroke="var(--color-average)"
          strokeWidth={2}
          fill={`url(#${id}-average)`}
          dot={false}
          activeDot={{ r: 4 }}
          connectNulls
          isAnimationActive={false}
        />
        <Line
          yAxisId="stars"
          dataKey="marker"
          stroke="none"
          dot={{ r: 3, fill: 'var(--card)', stroke: 'var(--color-average)', strokeWidth: 2 }}
          activeDot={false}
          tooltipType="none"
          legendType="none"
          isAnimationActive={false}
        />
      </ComposedChart>
    </ChartContainer>
  );
}

function useFeedbackOverview(
  selection: DashboardSelection,
  filters: DashboardFilterState,
  enabled = true
) {
  const params = { ...selection, timeZone: browserTimeZone(), ...filterParams(filters) };
  return useQuery({
    queryKey: ['dashboard', 'feedback', params],
    queryFn: async () =>
      (await api.get<{ overview: Overview }>('/dashboard/feedback', { params })).data.overview,
    placeholderData: keepPreviousData,
    refetchInterval: 30000,
    enabled,
  });
}

export function FeedbackFilters({
  selection,
  filters,
  onChange,
  enabled,
}: {
  selection: DashboardSelection;
  filters: DashboardFilterState;
  onChange: (filters: DashboardFilterState) => void;
  enabled: boolean;
}) {
  const { data } = useFeedbackOverview(selection, filters, enabled);
  return (
    <DashboardFilters
      categoryLabel="Original category"
      filters={filters}
      onChange={onChange}
      categories={(data?.categoryOptions ?? []).map((item): [string, string] => [
        item.id,
        item.projectName ? item.label + ' · ' + item.projectName : item.label,
      ])}
    />
  );
}

export function FeedbackOverview({
  selection,
  filters,
}: {
  selection: DashboardSelection;
  filters: DashboardFilterState;
}) {
  const query = useFeedbackOverview(selection, filters);
  const { data } = query;
  const queue =
    '/feedback' +
    (selection.projectId ? '?projectId=' + encodeURIComponent(selection.projectId) : '');
  const ratings = data?.current.ratings ?? 0;
  const scope: Record<string, string> = selection.projectId
    ? { projectId: selection.projectId }
    : {};
  const requestLinks = data?.featureRequests.categoryId
    ? {
        reports:
          '/reports?' +
          new URLSearchParams({ ...scope, categoryId: data.featureRequests.categoryId }),
        feedback:
          '/feedback?' +
          new URLSearchParams({
            ...scope,
            status: 'all',
            category: data.featureRequests.categoryId,
          }),
      }
    : null;
  const sentiment = data
    ? {
        positive: data.distribution[3] + data.distribution[4],
        neutral: data.distribution[2],
        negative: data.distribution[0] + data.distribution[1],
      }
    : { positive: 0, neutral: 0, negative: 0 };
  return (
    <div className="space-y-4" aria-busy={query.isPlaceholderData}>
      {!data ? (
        query.isError ? (
          <LoadError what="feedback analytics" onRetry={() => query.refetch()} />
        ) : (
          <Spinner label="Loading feedback analytics" />
        )
      ) : (
        <>
          {!data.categories.length &&
            !ratings &&
            !data.current.written &&
            !data.current.requests &&
            data.collection &&
            !query.isPlaceholderData &&
            !isFiltered(filters) && (
              <Card className="py-0">
                <FeedbackSetup
                  collection={data.collection}
                  projectId={selection.projectId}
                  overview
                />
              </Card>
            )}
          <Card className="gap-0 py-0">
            <CardContent className="grid gap-8 p-6 md:grid-cols-[auto_minmax(0,1fr)] xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:items-center">
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Average rating</p>
                <div className="flex items-end gap-3">
                  <span className="text-4xl font-semibold leading-none tracking-tight">
                    {data.current.average === null ? '—' : data.current.average.toFixed(2)}
                  </span>
                  {data.current.average !== null && (
                    <span className="pb-1">
                      <RatingStars rating={Math.round(data.current.average)} size="lg" />
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Delta
                    current={data.current.average}
                    previous={data.previous?.average}
                    kind="stars"
                  />
                  <span>
                    {ratings} {ratings === 1 ? 'rating' : 'ratings'}
                    {data.previous ? ' · vs previous period' : ''}
                  </span>
                </div>
                {data.ratingOrigins.reports.ratings > 0 && (
                  <dl
                    aria-label="Where the ratings came from"
                    className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 pt-1 text-xs"
                  >
                    {(
                      [
                        ['feedback', 'Feedback forms'],
                        ['reports', 'Report forms'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="contents">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="tabular-nums">
                          {data.ratingOrigins[key].average === null
                            ? '—'
                            : `${data.ratingOrigins[key].average.toFixed(2)} ★`}{' '}
                          <span className="text-muted-foreground">
                            · {data.ratingOrigins[key].ratings}
                          </span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
              <div className="min-w-0 space-y-3">
                {ratings ? (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold">
                        {share(sentiment.positive, ratings)}% positive
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {share(sentiment.neutral, ratings)}% neutral ·{' '}
                        {share(sentiment.negative, ratings)}% negative
                      </span>
                    </div>
                    <div
                      className="flex h-3 gap-px overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`${sentiment.positive} positive, ${sentiment.neutral} neutral, ${sentiment.negative} negative ratings`}
                    >
                      {SENTIMENT.map((item) =>
                        sentiment[item.key] ? (
                          <span
                            key={item.key}
                            className={item.bg}
                            style={{ width: `${(100 * sentiment[item.key]) / ratings}%` }}
                          />
                        ) : null
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {SENTIMENT.map((item) => (
                        <span key={item.key} className="flex items-center gap-1.5">
                          <span className={`size-2 rounded-sm ${item.bg}`} />
                          {item.label} · {item.stars} · {sentiment[item.key]}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No ratings in this period.</p>
                )}
              </div>
              <div className="flex flex-wrap gap-x-8 gap-y-3 md:col-span-2 xl:col-span-1 xl:grid xl:justify-items-end xl:text-right">
                <div>
                  <p className="text-xs text-muted-foreground">Written feedback</p>
                  <p className="flex items-center gap-2 text-2xl font-semibold xl:justify-end">
                    {data.current.written}
                    <Delta
                      current={data.current.written}
                      previous={data.previous?.written}
                      kind="count"
                    />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Feature requests</p>
                  <p className="text-2xl font-semibold">{data.current.requests}</p>
                </div>
                <Link
                  to={queue}
                  className="self-end text-sm font-medium text-primary hover:underline"
                  aria-label={`${data.outstanding} need review, open review queue`}
                >
                  {data.outstanding} need review →
                </Link>
              </div>
            </CardContent>
          </Card>
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="min-w-0 xl:col-span-2">
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                <div className="space-y-1.5">
                  <CardTitle>Ratings over time</CardTitle>
                  <CardDescription>
                    {ratings} {ratings === 1 ? 'rating' : 'ratings'} · {data.period.start} –{' '}
                    {data.period.end} · per {data.period.interval}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="h-0.5 w-3 rounded-full bg-chart-1" />
                    {trendWindow(data.period.interval) > 1
                      ? `${trendWindow(data.period.interval)}-day average`
                      : 'Average rating'}
                  </span>
                  {data.current.average !== null ? (
                    <span className="flex items-center gap-1.5">
                      <span className="w-3 border-t border-dashed border-muted-foreground" />
                      Period {data.current.average.toFixed(2)}
                    </span>
                  ) : null}
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-sm bg-chart-1/20" />
                    Ratings per {data.period.interval}
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {ratings ? (
                  <RatingTrendChart data={data} />
                ) : (
                  <div className="grid h-55 place-items-center text-sm text-muted-foreground">
                    No ratings in this period.
                  </div>
                )}
              </CardContent>
            </Card>
            <Card className="min-w-0 gap-0 pb-0">
              <CardHeader className="pb-4">
                <CardTitle>Follow up</CardTitle>
                <CardDescription>Newest one- and two-star ratings</CardDescription>
              </CardHeader>
              <EntryList entries={data.followUp} empty="No low ratings in this period." />
              <CardHeader className="border-t pt-5 pb-4">
                <CardTitle>Praise</CardTitle>
                <CardDescription>Newest five-star messages</CardDescription>
              </CardHeader>
              <EntryList entries={data.praise} empty="No five-star messages in this period." />
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            <Card className="min-w-0 gap-0 pb-0 lg:col-span-2 2xl:col-span-1">
              <CardHeader className="pb-4">
                <CardTitle>Feature requests</CardTitle>
                <CardDescription className="flex flex-wrap gap-x-4 gap-y-1">
                  {requestLinks ? (
                    <>
                      <Link to={requestLinks.reports} className="text-primary hover:underline">
                        {data.featureRequests.reports} in Reports →
                      </Link>
                      <Link to={requestLinks.feedback} className="text-primary hover:underline">
                        {data.featureRequests.feedback} in Feedback →
                      </Link>
                    </>
                  ) : (
                    <span>
                      {data.featureRequests.reports} in Reports · {data.featureRequests.feedback} in
                      Feedback
                    </span>
                  )}
                </CardDescription>
              </CardHeader>
              <EntryList
                entries={data.featureRequests.latest}
                empty="No feature requests in this period."
                inbox
              />
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>By original category</CardTitle>
                <CardDescription>Each submission is counted once</CardDescription>
              </CardHeader>
              <CardContent>
                <Breakdown
                  rows={data.categories.map((item) => ({
                    key: item.id,
                    count: item.count,
                    color: 'bg-chart-1',
                    label:
                      item.id === 'uncategorized' ? (
                        <span className="text-muted-foreground">Uncategorized</span>
                      ) : (
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <ReportCategoryBadge
                            projectId={item.projectId ?? ''}
                            categoryId={item.id}
                            originalCategoryLabel={item.label}
                          />
                          {item.projectName && (
                            <span className="truncate text-muted-foreground">
                              {item.projectName}
                            </span>
                          )}
                        </span>
                      ),
                  }))}
                />
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>By source</CardTitle>
                <CardDescription>Where submissions came from</CardDescription>
              </CardHeader>
              <CardContent>
                <Breakdown
                  rows={data.sources.map((item) => ({
                    key: item.source,
                    label: SOURCE_LABELS[item.source],
                    count: item.count,
                    color: 'bg-chart-1',
                  }))}
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
