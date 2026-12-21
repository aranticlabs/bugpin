import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../hooks/useUserPreferences';
import {
  useDashboardOverview,
  useDashboardPersonal,
  useDashboardReports,
} from '../../hooks/useDashboard';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import { FeedbackFilters, FeedbackOverview } from '../../components/dashboard/FeedbackOverview';
import {
  DEFAULT_DASHBOARD_FILTERS,
  DashboardFilters,
  filterParams,
} from '../../components/dashboard/DashboardFilters';
import { categoryOptions, useReportCategories } from '../../hooks/useReportCategories';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { Input } from '../../components/ui/input';
import { Spinner } from '../../components/ui/spinner';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { AlertCircle } from 'lucide-react';
import { TooltipProvider } from '../../components/ui/tooltip';
import {
  ActivityCard,
  BacklogPriorityCard,
  IntakeChartCard,
  KpiRow,
} from '../../components/dashboard/OverviewCards';
import { ReportListsCard } from '../../components/dashboard/ReportListsCard';
import { ImpactStrip, ResolveTimeCard } from '../../components/dashboard/PersonalCards';
import { UnlockDialog } from '../../components/dashboard/HuntersLog';
import { GREETINGS, dayPartFor, rangeLabel } from '../../lib/dashboard';
import { formatClockTime } from '../../lib/clock';
import { useCurrentMinute } from '../../hooks/useCurrentMinute';
import {
  ACHIEVEMENT_IDS,
  DASHBOARD_RANGES,
  type AchievementId,
  type DashboardRange,
  type GamificationProgress,
  type ProjectSummary,
} from '@shared/types';

const ALL_PROJECTS = 'all';

/**
 * Announces each achievement once, oldest unlock first, one dialog at a time. An achievement
 * counts as seen only once its dialog is dismissed. The first time preferences are seen,
 * everything already unlocked is recorded silently so existing users are not shown a backlog.
 */
function useAchievementAnnouncement(game: GamificationProgress | null | undefined) {
  const { preferences, isLoaded, updatePreferences } = useUserPreferences();
  const [queue, setQueue] = useState<AchievementId[]>([]);
  const stored = preferences?.seenAchievements;
  // Ids of achievements that no longer exist are dropped, or saving the list would be rejected
  const seen = useMemo(
    () => stored?.filter((id) => (ACHIEVEMENT_IDS as readonly string[]).includes(id)),
    [stored]
  );
  const save = useRef(updatePreferences);
  save.current = updatePreferences;

  useEffect(() => {
    if (!game || !isLoaded) return;
    // Oldest unlock first; achievements unlocked at the same moment keep their catalog order
    const unlocked = game.achievements
      .filter((item) => item.unlockedAt)
      .sort((a, b) => (a.unlockedAt ?? '').localeCompare(b.unlockedAt ?? ''))
      .map((item) => item.id);
    if (seen === undefined) {
      save.current({ seenAchievements: unlocked });
      return;
    }
    const fresh = unlocked.filter((id) => !seen.includes(id));
    if (fresh.length === 0) return;
    setQueue((current) => [...current, ...fresh.filter((id) => !current.includes(id))]);
  }, [game, isLoaded, seen]);

  const dismiss = () => {
    const [shown, ...rest] = queue;
    if (shown && seen && !seen.includes(shown)) {
      save.current({ seenAchievements: [...seen, shown] });
    }
    setQueue(rest);
  };

  return { announcing: queue[0] ?? null, dismiss };
}

