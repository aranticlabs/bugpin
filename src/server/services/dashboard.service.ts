import {
  dashboardRepo,
  type ActivityRow,
  type AttentionRow,
  type ReportTimelineRow,
  type ResolutionRow,
} from '../database/repositories/dashboard.repo.js';
import { gamificationRepo } from '../database/repositories/gamification.repo.js';
import type { PriorityScope, WorkflowScope } from '../database/workflow-sql.js';
import { enrichHistoryEntry } from './report-history.service.js';
import { gamificationService } from './gamification.service.js';
import { prioritiesService } from './priorities.service.js';
import { workflowService } from './workflow.service.js';
import { Result } from '../utils/result.js';
import {
  RESOLVE_HISTORY_DAYS,
  RESOLVE_TREND_WEEKS,
  RESOLVE_WINDOW_DAYS,
  type AttentionReason,
  type DashboardActivityActor,
  type DashboardActivityItem,
  type DashboardAttentionItem,
  type DashboardDayCount,
  type DashboardKpi,
  type DashboardOverview,
  type DashboardPersonal,
  type DashboardRange,
  type PrioritySettings,
  type ReportPriority,
  type ResolveTimeSummary,
  type User,
  getVisiblePriorities,
} from '@shared/types';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const SERIES_DAYS = 14;
const KPI_WINDOW_DAYS = 7;
const STALE_AFTER_DAYS = 14;
const REOPENED_WITHIN_DAYS = 14;
const ATTENTION_LIMIT = 10;
const ACTIVITY_LIMIT = 30;
/** Fewer resolvers than this and a team figure could reveal one person's times */
const MIN_TEAM_RESOLVERS = 3;
/** A default assignee is recorded right after the report itself */
const CREATION_GRACE_MS = 60_000;

const ATTENTION_ORDER: AttentionReason[] = ['reopened', 'unassigned', 'stale'];

export interface OverviewQuery {
  projectId?: string;
  range: DashboardRange;
  timeZone?: string;
}

interface DashboardScopes {
  workflows: WorkflowScope;
  priorities: PriorityScope;
  /** The priority config whose priorities the breakdowns list, in order */
  displayPriorities: PrioritySettings;
}

/** A project dashboard follows that project's settings; the workspace one follows each project's */
async function dashboardScopes(projectId?: string): Promise<DashboardScopes> {
  if (projectId) {
    const [workflow, priorityConfig] = await Promise.all([
      workflowService.getForProject(projectId),
      prioritiesService.getForProject(projectId),
    ]);
    return {
      workflows: { fallback: workflow, byProject: new Map() },
      priorities: { fallback: priorityConfig, byProject: new Map() },
      displayPriorities: priorityConfig,
    };
  }
  const [wf, prio] = await Promise.all([
    workflowService.getEffectiveForProjects(),
    prioritiesService.getEffectiveForProjects(),
  ]);
  return {
    workflows: { fallback: wf.global, byProject: wf.byProject },
    priorities: { fallback: prio.global, byProject: prio.byProject },
    displayPriorities: prio.merged,
  };
}

function visiblePriorityIds(config: PrioritySettings): ReportPriority[] {
  return getVisiblePriorities(config).map((priority) => priority.id);
}

