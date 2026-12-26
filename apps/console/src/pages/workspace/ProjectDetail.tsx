import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Navigate, Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Pin } from 'lucide-react';
import { legacyProfileTab } from '../../lib/legacyRoutes';
import { api } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { ProjectStatusBadge } from '../../components/project/ProjectStatusBadge';
import { Button } from '../../components/ui/button';
import { Spinner } from '../../components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../components/ui/tooltip';
import {
  ProjectSettingsPanel,
  type ProjectSettingsSection,
} from '../../components/project/ProjectSettingsPanel';
import { Reports } from './Reports';
import type { PinnedProject, ProjectSummary } from '@shared/types';

const ProjectWidgetTab = lazy(() =>
  import('../widget/profiles/ProjectWidgetTab').then((m) => ({ default: m.ProjectWidgetTab }))
);
const ProjectIntegrationsTab = lazy(() =>
  import('./ProjectIntegrationsTab').then((m) => ({ default: m.ProjectIntegrationsTab }))
);
const ProjectWorkflow = lazy(() =>
  import('../../components/project/ProjectWorkflow').then((m) => ({ default: m.ProjectWorkflow }))
);
const ProjectPrioritiesChannels = lazy(() =>
  import('../../components/project/ProjectPrioritiesChannels').then((m) => ({
    default: m.ProjectPrioritiesChannels,
  }))
);