export function Dashboard() {
  const { user } = useAuth();
  const now = useCurrentMinute();
  const { preferences, isSettled, updatePreferences } = useUserPreferences();
  const view = preferences?.dashboardView ?? 'reports';
  const reports = isSettled && view === 'reports';
  const [projectId, setProjectId] = useState<string>(ALL_PROJECTS);
  const [range, setRange] = useState<DashboardRange>(30);
  const [reportFilters, setReportFilters] = useState(DEFAULT_DASHBOARD_FILTERS);
  const [feedbackFilters, setFeedbackFilters] = useState(DEFAULT_DASHBOARD_FILTERS);
  const categoryBundle = useReportCategories();
  const [start, setStart] = useState(() =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).toLocaleDateString('en-CA')
  );
  const [end, setEnd] = useState(() => now.toLocaleDateString('en-CA'));
  const valid = range !== 'custom' || (!!start && !!end && start <= end);
  const canEdit = user?.role === 'admin' || user?.role === 'editor';
  const selectedProject = projectId === ALL_PROJECTS ? undefined : projectId;

  const { data: projects = [] } = useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () => {
      const response = await api.get('/projects/summaries');
      return response.data.projects as ProjectSummary[];
    },
  });
  const selection = {
    projectId: selectedProject,
    range,
    ...(range === 'custom' ? { start, end } : {}),
  };
  const reportParams = filterParams(reportFilters);
  const overview = useDashboardOverview({ ...selection, ...reportParams }, valid && reports);
  const personal = useDashboardPersonal(user?.id, canEdit && reports);
  const assigned = useDashboardReports({
    projectId: selectedProject,
    assignedToMe: true,
    ...reportParams,
    enabled: canEdit && reports,
  });
  const recent = useDashboardReports({
    projectId: selectedProject,
    ...reportParams,
    enabled: reports,
  });
  const game = personal.data?.gamification;
  const { announcing, dismiss } = useAchievementAnnouncement(game);

  if (!user) return null;
  if (!isSettled) return <Spinner size="lg" className="text-primary" label="Loading dashboard" />;

  const firstName = user.name.split(' ')[0] || user.name;
  const today = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <TooltipProvider delayDuration={200}>
      <Tabs
        value={view}
        onValueChange={(value) =>
          updatePreferences({ dashboardView: value === 'feedback' ? 'feedback' : 'reports' })
        }
        className="min-w-0 space-y-6"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {GREETINGS[dayPartFor(now.getHours())]}, {firstName}
            </h1>
            <p className="text-sm text-muted-foreground">
              {today} · <time dateTime={now.toISOString()}>{formatClockTime(now)}</time>
            </p>
          </div>
          <div className="grid w-full grid-cols-2 items-center gap-2 sm:flex sm:w-auto sm:flex-wrap">
            <TabsList className="col-span-2" aria-label="Dashboard view">
              <TabsTrigger value="reports">Reports</TabsTrigger>
              <TabsTrigger value="feedback">Feedback</TabsTrigger>
            </TabsList>
            <Select
              value={projectId}
              onValueChange={(value) => {
                setProjectId(value);
                setReportFilters(DEFAULT_DASHBOARD_FILTERS);
                setFeedbackFilters(DEFAULT_DASHBOARD_FILTERS);
              }}
            >
              <SelectTrigger className="min-w-0 sm:w-44" aria-label="Filter by project">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
                {projects
                  .filter((project) => !project.licenseLocked)
                  .map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Select
              value={String(range)}
              onValueChange={(value) =>
                setRange(DASHBOARD_RANGES.find((item) => String(item) === value) ?? 30)
              }
            >
              <SelectTrigger className="min-w-0 sm:w-40" aria-label="Time range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DASHBOARD_RANGES.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {rangeLabel(days)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {range === 'custom' && (
              <>
                <Input
                  aria-label="Start date"
                  type="date"
                  className="min-w-0 sm:w-40"
                  value={start}
                  max={end}
                  onChange={(event) => setStart(event.target.value)}
                />
                <Input
                  aria-label="End date"
                  type="date"
                  className="min-w-0 sm:w-40"
                  value={end}
                  min={start}
                  onChange={(event) => setEnd(event.target.value)}
                />
              </>
            )}
            {view === 'feedback' ? (
              <FeedbackFilters
                selection={selection}
                filters={feedbackFilters}
                onChange={setFeedbackFilters}
                enabled={valid}
              />
            ) : (
              <DashboardFilters
                categoryLabel="Category"
                filters={reportFilters}
                onChange={setReportFilters}
                categories={[
                  ...categoryOptions(
                    categoryBundle,
                    selectedProject ?? '',
                    projects.filter((project) => !project.licenseLocked)
                  ).map((item): [string, string] => [item.id, item.label]),
                  ['uncategorized', 'Uncategorized'],
                ]}
              />
            )}
          </div>
        </div>

        <TabsContent value="feedback">
          {valid ? (
            <FeedbackOverview selection={selection} filters={feedbackFilters} />
          ) : (
            <p role="alert">Choose a start date on or before the end date.</p>
          )}
        </TabsContent>
        <TabsContent value="reports">
          {!valid ? (
            <p role="alert">Choose a start date on or before the end date.</p>
          ) : !overview.data && overview.isError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden />
              <AlertTitle>The dashboard could not be loaded</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-3">
                Check your connection and try again.
                <Button size="sm" variant="outline" onClick={() => overview.refetch()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : !overview.data ? (
            <div className="flex h-64 items-center justify-center">
              <Spinner size="lg" className="text-primary" label="Loading dashboard" />
            </div>
          ) : (
            <div className="space-y-4">
              {canEdit && personal.data && <ImpactStrip personal={personal.data} />}
              <KpiRow overview={overview.data} />
              <div className="grid gap-4 xl:grid-cols-3">
                <IntakeChartCard
                  intake={overview.data.intake}
                  period={overview.data.period}
                  className="xl:col-span-2"
                />
                <BacklogPriorityCard
                  backlog={overview.data.backlogByPriority}
                  projectId={selectedProject}
                />
              </div>
              {canEdit && personal.data ? (
                <div className="grid gap-4 xl:grid-cols-3">
                  <ResolveTimeCard summary={personal.data.resolveTime} className="xl:col-span-2" />
                  <ActivityCard activity={overview.data.activity} fillHeight />
                </div>
              ) : (
                <ActivityCard activity={overview.data.activity} />
              )}
              <ReportListsCard
                needsAttention={overview.data.needsAttention}
                needsAttentionTotal={overview.data.needsAttentionTotal}
                assigned={assigned}
                recent={recent}
                projectId={selectedProject}
                canEdit={canEdit}
                resolveXp={game ? (personal.data?.resolveXp ?? null) : null}
                currentUserId={user.id}
              />
            </div>
          )}
        </TabsContent>
        <UnlockDialog achievementId={announcing} onClose={dismiss} />
      </Tabs>
    </TooltipProvider>
  );
}