function safeTimeZone(timeZone: string | undefined): string {
  if (!timeZone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function dayKeyer(timeZone: string): (iso: string | Date) => string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (value) => format.format(typeof value === 'string' ? new Date(value) : value);
}

function shiftDay(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Calendar days ending today, oldest first */
function lastDays(today: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => shiftDay(today, index - count + 1));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.round(value * 10) / 10;
}

function sumOver(counts: Map<string, number>, days: string[]): number {
  return days.reduce((sum, day) => sum + (counts.get(day) ?? 0), 0);
}

function countByDay(keys: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

interface DatedTimeline {
  created: string;
  done: string | null;
  hours: number | null;
}

function dateTimeline(rows: ReportTimelineRow[], key: (iso: string) => string): DatedTimeline[] {
  return rows.map((row) => ({
    created: key(row.createdAt),
    done: row.doneAt ? key(row.doneAt) : null,
    hours: row.doneAt ? (Date.parse(row.doneAt) - Date.parse(row.createdAt)) / HOUR_MS : null,
  }));
}

function windowKpi(counts: Map<string, number>, today: string): DashboardKpi {
  const current = lastDays(today, KPI_WINDOW_DAYS);
  const previous = lastDays(shiftDay(today, -KPI_WINDOW_DAYS), KPI_WINDOW_DAYS);
  return {
    value: sumOver(counts, current),
    previous: sumOver(counts, previous),
    series: lastDays(today, SERIES_DAYS).map((day) => counts.get(day) ?? 0),
  };
}

function backlogKpi(open: number, timeline: DatedTimeline[], today: string): DashboardKpi {
  // Walks back from today's count: undo what was created after the day, add back what was finished after it
  const backlogAt = (day: string) =>
    timeline.reduce((count, row) => {
      if (row.created > day) return row.done === null ? count - 1 : count;
      if (row.done !== null && row.done > day) return count + 1;
      return count;
    }, open);
  return {
    value: open,
    previous: backlogAt(shiftDay(today, -KPI_WINDOW_DAYS)),
    series: lastDays(today, SERIES_DAYS).map(backlogAt),
  };
}

function resolveHoursKpi(timeline: DatedTimeline[], today: string): DashboardKpi {
  const medianEnding = (day: string) => {
    const from = shiftDay(day, -RESOLVE_WINDOW_DAYS + 1);
    return median(
      timeline
        .filter((row) => row.done !== null && row.done >= from && row.done <= day)
        .map((row) => row.hours ?? 0)
    );
  };
  return {
    value: medianEnding(today),
    previous: medianEnding(shiftDay(today, -RESOLVE_WINDOW_DAYS)),
    series: lastDays(today, SERIES_DAYS).map(medianEnding),
  };
}

function attentionItems(groups: Record<AttentionReason, AttentionRow[]>): DashboardAttentionItem[] {
  const seen = new Set<string>();
  const items: (DashboardAttentionItem & { priorityRank: number })[] = [];
  for (const reason of ATTENTION_ORDER) {
    for (const row of groups[reason]) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      items.push({ ...row, reason });
    }
  }
  return items
    .sort(
      (a, b) =>
        a.priorityRank - b.priorityRank ||
        ATTENTION_ORDER.indexOf(a.reason) - ATTENTION_ORDER.indexOf(b.reason) ||
        a.since.localeCompare(b.since)
    )
    .slice(0, ATTENTION_LIMIT)
    .map(({ priorityRank: _rank, ...item }) => item);
}

interface TimedResolution {
  resolvedBy: string;
  resolvedAt: number;
  hours: number;
  priority: ReportPriority;
}

/** Counted from the hand-over to the resolver, or from arrival when it never was handed to them */
function timedResolutions(rows: ResolutionRow[]): TimedResolution[] {
  return rows.map((row) => ({
    resolvedBy: row.resolvedBy,
    resolvedAt: Date.parse(row.resolvedAt),
    hours: (Date.parse(row.resolvedAt) - Date.parse(row.assignedAt ?? row.createdAt)) / HOUR_MS,
    priority: row.priority,
  }));
}

/** Median of the team's times, or null when too few people resolved reports to keep it anonymous */
function teamMedian(list: TimedResolution[]): number | null {
  const resolvers = new Set(list.map((row) => row.resolvedBy));
  return resolvers.size < MIN_TEAM_RESOLVERS ? null : median(list.map((row) => row.hours));
}

function summarizeResolveTime(
  rows: ResolutionRow[],
  userId: string,
  excludedFromTeam: Set<string>,
  priorities: readonly ReportPriority[],
  now: number
): ResolveTimeSummary {
  const all = timedResolutions(rows);
  const mine = all.filter((row) => row.resolvedBy === userId);
  const team = all.filter((row) => !excludedFromTeam.has(row.resolvedBy));
  const between = (list: TimedResolution[], fromDaysAgo: number, toDaysAgo: number) =>
    list.filter(
      (row) =>
        row.resolvedAt > now - fromDaysAgo * DAY_MS && row.resolvedAt <= now - toDaysAgo * DAY_MS
    );
  const hours = (list: TimedResolution[]) => list.map((row) => row.hours);
  const mineRecent = between(mine, RESOLVE_WINDOW_DAYS, 0);

  return {
    medianHours: median(hours(mineRecent)),
    previousMedianHours: median(hours(between(mine, RESOLVE_WINDOW_DAYS * 2, RESOLVE_WINDOW_DAYS))),
    teamMedianHours: teamMedian(between(team, RESOLVE_WINDOW_DAYS, 0)),
    bestHours: mine.length ? Math.round(Math.min(...hours(mine)) * 10) / 10 : null,
    resolvedLast30Days: mineRecent.length,
    weekly: Array.from({ length: RESOLVE_TREND_WEEKS }, (_, index) => {
      const fromDaysAgo = (RESOLVE_TREND_WEEKS - index) * 7;
      return {
        weekStart: new Date(now - fromDaysAgo * DAY_MS).toISOString(),
        mine: median(hours(between(mine, fromDaysAgo, fromDaysAgo - 7))),
        team: teamMedian(between(team, fromDaysAgo, fromDaysAgo - 7)),
      };
    }),
    byPriority: priorities.map((priority) => ({
      priority,
      mine: median(hours(mine.filter((row) => row.priority === priority))),
      team: teamMedian(team.filter((row) => row.priority === priority)),
    })),
  };
}

/** Creation and initial assignment use source attribution; ownership can be automatic. */
function actorOf(row: ActivityRow): DashboardActivityActor {
  if (row.userId) return 'user';
  const initialAssignment =
    row.action === 'assignee_changed' &&
    !row.oldValue &&
    Date.parse(row.createdAt) - Date.parse(row.reportCreatedAt) <= CREATION_GRACE_MS;
  if (row.reportSource === 'portal' && (row.action === 'created' || initialAssignment))
    return 'system';
  if (
    row.action === 'owner_assigned' ||
    row.action === 'owner_removed' ||
    row.action === 'claimable_set'
  )
    return 'system';
  if (row.reportSource !== 'widget') return 'deleted_user';
  if (row.action === 'created') return 'widget';
  return initialAssignment ? 'widget' : 'deleted_user';
}

async function toActivityItem(row: ActivityRow): Promise<DashboardActivityItem> {
  const { reportTitle, reportSource: _source, reportCreatedAt: _created, ...entry } = row;
  return { ...(await enrichHistoryEntry(entry)), reportTitle, actor: actorOf(row) };
}

export const dashboardService = {
  async getOverview(query: OverviewQuery, now = Date.now()): Promise<Result<DashboardOverview>> {
    const key = dayKeyer(safeTimeZone(query.timeZone));
    const today = key(new Date(now));
    const lookbackDays = Math.max(query.range, RESOLVE_WINDOW_DAYS * 2 + SERIES_DAYS) + 2;
    const since = new Date(now - lookbackDays * DAY_MS).toISOString();
    const scopes = await dashboardScopes(query.projectId);
    const timeline = dateTimeline(
      dashboardRepo.listTimeline(query.projectId, since, scopes.workflows),
      key
    );

    const created = countByDay(timeline.map((row) => row.created));
    const resolved = countByDay(timeline.flatMap((row) => (row.done === null ? [] : [row.done])));
    const intake: DashboardDayCount[] = lastDays(today, query.range).map((date) => ({
      date,
      created: created.get(date) ?? 0,
      resolved: resolved.get(date) ?? 0,
    }));

    const backlogByPriority: Record<ReportPriority, number> = Object.fromEntries(
      visiblePriorityIds(scopes.displayPriorities).map((priority) => [priority, 0])
    );
    for (const row of dashboardRepo.countOpenByPriority(query.projectId, scopes.workflows)) {
      backlogByPriority[row.priority] = row.count;
    }

    const reopenedSince = new Date(now - REOPENED_WITHIN_DAYS * DAY_MS).toISOString();
    const staleBefore = new Date(now - STALE_AFTER_DAYS * DAY_MS).toISOString();
    // A report can show up in more than one list but is kept only once, so each list fetches
    // enough rows that the merged top items are complete.
    const perList = ATTENTION_LIMIT * ATTENTION_ORDER.length;
    const needsAttention = attentionItems({
      reopened: dashboardRepo.listReopened(
        query.projectId,
        reopenedSince,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
      unassigned: dashboardRepo.listUnassignedUrgent(
        query.projectId,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
      stale: dashboardRepo.listStale(
        query.projectId,
        staleBefore,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
    });
    const needsAttentionTotal = dashboardRepo.countNeedsAttention(
      query.projectId,
      reopenedSince,
      staleBefore,
      scopes.workflows,
      scopes.priorities
    );

    const activity = await Promise.all(
      dashboardRepo.listActivity(query.projectId, ACTIVITY_LIMIT).map(toActivityItem)
    );

    return Result.ok({
      kpis: {
        backlog: backlogKpi(
          dashboardRepo.countOpen(query.projectId, scopes.workflows),
          timeline,
          today
        ),
        created: windowKpi(created, today),
        resolved: windowKpi(resolved, today),
        resolveHours: resolveHoursKpi(timeline, today),
      },
      intake,
      backlogByPriority,
      needsAttention,
      needsAttentionTotal,
      activity,
    });
  },

  async getPersonal(
    user: User,
    timeZone: string | undefined,
    now = Date.now()
  ): Promise<Result<DashboardPersonal>> {
    const key = dayKeyer(safeTimeZone(timeZone));
    const thisMonth = key(new Date(now)).slice(0, 7);
    const lastMonth = shiftDay(`${thisMonth}-01`, -1).slice(0, 7);
    const scopes = await dashboardScopes();
    const resolutions = gamificationRepo.listUserResolutions([user.id], scopes.workflows);
    const monthOf = (iso: string) => key(iso).slice(0, 7);
    const assigned = dashboardRepo.summarizeAssigned(user.id, scopes.workflows);
    const since = new Date(now - RESOLVE_HISTORY_DAYS * DAY_MS).toISOString();

    const excluded = await gamificationService.excludedFromTeamStats();
    if (!excluded.success) return excluded;
    const gamification = await gamificationService.getPersonal(
      user,
      resolutions,
      now,
      scopes.workflows,
      scopes.priorities
    );
    if (!gamification.success) return gamification;

    return Result.ok({
      assignedOpen: assigned.count,
      oldestAssignedAt: assigned.oldestAssignedAt,
      resolvedThisMonth: resolutions.filter((row) => monthOf(row.resolvedAt) === thisMonth).length,
      resolvedLastMonth: resolutions.filter((row) => monthOf(row.resolvedAt) === lastMonth).length,
      resolveTime: summarizeResolveTime(
        dashboardRepo.listResolutions(since),
        user.id,
        excluded.value,
        visiblePriorityIds(scopes.displayPriorities),
        now
      ),
      gamification: gamification.value?.progress ?? null,
      resolveXp: gamification.value?.resolveXp ?? {},
    });
  },
};
