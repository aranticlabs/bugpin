import {
  dashboardPeriod,
  dayKeyer,
  shiftDay,
  timelineSince,
  type OverviewQuery,
} from './dashboard-period.js';
export type { OverviewQuery } from './dashboard-period.js';
import {
  dashboardRepo,
  type ActivityRow,
  type AttentionRow,
  type ReportScope,
  type ReportTimelineRow,
  type ResolutionRow,
} from '../database/repositories/dashboard.repo.js';
import { dashboardProjects } from './dashboard-projects.js';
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
  type PrioritySettings,
  type ReportPriority,
  type ReportSource,
  type ResolveTimeSummary,
  type User,
  getVisiblePriorities,
} from '@shared/types';

interface ReportFilters {
  categoryId?: string;
  source?: ReportSource;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const STALE_AFTER_DAYS = 14;
const REOPENED_WITHIN_DAYS = 14;
const ATTENTION_LIMIT = 10;
const ACTIVITY_LIMIT = 30;
/** Fewer resolvers than this and a team figure could reveal one person's times */
const MIN_TEAM_RESOLVERS = 3;
/** A default assignee is recorded right after the report itself */
const CREATION_GRACE_MS = 60_000;

const ATTENTION_ORDER: AttentionReason[] = ['reopened', 'unassigned', 'stale'];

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

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.round(value * 10) / 10;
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

function reportTrends(
  query: OverviewQuery,
  today: string,
  timeline: DatedTimeline[],
  open: number
) {
  const earliest = timeline.reduce((date, row) => (row.created < date ? row.created : date), today);
  const { period, dates, index, previous } = dashboardPeriod(query, today, earliest);
  const intake: DashboardDayCount[] = dates.map((date) => ({ date, created: 0, resolved: 0 }));
  const hours = dates.map((): number[] => []);
  const priorHours: number[] = [];
  let priorCreated = 0;
  let priorResolved = 0;
  let atEnd = open;
  for (const row of timeline) {
    const created = index(row.created);
    if (created >= 0) intake[created].created++;
    if (previous(row.created)) priorCreated++;
    if (row.created > period.end) atEnd--;
    if (row.done === null || row.hours === null) continue;
    if (row.done > period.end) atEnd++;
    const done = index(row.done);
    if (done >= 0) {
      intake[done].resolved++;
      hours[done].push(row.hours);
    }
    if (previous(row.done)) {
      priorResolved++;
      priorHours.push(row.hours);
    }
  }
  let balance = atEnd;
  const backlog = intake.map(() => 0);
  for (let i = intake.length - 1; i >= 0; i--) {
    backlog[i] = balance;
    balance += intake[i].resolved - intake[i].created;
  }
  const counts = (field: 'created' | 'resolved', prior: number): DashboardKpi => ({
    value: intake.reduce((sum, bucket) => sum + bucket[field], 0),
    previous: period.previousStart ? prior : null,
    series: intake.map((bucket) => bucket[field]),
  });
  return {
    period,
    intake,
    kpis: {
      backlog: { value: atEnd, previous: period.previousStart ? balance : null, series: backlog },
      created: counts('created', priorCreated),
      resolved: counts('resolved', priorResolved),
      resolveHours: {
        value: median(hours.flat()),
        previous: median(priorHours),
        series: hours.map(median),
      },
    },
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
  async getOverview(
    query: OverviewQuery & ReportFilters,
    now = Date.now()
  ): Promise<Result<DashboardOverview>> {
    const key = dayKeyer(query.timeZone);
    const today = key(new Date(now));
    const since = timelineSince(query, today);
    const projects = await dashboardProjects(query.projectId);
    if (!projects.success) return projects;
    const reports: ReportScope = {
      projectIds: query.projectId ?? projects.value.map((project) => project.id),
      categoryId: query.categoryId,
      source: query.source,
    };
    const scopes = await dashboardScopes(query.projectId);
    const timeline = dateTimeline(
      dashboardRepo.listTimeline(reports, since, scopes.workflows),
      key
    );

    const backlogByPriority: Record<ReportPriority, number> = Object.fromEntries(
      visiblePriorityIds(scopes.displayPriorities).map((priority) => [priority, 0])
    );
    for (const row of dashboardRepo.countOpenByPriority(reports, scopes.workflows)) {
      backlogByPriority[row.priority] = row.count;
    }

    const reopenedSince = new Date(now - REOPENED_WITHIN_DAYS * DAY_MS).toISOString();
    const staleBefore = new Date(now - STALE_AFTER_DAYS * DAY_MS).toISOString();
    // A report can show up in more than one list but is kept only once, so each list fetches
    // enough rows that the merged top items are complete.
    const perList = ATTENTION_LIMIT * ATTENTION_ORDER.length;
    const needsAttention = attentionItems({
      reopened: dashboardRepo.listReopened(
        reports,
        reopenedSince,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
      unassigned: dashboardRepo.listUnassignedUrgent(
        reports,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
      stale: dashboardRepo.listStale(
        reports,
        staleBefore,
        perList,
        scopes.workflows,
        scopes.priorities
      ),
    });
    const needsAttentionTotal = dashboardRepo.countNeedsAttention(
      reports,
      reopenedSince,
      staleBefore,
      scopes.workflows,
      scopes.priorities
    );

    const activity = await Promise.all(
      dashboardRepo.listActivity(reports, ACTIVITY_LIMIT).map(toActivityItem)
    );

    return Result.ok({
      ...reportTrends(query, today, timeline, dashboardRepo.countOpen(reports, scopes.workflows)),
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
    const key = dayKeyer(timeZone);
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
