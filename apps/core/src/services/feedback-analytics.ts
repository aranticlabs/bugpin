import {
  feedbackDashboardRepo,
  type FeedbackMetricRow,
} from '../database/repositories/feedback-dashboard.repo.js';
import {
  dashboardPeriod,
  dayKeyer,
  shiftDay,
  timelineSince,
  type OverviewQuery,
} from './dashboard-period.js';
import type {
  FeedbackCategory,
  FeedbackFilters,
  FeedbackMetrics,
  FeedbackOverview,
} from '@shared/feedback';

interface Totals {
  ratings: number;
  stars: number;
  satisfied: number;
  written: number;
  requests: number;
}

function totals(): Totals {
  return { ratings: 0, stars: 0, satisfied: 0, written: 0, requests: 0 };
}

function isFeedback(row: FeedbackMetricRow) {
  return (
    row.preset !== 'feature-request' &&
    (row.destination === 'feedback' || row.preset === 'feedback' || row.preset === 'rating')
  );
}

function add(row: FeedbackMetricRow, total: Totals) {
  if (row.rating !== null) {
    total.ratings++;
    total.stars += row.rating;
    if (row.rating >= 4) total.satisfied++;
  }
  if (row.preset === 'feature-request') total.requests++;
  else if (row.hasMessage && isFeedback(row)) total.written++;
}

function metrics(total: Totals): FeedbackMetrics {
  return {
    ratings: total.ratings,
    average: total.ratings ? total.stars / total.ratings : null,
    satisfaction: total.ratings ? (total.satisfied * 100) / total.ratings : null,
    written: total.written,
    requests: total.requests,
  };
}

export interface FeedbackProject {
  id: string;
  name: string;
  categories: { id: string; label: string; preset: string }[];
}

function categoryOptions(
  projects: FeedbackProject[],
  globalCategories: FeedbackProject['categories']
) {
  const global = new Map(globalCategories.map((item) => [item.id, item]));
  const byId = new Map<string, FeedbackCategory>();
  const byProject = new Map(projects.map((p) => [p.id, p]));
  const { categories, invitations } = feedbackDashboardRepo.options([...byProject.keys()]);
  for (const { id, projectId, label } of categories) {
    if (byId.has(id)) continue;
    if (id === 'uncategorized') {
      byId.set(id, { id, label: 'Uncategorized' });
      continue;
    }
    const shared = global.get(id);
    const current = shared ?? byProject.get(projectId)?.categories.find((c) => c.id === id);
    byId.set(id, {
      id,
      projectId: shared ? undefined : projectId,
      label: current?.label ?? label ?? 'Uncategorized',
    });
  }
  const labels = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of byId.values()) {
    if (labels.has(label)) duplicates.add(label);
    labels.add(label);
  }
  for (const option of byId.values()) {
    if (option.projectId && duplicates.has(option.label)) {
      option.projectName = byProject.get(option.projectId)?.name;
    }
  }
  return { byId, invitations };
}

export function feedbackOverview(
  query: OverviewQuery & FeedbackFilters,
  projects: FeedbackProject[],
  now: number,
  globalCategories: FeedbackProject['categories'] = []
): FeedbackOverview {
  const key = dayKeyer(query.timeZone);
  const today = key(new Date(now));
  const scope = { ...query, projectIds: projects.map((p) => p.id) };
  const end = query.range === 'custom' && query.end ? query.end : today;
  const rows = feedbackDashboardRepo.metrics(
    scope,
    timelineSince(query, today),
    end >= '9999-12-30' ? undefined : shiftDay(end, 2)
  );
  const first = rows.at(-1);
  const { period, dates, index, previous } = dashboardPeriod(
    query,
    today,
    first ? key(first.createdAt) : today
  );
  const current = totals();
  const prior = totals();
  const series = dates.map(totals);
  const distribution = [0, 0, 0, 0, 0];
  const counts = new Map<string, number>();
  const recent: string[] = [];
  for (const row of rows) {
    const day = key(row.createdAt);
    if (previous(day)) add(row, prior);
    const bucket = index(day);
    if (bucket < 0) continue;
    add(row, current);
    add(row, series[bucket]);
    if (row.rating !== null) distribution[row.rating - 1]++;
    const id = row.originalCategoryId ?? 'uncategorized';
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (recent.length < 5 && isFeedback(row) && (row.hasMessage || row.rating !== null))
      recent.push(row.id);
  }
  const { byId, invitations } = categoryOptions(projects, query.projectId ? [] : globalCategories);
  const review = feedbackDashboardRepo.needsReview(scope.projectIds);
  const categoryOptionsList = [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  return {
    period,
    current: metrics(current),
    previous: period.previousStart ? metrics(prior) : null,
    trend: dates.map((date, i) => ({ date, satisfaction: metrics(series[i]).satisfaction })),
    distribution,
    categories: categoryOptionsList
      .map((option) => ({ ...option, count: counts.get(option.id) ?? 0 }))
      .filter((c) => c.count)
      .sort((a, b) => b.count - a.count),
    categoryOptions: categoryOptionsList,
    invitations,
    needsReview: review.entries,
    outstanding: review.total,
    recent: feedbackDashboardRepo.recent(scope, recent),
  };
}