// A chunk can fail after switching away, while another tab has unsaved edits.
// Keep the other panels mounted and let the user decide when to reload.
function DeferredTab({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={
        <div role="alert" className="space-y-3 py-12 text-center">
          <p>Could not load this tab. Save any changes before reloading the page.</p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        </div>
      }
    >
      <Suspense
        fallback={<Spinner label="Loading project tab" className="mx-auto my-12 text-primary" />}
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

type ApiError = Error & { response?: { data?: { message?: string } } };

const SETTINGS_TABS: { value: ProjectSettingsSection; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'notifications', label: 'Notifications' },
  { value: 'reporter-portal', label: 'Reporter Portal' },
];

type ProjectTab =
  | 'reports'
  | 'widget'
  | ProjectSettingsSection
  | 'workflow'
  | 'priorities-channels'
  | 'integrations';

function isSettingsTab(tab: ProjectTab): tab is ProjectSettingsSection {
  return SETTINGS_TABS.some((item) => item.value === tab);
}

function toProjectTab(value: string | null): ProjectTab {
  if (value === 'widget' || legacyProfileTab(value)) return 'widget';
  if (value === 'integrations') return 'integrations';
  if (value === 'workflow') return 'workflow';
  if (value === 'priorities-channels') return 'priorities-channels';
  return SETTINGS_TABS.find((item) => item.value === value)?.value ?? 'reports';
}

function PinButton({ projectId, projectName }: { projectId: string; projectName: string }) {
  const queryClient = useQueryClient();
  const { data: pinned = [] } = useQuery({
    queryKey: ['pinned-projects'],
    queryFn: async () =>
      (await api.get<{ projects: PinnedProject[] }>('/projects/pinned')).data.projects,
  });
  const isPinned = pinned.some((project) => project.id === projectId);
  const toggle = useMutation({
    mutationFn: async () =>
      isPinned ? api.delete(`/projects/${projectId}/pin`) : api.put(`/projects/${projectId}/pin`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['pinned-projects'] }),
    onError: (error: ApiError) =>
      toast.error(error.response?.data?.message || 'Failed to update pinned projects'),
  });

  const tooltip = isPinned ? 'Unpin from the sidebar' : 'Pin to the sidebar';

  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* The wrapper keeps the tooltip working while the button is disabled. */}
          <span className="inline-flex">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toggle.mutate()}
              disabled={toggle.isPending}
              aria-label={isPinned ? `Unpin ${projectName}` : `Pin ${projectName}`}
              aria-pressed={isPinned}
            >
              <Pin className={isPinned ? 'fill-current text-primary' : undefined} />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function ProjectDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const { hash } = useLocation();
  const requestedTab = toProjectTab(searchParams.get('tab'));
  const tab: ProjectTab = isAdmin ? requestedTab : 'reports';
  // Mounted on first visit and kept afterwards, so unsaved drafts survive tab switches.
  const [workflowMountedFor, setWorkflowMountedFor] = useState(tab === 'workflow' ? id : null);
  if (tab === 'workflow' && workflowMountedFor !== id) setWorkflowMountedFor(id);
  const workflowMounted = workflowMountedFor === id;

  const [prioritiesMountedFor, setPrioritiesMountedFor] = useState(
    tab === 'priorities-channels' ? id : null
  );
  if (tab === 'priorities-channels' && prioritiesMountedFor !== id) setPrioritiesMountedFor(id);
  const prioritiesMounted = prioritiesMountedFor === id;

  const { data: projects, isLoading } = useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/projects/summaries')).data.projects,
  });
  const project = projects?.find((candidate) => candidate.id === id);

  const backLink = (
    <Button variant="ghost" size="sm" asChild className="-ml-2">
      <Link to="/projects">
        <ArrowLeft />
        All Projects
      </Link>
    </Button>
  );

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="text-primary" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="space-y-4">
        {backLink}
        <Alert>
          <AlertDescription>This project does not exist or was deleted.</AlertDescription>
        </Alert>
      </div>
    );
  }

  const header = (
    <div className="space-y-2">
      {backLink}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">{project.name}</h1>
        <PinButton projectId={project.id} projectName={project.name} />
        <ProjectStatusBadge project={project} />
      </div>
    </div>
  );

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        {header}
        <Reports projectId={project.id} />
      </div>
    );
  }

  const legacy = legacyProfileTab(searchParams.get('tab'));
  if (legacy) {
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'widget');
    next.set('profileTab', legacy);
    return <Navigate replace to={{ search: next.toString(), hash }} />;
  }
  const tabList = (
    <TabsList variant="line">
      <TabsTrigger value="reports">Reports</TabsTrigger>
      <TabsTrigger value="widget">Widget</TabsTrigger>
      {SETTINGS_TABS.map((item) => (
        <TabsTrigger key={item.value} value={item.value}>
          {item.label}
        </TabsTrigger>
      ))}
      <TabsTrigger value="workflow">Workflow</TabsTrigger>
      <TabsTrigger value="priorities-channels">Report Settings</TabsTrigger>
      <TabsTrigger value="integrations">Integrations</TabsTrigger>
    </TabsList>
  );

  const selectTab = (value: string) => {
    const next = toProjectTab(value);
    setSearchParams(next === 'reports' ? {} : { tab: next });
  };

  return (
    <div className="space-y-6">
      {header}
      <Tabs value={tab} onValueChange={selectTab}>
        {/* On the Reports tab the tab bar shares a row with the Create Report button. */}
        {tab !== 'reports' && tabList}
        <TabsContent value="reports" className="mt-0">
          <Reports projectId={project.id} headerStart={tabList} />
        </TabsContent>
        <TabsContent value="widget" className="mt-6">
          <DeferredTab>
            <ProjectWidgetTab key={project.id} projectId={project.id} />
          </DeferredTab>
        </TabsContent>
        <TabsContent value="integrations" className="mt-6 max-w-4xl space-y-6">
          <DeferredTab>
            <ProjectIntegrationsTab projectId={project.id} />
          </DeferredTab>
        </TabsContent>
      </Tabs>
      {workflowMounted && (
        <div className={tab === 'workflow' ? undefined : 'hidden'}>
          <DeferredTab>
            <ProjectWorkflow projectId={project.id} />
          </DeferredTab>
        </div>
      )}
      {prioritiesMounted && (
        <div className={tab === 'priorities-channels' ? undefined : 'hidden'}>
          <DeferredTab>
            <ProjectPrioritiesChannels projectId={project.id} />
          </DeferredTab>
        </div>
      )}
      {/* Stays mounted across the settings tabs so unsaved edits survive switching tabs. */}
      <div className={isSettingsTab(tab) ? 'space-y-6' : 'hidden'}>
        <ProjectSettingsPanel
          projectId={project.id}
          section={isSettingsTab(tab) ? tab : 'general'}
        />
      </div>
    </div>
  );
}
