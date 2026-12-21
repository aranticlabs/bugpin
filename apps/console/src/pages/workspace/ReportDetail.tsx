import { Disclosure } from '../../components/Disclosure';
import { ReportCategoryBadge } from '../../components/report/ReportCategoryBadge';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useParams, useNavigate } from 'react-router-dom';
import { readReportOrigin } from '../../lib/reportOrigin';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ScrollArea } from '../../components/ui/scroll-area';
import { api, isApiError, getApiErrorMessage } from '../../api/client';
import { apiUrl } from '../../api/base';
import { useAuth } from '../../contexts/AuthContext';
import { useIntegrations, useForwardReport } from '../../hooks/useIntegrations';
import { useReporterMessages, useSendReporterMessage } from '../../hooks/useReporterMessages';
import { PortalAccessConfirmation } from '../../components/report-detail/PortalAccessConfirmation';
import { CategoryActions } from '../../components/report-detail/CategoryActions';
import { FeedbackReview } from '../../components/report-detail/FeedbackReview';
import { ConversationCard } from '../../components/report-detail/ConversationCard';
import { usePreference } from '../../hooks/useUserPreferences';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import {
  ReportChannelLabel,
  ReportPriorityLabel,
  ReportStatusLabel,
} from '../../components/report/ReportStatusPriority';
import { useReportCategories, withCategoryLabel } from '../../hooks/useReportCategories';
import { useChannels } from '../../hooks/useChannels';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import { getAllowedNextStatusIds, getStatusCategory } from '@shared/workflow';
import { Label } from '../../components/ui/label';
import { Separator } from '../../components/ui/separator';
import { Textarea } from '../../components/ui/textarea';
import { Checkbox } from '../../components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import {
  ChevronLeft,
  ChevronDown,
  Download,
  ExternalLink,
  Send,
  ZoomIn,
  AlertCircle,
  RefreshCw,
  CheckCircle,
  MessageSquare,
} from 'lucide-react';
import { Github } from '../../components/icons/Github';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '../../components/ui/collapsible';
import { UserAvatar } from '../../components/ui/user-avatar';
import { Spinner } from '../../components/ui/spinner';
import { formatDateTime } from '../../lib/format';
import { cn } from '../../lib/utils';
import { ImageLightbox, type LightboxImage } from '../../components/report/ImageLightbox';
import { formatMarkCount, pageMarkGroupsByFile } from '../../lib/liveAnnotation';
import {
  activityTypeTone,
  consoleEntryTone,
  networkErrorTone,
} from '../../components/report/logTone';
import {
  buildPermalink,
  defaultExportOptions,
  toPlain,
  type ExportSectionToggles,
} from '../../lib/reportExport';
import { CopySectionButton } from '../../components/report/CopySectionButton';
import { ExportDiagnosticsMenu } from '../../components/report/ExportDiagnosticsMenu';
import { ActivityDialog } from '../../components/report/ActivityDialog';
import { useReportHistory } from '../../hooks/useReportHistory';
import { OwnerField } from '../../components/report/OwnerField';
import {
  type AppSettings,
  type FileRecord,
  type Project,
  type Submission,
  type ReportSource,
  type User,
} from '@shared/types';
import { formatMediaDetails, type MediaMetadata } from '@shared/media-metadata';
import { RECORDING_QUALITY_LABELS } from '@shared/recording-quality';
import { effectiveReporterPortal } from '@shared/reporter-portal';

const UNASSIGNED_VALUE = '__unassigned__';

function SectionTrigger({
  title,
  count,
  standalone = false,
}: {
  title: string;
  /** Shown in parentheses after the title */
  count?: ReactNode;
  /** True when the trigger spans the whole header, with no action button beside it */
  standalone?: boolean;
}) {
  return (
    <CollapsibleTrigger
      className={cn(
        'flex cursor-pointer items-center justify-between p-6 text-left outline-none transition-colors hover:bg-primary-tint focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        standalone ? 'w-full rounded-t-xl' : 'flex-1 rounded-tl-xl'
      )}
    >
      <CardTitle>
        {title}
        {count !== undefined && (
          <span className="ml-2 text-sm font-normal text-muted-foreground">({count})</span>
        )}
      </CardTitle>
      <ChevronDown className="ml-2 h-4 w-4 text-muted-foreground transition-transform duration-200 [[data-state=open]_&]:rotate-180" />
    </CollapsibleTrigger>
  );
}

export function ReportDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const origin = readReportOrigin(useLocation().state);
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const mayEdit = user?.role === 'admin' || user?.role === 'editor';

  const [detailsOpen, setDetailsOpen] = usePreference('reportDetailsOpen', true, {
    legacyKey: 'bugpin.report-detail.details-open',
    parseLegacy: (raw) => raw === 'true',
  });
  const [pageInfoOpen, setPageInfoOpen] = usePreference('reportPageInfoOpen', true, {
    legacyKey: 'bugpin.report-detail.page-info-open',
    parseLegacy: (raw) => raw === 'true',
  });
  const [environmentOpen, setEnvironmentOpen] = usePreference('reportEnvironmentOpen', true, {
    legacyKey: 'bugpin.report-detail.environment-open',
    parseLegacy: (raw) => raw === 'true',
  });
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [viewingImage, setViewingImage] = useState<LightboxImage | null>(null);
  const [videoMetadata, setVideoMetadata] = useState<Record<string, MediaMetadata>>({});
  const [resolveMessage, setResolveMessage] = useState('');
  const [confirmResolutionAccess, setConfirmResolutionAccess] = useState(false);
  const [resolveCcSender, setResolveCcSender] = useState(false);
  const [showResolveMessage, setShowResolveMessage] = useState(false);
  const [justResolved, setJustResolved] = useState(false);
  const [localStatus, setLocalStatus] = useState<string>('');
  const [localPriority, setLocalPriority] = useState<string>('');
  const [localAssignedTo, setLocalAssignedTo] = useState<string>(UNASSIGNED_VALUE);

  const { data, isLoading, error } = useQuery({
    queryKey: ['report', id],
    queryFn: async () => {
      const response = await api.get(`/reports/${id}`);
      return response.data;
    },
    enabled: !!id,
  });

  const canEdit = mayEdit && !data?.report?.licenseLocked;
  const reportProjectId: string | null = data?.report?.projectId ?? null;
  const { workflow, visibleStatuses } = useWorkflow(reportProjectId);
  const { visiblePriorities } = usePriorities(reportProjectId);
  const categoryBundle = useReportCategories();
  const { channelById } = useChannels(reportProjectId);

  const loadedReportId: string | undefined = data?.report?.status ? data.report.id : undefined;
  useEffect(() => {
    if (!loadedReportId) return;
    api
      .post(`/reports/${loadedReportId}/views`)
      .then(() => queryClient.invalidateQueries({ queryKey: ['viewed-reports'] }))
      .catch(() => undefined);
  }, [loadedReportId, queryClient]);

  // Listing and forwarding integrations are admin-only on the server.
  const { data: integrations } = useIntegrations(isAdmin ? data?.report?.projectId : undefined);

  const { data: assignableUsers = [] } = useQuery({
    queryKey: ['assignable-users'],
    queryFn: async () => {
      const response = await api.get('/users/assignable');
      return response.data.users as User[];
    },
    enabled: canEdit,
  });

  // Admin-only endpoints: other roles read the portal and messaging state from the conversation.
  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const response = await api.get('/settings');
      return response.data.settings as AppSettings;
    },
    enabled: !!data?.report?.projectId && isAdmin,
  });

  const { data: projectData } = useQuery({
    queryKey: ['project', data?.report?.projectId],
    queryFn: async () => {
      const response = await api.get(`/projects/${data?.report?.projectId}`);
      return response.data.project as Project;
    },
    enabled: !!data?.report?.projectId && isAdmin,
  });

  const markReporterActivitySeen = useMutation({
    mutationFn: (lastReporterActivityAt: string) =>
      api.post(`/reports/${id}/reporter-activity/seen`, { lastReporterActivityAt }),
    onSuccess: () => {
      for (const queryKey of [['report', id], ['reports'], ['reporter-activity-count']])
        void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) =>
      toast.error(getApiErrorMessage(error, 'Could not mark reporter activity as seen')),
  });

  const conversation = useReporterMessages(id ?? '');
  const resolutionSend = useSendReporterMessage(id ?? '');

  useEffect(() => {
    setResolveMessage('');
    setConfirmResolutionAccess(false);
    setResolveCcSender(false);
    setShowResolveMessage(false);
    setJustResolved(false);
  }, [id]);

  const { data: reportHistory = [], isLoading: historyLoading } = useReportHistory(id);

  const forwardMutation = useForwardReport();

  const retrySyncMutation = useMutation({
    mutationFn: async () => {
      const response = await api.post(`/reports/${id}/retry-sync`);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['report', id] });
      toast.success('Sync retry initiated');
    },
    onError: (err: Error & { response?: { data?: { message?: string } } }) => {
      toast.error(err.response?.data?.message || 'Failed to retry sync');
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (updates: {
      status?: string;
      priority?: string;
      assignedTo?: string | null;
    }) => {
      const response = await api.patch(`/reports/${id}`, updates);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['report', id] });
      queryClient.invalidateQueries({ queryKey: ['report-history', id] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['recent-reports'] });
      queryClient.invalidateQueries({ queryKey: ['feedback'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.success('Report updated successfully');
    },
    onError: (err: Error & { response?: { data?: { message?: string } } }) => {
      toast.error(err.response?.data?.message || 'Failed to update report');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await api.delete(`/reports/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['recent-reports'] });
      queryClient.invalidateQueries({ queryKey: ['feedback'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.success('Report deleted successfully');
      navigate(origin.path);
    },
    onError: (err: Error & { response?: { data?: { message?: string } } }) => {
      toast.error(err.response?.data?.message || 'Failed to delete report');
    },
  });

  const serverReport = data?.report as Submission | undefined;
  const serverStatus = serverReport?.status;
  const serverPriority = serverReport?.priority;
  const serverAssignedTo = serverReport?.assignedTo;

  useEffect(() => {
    if (serverStatus) setLocalStatus(serverStatus);
  }, [serverStatus]);

  useEffect(() => {
    if (serverPriority) setLocalPriority(serverPriority);
  }, [serverPriority]);

  useEffect(() => {
    setLocalAssignedTo(serverAssignedTo ?? UNASSIGNED_VALUE);
  }, [serverAssignedTo]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner size="lg" className="text-primary" />
      </div>
    );
  }

  if (error || !data?.report) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Report not found</p>
        <Button variant="outline" onClick={() => navigate(origin.path)} className="mt-4">
          Back to {origin.label}
        </Button>
      </div>
    );
  }

  const { report, files } = data as {
    report: Submission;
    files: FileRecord[];
  };
  const pageMarkGroups = pageMarkGroupsByFile(report.annotations);
  const consoleErrors = report.metadata.consoleErrors ?? [];
  const networkErrors = report.metadata.networkErrors ?? [];
  const userActivity = report.metadata.userActivity ?? [];
  const appName = settingsData?.appName || 'BugPin';
  const manualChannel = report.metadata.manualContext?.channel;
  const feedback = report.status == null;
  const allowedNextStatusIds = report.status
    ? getAllowedNextStatusIds(workflow, report.status)
    : [];
  const hasPageInfo = Boolean(
    report.metadata?.url ||
    report.metadata?.title ||
    report.metadata?.referrer ||
    report.metadata?.pageLoadTime ||
    report.metadata?.timezone
  );
  const hasEnvironment = Boolean(
    report.metadata?.browser?.name ||
    report.metadata?.browser?.version ||
    report.metadata?.device?.os ||
    report.metadata?.device?.osVersion ||
    report.metadata?.device?.type ||
    report.metadata?.viewport?.width ||
    report.metadata?.viewport?.height
  );

  const sectionPlain = (section: keyof ExportSectionToggles): string => {
    const base = defaultExportOptions(buildPermalink(report.id));
    const sections: ExportSectionToggles = {
      summary: false,
      environment: false,
      page: false,
      liveAnnotation: false,
      console: false,
      network: false,
      userActivity: false,
      storageKeys: false,
      reporter: false,
    };
    sections[section] = true;
    return toPlain(withCategoryLabel(categoryBundle, report), { ...base, sections });
  };

  const portal = conversation.portal;
  const messagingEnabled =
    portal?.messagingEnabled ??
    (projectData?.settings?.notifyReporter === false
      ? false
      : (projectData?.settings?.reporterNotifications?.messagingEnabled ??
        settingsData?.reporterNotifications?.messagingEnabled ??
        true));
  const portalEnabled =
    portal?.portalEnabled ??
    (projectData ? effectiveReporterPortal(projectData.settings, settingsData).enabled : undefined);
  const projectActive = portal?.projectActive ?? projectData?.isActive;
  const maxImageMb =
    portal?.maxImageMb ??
    projectData?.settings?.uploadLimits?.maxImageUploadSizeMb ??
    settingsData?.uploadLimits?.maxImageUploadSizeMb;
  const maxVideoMb =
    portal?.maxVideoMb ??
    projectData?.settings?.uploadLimits?.maxVideoUploadSizeMb ??
    settingsData?.uploadLimits?.maxVideoUploadSizeMb;

  const hasRecipient = Boolean(report.reporterId || report.claimableEmail || report.reporterEmail);

  const handleStatusChange = (value: string) => {
    if (value === report.status) return;
    const previous = localStatus;
    setLocalStatus(value);
    const resolves =
      getStatusCategory(workflow, value) === 'resolved' &&
      getStatusCategory(workflow, previous) !== 'resolved';
    if (resolves && hasRecipient && messagingEnabled) {
      setJustResolved(true);
    } else {
      setJustResolved(false);
      setShowResolveMessage(false);
      setResolveMessage('');
      setResolveCcSender(false);
    }
    updateMutation.mutate(
      { status: value },
      {
        onError: () => setLocalStatus(previous),
      }
    );
  };

  const handlePriorityChange = (value: string) => {
    if (value === report.priority) return;
    const previous = localPriority;
    setLocalPriority(value);
    updateMutation.mutate(
      { priority: value },
      {
        onError: () => setLocalPriority(previous),
      }
    );
  };

  const handleAssigneeChange = (value: string) => {
    const nextAssignedTo = value === UNASSIGNED_VALUE ? null : value;
    if ((report.assignedTo ?? null) === nextAssignedTo) return;
    const previous = localAssignedTo;
    setLocalAssignedTo(value);
    updateMutation.mutate(
      { assignedTo: nextAssignedTo },
      {
        onError: () => setLocalAssignedTo(previous),
      }
    );
  };

  const handleSendResolveMessage = (confirmPortalAccess = false) => {
    if (!resolveMessage.trim() || resolutionSend.isPending) return;
    if (!confirmPortalAccess && conversation.portal?.requiresPortalAccessConfirmation) {
      resolutionSend.reset();
      setConfirmResolutionAccess(true);
      return;
    }
    resolutionSend.mutate(
      {
        message: resolveMessage.trim(),
        ccSender: resolveCcSender,
        confirmPortalAccess: confirmPortalAccess || undefined,
      },
      {
        onError: (error) => {
          if (isApiError(error) && error.response?.data?.error === 'CONFIRMATION_REQUIRED')
            setConfirmResolutionAccess(true);
          else setConfirmResolutionAccess(false);
        },
        onSuccess: () => {
          setResolveMessage('');
          setConfirmResolutionAccess(false);
          setResolveCcSender(false);
          setShowResolveMessage(false);
          setJustResolved(false);
        },
      }
    );
  };

  const handleForward = async (integrationId: string, integrationName: string) => {
    if (!id) return;

    try {
      await forwardMutation.mutateAsync({
        reportId: id,
        integrationId,
      });
      toast.success(`Report forwarded to ${integrationName}`);
      queryClient.invalidateQueries({ queryKey: ['report', id] });
    } catch (error) {
      console.error('Failed to forward report:', error);
    }
  };

  const activeIntegrations = integrations?.filter((i) => i.isActive) || [];

  return (
    <div className="space-y-6">
      {report.licenseLocked && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          This project is read-only because it is not covered by the current license. Its reports
          and files remain available.
        </p>
      )}
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(origin.path)}
            className="mb-2 -ml-2 text-muted-foreground"
          >
            <ChevronLeft className="h-4 w-4 mr-1" />
            Back to {origin.label}
          </Button>
          <h1 className="text-2xl font-bold">{report.title}</h1>
          <div className="flex flex-wrap gap-2 mt-2">
            <ReportCategoryBadge {...report} />
            {report.promotedAt && <Badge variant="secondary">Promoted</Badge>}
            {!feedback && report.rating && <Badge variant="outline">{report.rating} / 5</Badge>}
          </div>
        </div>
        <div className="flex gap-2">
          <ActivityDialog
            entries={reportHistory}
            isLoading={historyLoading}
            projectId={reportProjectId}
          />
          <ExportDiagnosticsMenu report={withCategoryLabel(categoryBundle, report)} />
          {!feedback && canEdit && isAdmin && activeIntegrations.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={forwardMutation.isPending}>
                  {forwardMutation.isPending ? (
                    <>
                      <Spinner size="sm" className="mr-2" />
                      Forwarding...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4 mr-2" />
                      Forward
                    </>
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {activeIntegrations.map((integration) => (
                  <DropdownMenuItem
                    key={integration.id}
                    onClick={() => handleForward(integration.id, integration.name)}
                  >
                    {integration.type === 'github' && 'GitHub: '}
                    {integration.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canEdit && isAdmin && (
            <Button
              variant="outline-destructive"
              onClick={() => setShowDeleteDialog(true)}
              disabled={deleteMutation.isPending}
            >
              Delete
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main content */}
        <div className="min-w-0 lg:col-span-2 space-y-6">
          {/* Screenshots/Media */}
          {files?.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{files.length === 1 ? 'Media' : `Media (${files.length})`}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className={cn('grid gap-4', files.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
                  {files.map((file) => {
                    const fileUrl = apiUrl(`/reports/${id}/files/${file.id}`);
                    const isVideo = file.mimeType?.startsWith('video/');
                    const metadata = { ...file, ...videoMetadata[file.id] };
                    const timestamp = file.capturedAt ?? file.createdAt;
                    const pageMarks = isVideo ? undefined : pageMarkGroups.get(file.id);
                    const details = [
                      file.recordingQuality && RECORDING_QUALITY_LABELS[file.recordingQuality],
                      formatMediaDetails(metadata, 'en'),
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <div
                        key={file.id}
                        className="relative group min-w-0 overflow-hidden rounded-lg border bg-background"
                      >
                        {isVideo ? (
                          <video
                            src={fileUrl}
                            controls
                            preload="metadata"
                            className={cn(
                              'w-full bg-black object-contain',
                              files.length > 1 ? 'max-h-50' : 'max-h-100'
                            )}
                            onLoadedMetadata={(event) => {
                              const video = event.currentTarget;
                              setVideoMetadata((current) => ({
                                ...current,
                                [file.id]: {
                                  width: video.videoWidth || file.width,
                                  height: video.videoHeight || file.height,
                                  durationMs: Number.isFinite(video.duration)
                                    ? Math.round(video.duration * 1000)
                                    : file.durationMs,
                                },
                              }));
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setViewingImage({
                                url: fileUrl,
                                filename: file.filename || `screenshot-${file.id}.png`,
                                pageMarks,
                                naturalSize:
                                  file.width && file.height
                                    ? { width: file.width, height: file.height }
                                    : null,
                              })
                            }
                            className="relative block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary rounded-lg"
                          >
                            <img
                              src={fileUrl}
                              alt={file.filename || 'Screenshot'}
                              className={cn(
                                'w-full bg-muted object-contain',
                                files.length > 1 ? 'max-h-50' : 'max-h-100'
                              )}
                            />
                            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors rounded-lg flex items-center justify-center">
                              <ZoomIn className="w-8 h-8 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg" />
                            </div>
                            {pageMarks && (
                              <Badge className="pointer-events-none absolute left-2 top-2 shadow-sm">
                                {formatMarkCount(pageMarks.marks.length)}
                              </Badge>
                            )}
                          </button>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1.5 text-xs text-muted-foreground border-t border-solid border-border">
                          {timestamp && (
                            <span title={new Date(timestamp).toLocaleString()}>
                              {new Date(timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                          <span className="min-w-0 break-words">{details}</span>
                        </div>
                        <a
                          href={fileUrl}
                          download={file.filename || `screenshot-${file.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-2 right-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-md bg-black/60 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity hover:bg-black/80"
                          title="Download"
                          aria-label={`Download ${file.filename || 'screenshot'}`}
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Image Lightbox */}
          <ImageLightbox image={viewingImage} onClose={() => setViewingImage(null)} />

          {/* Description */}
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Description</CardTitle>
              {report.description && (
                <CopySectionButton
                  label="description"
                  getContent={() => report.description ?? ''}
                />
              )}
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {report.description || 'No description provided'}
              </p>
              {report.promotedAt && (
                <Disclosure
                  label="Original feedback"
                  className="mt-4 border-t pt-3"
                  contentClassName="space-y-1 text-sm"
                >
                  {report.originalTitle &&
                    !report.originalDescription?.startsWith(report.originalTitle) && (
                      <p className="font-medium">{report.originalTitle}</p>
                    )}
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">
                    {report.originalDescription}
                  </p>
                </Disclosure>
              )}
            </CardContent>
          </Card>

          <PortalAccessConfirmation
            open={confirmResolutionAccess}
            busy={resolutionSend.isPending}
            onOpenChange={(open) => {
              setConfirmResolutionAccess(open);
              if (!open) resolutionSend.reset();
            }}
            onConfirm={() => handleSendResolveMessage(true)}
          />
          <ConversationCard
            key={report.id}
            reportId={report.id}
            conversation={conversation}
            originalFiles={files}
            canEdit={canEdit && (!feedback || hasRecipient)}
            messagingEnabled={messagingEnabled}
            hasRecipient={hasRecipient}
            portalEnabled={portalEnabled}
            projectActive={projectActive}
            hasOwner={Boolean(report.reporterId)}
            newReporterActivityAt={
              report.hasNewReporterActivity ? report.lastReporterActivityAt : undefined
            }
            onMarkSeen={markReporterActivitySeen.mutateAsync}
            maxImageMb={maxImageMb}
            maxVideoMb={maxVideoMb}
          />

          {/* Console Output */}
          {consoleErrors.length > 0 && (
            <Collapsible>
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0 p-0">
                  <SectionTrigger title="Console Output" count={consoleErrors.length} />
                  <div className="pr-3 pl-1">
                    <CopySectionButton
                      label="console output"
                      getContent={() => sectionPlain('console')}
                    />
                  </div>
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="pt-4">
                    <ScrollArea className="max-h-150" contentClassName="space-y-2 pr-2">
                      {consoleErrors.map(
                        (
                          err: { type: string; message: string; source?: string; line?: number },
                          i: number
                        ) => (
                          <div
                            key={i}
                            className={cn(
                              'rounded-lg px-4 py-2 font-mono text-sm',
                              consoleEntryTone(err.type)
                            )}
                          >
                            <span className="font-semibold uppercase text-xs mr-2">
                              [{err.type}]
                            </span>
                            {err.message}
                            {err.source && (
                              <span className="block text-xs opacity-70 mt-1">
                                {err.source}
                                {err.line && `:${err.line}`}
                              </span>
                            )}
                          </div>
                        )
                      )}
                    </ScrollArea>
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}

          {/* Network Errors */}
          {networkErrors.length > 0 && (
            <Collapsible>
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0 p-0">
                  <SectionTrigger title="Network Errors" count={networkErrors.length} />
                  <div className="pr-3 pl-1">
                    <CopySectionButton
                      label="network errors"
                      getContent={() => sectionPlain('network')}
                    />
                  </div>
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="space-y-2 pt-4">
                    {networkErrors.map(
                      (
                        err: { url: string; method: string; status: number; statusText: string },
                        i: number
                      ) => (
                        <div
                          key={i}
                          className={cn(
                            'rounded-lg px-4 py-2 font-mono text-sm',
                            networkErrorTone(err.status)
                          )}
                        >
                          <span className="font-semibold">
                            {err.status === 0 ? 'Network Error' : err.status} {err.statusText}
                          </span>
                          <span className="mx-2 opacity-50">|</span>
                          <span className="uppercase text-xs">{err.method}</span>
                          <span className="block text-xs opacity-70 mt-1 break-all">{err.url}</span>
                        </div>
                      )
                    )}
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}

          {/* User Activity Trail */}
          {userActivity.length > 0 && (
            <Collapsible>
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0 p-0">
                  <SectionTrigger
                    title="User Activity Trail"
                    count={`${userActivity.length} events`}
                  />
                  <div className="pr-3 pl-1">
                    <CopySectionButton
                      label="user activity"
                      getContent={() => sectionPlain('userActivity')}
                    />
                  </div>
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="pt-4">
                    <ScrollArea className="max-h-120" contentClassName="space-y-2 pr-2">
                      {userActivity.map(
                        (
                          activity: {
                            type: string;
                            text?: string;
                            url?: string;
                            inputType?: string;
                            timestamp: string;
                          },
                          i: number
                        ) => (
                          <div
                            key={i}
                            className="flex items-start gap-3 px-3 py-2 rounded-lg bg-muted/50 text-sm"
                          >
                            <span
                              className={cn(
                                'shrink-0 rounded px-2 py-0.5 text-xs font-medium uppercase',
                                activityTypeTone(activity.type)
                              )}
                            >
                              {activity.type}
                            </span>
                            <div className="flex-1 min-w-0">
                              {activity.type === 'button' && (
                                <span className="font-medium">"{activity.text}"</span>
                              )}
                              {activity.type === 'link' && (
                                <span>
                                  {activity.text && (
                                    <span className="font-medium">"{activity.text}"</span>
                                  )}
                                  {activity.url && (
                                    <span className="ml-1 text-muted-foreground text-xs break-all">
                                      → {activity.url}
                                    </span>
                                  )}
                                </span>
                              )}
                              {activity.type === 'input' && (
                                <span>
                                  <span className="text-muted-foreground">
                                    {activity.inputType}
                                  </span>
                                  {activity.text && (
                                    <span className="ml-1 font-medium">"{activity.text}"</span>
                                  )}
                                </span>
                              )}
                              {activity.type === 'select' && (
                                <span>
                                  {activity.text ? (
                                    <span className="font-medium">"{activity.text}"</span>
                                  ) : (
                                    <span className="text-muted-foreground">dropdown</span>
                                  )}
                                </span>
                              )}
                              {activity.type === 'checkbox' && (
                                <span>
                                  {activity.text ? (
                                    <span className="font-medium">"{activity.text}"</span>
                                  ) : (
                                    <span className="text-muted-foreground">checkbox</span>
                                  )}
                                </span>
                              )}
                              {activity.type === 'other' && activity.text && (
                                <span className="font-medium">"{activity.text}"</span>
                              )}
                            </div>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {formatDateTime(activity.timestamp)}
                            </span>
                          </div>
                        )
                      )}
                    </ScrollArea>
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}

          {/* Storage Keys */}
          {report.metadata?.storageKeys &&
            (report.metadata.storageKeys.cookies?.length > 0 ||
              report.metadata.storageKeys.localStorage?.length > 0 ||
              report.metadata.storageKeys.sessionStorage?.length > 0) && (
              <Collapsible>
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0 p-0">
                    <SectionTrigger
                      title="Storage Keys"
                      count={
                        (report.metadata.storageKeys.cookies?.length || 0) +
                        (report.metadata.storageKeys.localStorage?.length || 0) +
                        (report.metadata.storageKeys.sessionStorage?.length || 0)
                      }
                    />
                    <div className="pr-3 pl-1">
                      <CopySectionButton
                        label="storage keys"
                        getContent={() => sectionPlain('storageKeys')}
                      />
                    </div>
                  </CardHeader>
                  <CollapsibleContent>
                    <CardContent className="pt-4">
                      <ScrollArea className="max-h-100">
                        <table className="w-full text-sm">
                          <thead className="sticky top-0 bg-background">
                            <tr className="border-b">
                              <th className="text-left py-2 pr-4 font-medium text-muted-foreground">
                                Type
                              </th>
                              <th className="text-left py-2 font-medium text-muted-foreground">
                                Key
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.metadata.storageKeys.cookies?.map((key: string, i: number) => (
                              <tr key={`cookie-${i}`} className="border-b border-muted/50">
                                <td className="py-1.5 pr-4">
                                  <Badge variant="outline" className="text-xs">
                                    Cookie
                                  </Badge>
                                </td>
                                <td className="py-1.5 font-mono text-xs break-all">{key}</td>
                              </tr>
                            ))}
                            {report.metadata.storageKeys.localStorage?.map(
                              (key: string, i: number) => (
                                <tr key={`local-${i}`} className="border-b border-muted/50">
                                  <td className="py-1.5 pr-4">
                                    <Badge variant="outline" className="text-xs">
                                      Local
                                    </Badge>
                                  </td>
                                  <td className="py-1.5 font-mono text-xs break-all">{key}</td>
                                </tr>
                              )
                            )}
                            {report.metadata.storageKeys.sessionStorage?.map(
                              (key: string, i: number) => (
                                <tr key={`session-${i}`} className="border-b border-muted/50">
                                  <td className="py-1.5 pr-4">
                                    <Badge variant="outline" className="text-xs">
                                      Session
                                    </Badge>
                                  </td>
                                  <td className="py-1.5 font-mono text-xs break-all">{key}</td>
                                </tr>
                              )
                            )}
                          </tbody>
                        </table>
                      </ScrollArea>
                    </CardContent>
                  </CollapsibleContent>
                </Card>
              </Collapsible>
            )}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Status & Priority */}
          <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
            <Card>
              <CardHeader className="p-0">
                <SectionTrigger title="Details" standalone />
              </CardHeader>
              <CollapsibleContent>
                <CardContent className="space-y-4 pt-4">
                  {feedback ? (
                    <FeedbackReview {...report} canEdit={canEdit} />
                  ) : (
                    <>
                      <div className="space-y-1">
                        <Label className="text-muted-foreground block">Status</Label>
                        {canEdit ? (
                          <>
                            <Select value={localStatus} onValueChange={handleStatusChange}>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {visibleStatuses
                                  .filter(
                                    (item) =>
                                      item.id === localStatus ||
                                      item.id === report.status ||
                                      allowedNextStatusIds.includes(item.id)
                                  )
                                  .map((item) => (
                                    <SelectItem key={item.id} value={item.id}>
                                      <ReportStatusLabel
                                        status={item.id}
                                        projectId={reportProjectId}
                                      />
                                    </SelectItem>
                                  ))}
                                {localStatus &&
                                  !visibleStatuses.some((item) => item.id === localStatus) && (
                                    <SelectItem value={localStatus}>
                                      <ReportStatusLabel
                                        status={localStatus}
                                        projectId={reportProjectId}
                                      />
                                    </SelectItem>
                                  )}
                              </SelectContent>
                            </Select>
                            {justResolved &&
                              getStatusCategory(workflow, localStatus) === 'resolved' &&
                              hasRecipient &&
                              messagingEnabled && (
                                <div className="mt-2 space-y-2">
                                  <Button
                                    type="button"
                                    variant="link"
                                    className="h-auto gap-1 p-0 [&_svg]:size-3"
                                    onClick={() => {
                                      setShowResolveMessage(!showResolveMessage);
                                      if (showResolveMessage) {
                                        setResolveMessage('');
                                        resolutionSend.reset();
                                      }
                                    }}
                                  >
                                    <MessageSquare />
                                    {showResolveMessage
                                      ? 'Cancel message'
                                      : 'Send a message to the reporter?'}
                                  </Button>
                                  {showResolveMessage && (
                                    <>
                                      <Textarea
                                        placeholder="Optional message to send to the reporter..."
                                        value={resolveMessage}
                                        onChange={(e) => setResolveMessage(e.target.value)}
                                        rows={3}
                                        className="text-sm"
                                      />
                                      {resolutionSend.error &&
                                        !(
                                          isApiError(resolutionSend.error) &&
                                          resolutionSend.error.response?.data?.error ===
                                            'CONFIRMATION_REQUIRED'
                                        ) && (
                                          <p role="alert" className="text-sm text-destructive">
                                            {getApiErrorMessage(
                                              resolutionSend.error,
                                              'Failed to send message'
                                            )}
                                          </p>
                                        )}
                                      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                                        <Checkbox
                                          checked={resolveCcSender}
                                          onCheckedChange={(checked) =>
                                            setResolveCcSender(checked === true)
                                          }
                                        />
                                        Send me a copy
                                      </label>
                                      <Button
                                        size="sm"
                                        onClick={() => handleSendResolveMessage()}
                                        disabled={
                                          !resolveMessage.trim() || resolutionSend.isPending
                                        }
                                      >
                                        {resolutionSend.isPending ? (
                                          <>
                                            <Spinner size="sm" className="mr-2" />
                                            Sending...
                                          </>
                                        ) : (
                                          <>
                                            <Send className="h-4 w-4 mr-2" />
                                            Send Message
                                          </>
                                        )}
                                      </Button>
                                    </>
                                  )}
                                </div>
                              )}
                          </>
                        ) : (
                          <div>
                            <ReportStatusLabel status={report.status} projectId={reportProjectId} />
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-muted-foreground block">Priority</Label>
                        {canEdit ? (
                          <Select value={localPriority} onValueChange={handlePriorityChange}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {visiblePriorities.map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  <ReportPriorityLabel
                                    priority={item.id}
                                    projectId={reportProjectId}
                                  />
                                </SelectItem>
                              ))}
                              {localPriority &&
                                !visiblePriorities.some((item) => item.id === localPriority) && (
                                  <SelectItem value={localPriority}>
                                    <ReportPriorityLabel
                                      priority={localPriority}
                                      projectId={reportProjectId}
                                    />
                                  </SelectItem>
                                )}
                            </SelectContent>
                          </Select>
                        ) : (
                          <div>
                            <ReportPriorityLabel
                              priority={report.priority}
                              projectId={reportProjectId}
                            />
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-muted-foreground block">Assignee</Label>
                        {canEdit ? (
                          <Select value={localAssignedTo} onValueChange={handleAssigneeChange}>
                            <SelectTrigger>
                              <SelectValue>
                                {(() => {
                                  if (localAssignedTo === UNASSIGNED_VALUE) {
                                    return (
                                      <span className="text-muted-foreground">Unassigned</span>
                                    );
                                  }
                                  const selected =
                                    assignableUsers.find((u) => u.id === localAssignedTo) ??
                                    (localAssignedTo === report.assignedTo
                                      ? report.assignee
                                      : undefined);
                                  return selected ? (
                                    <AssigneeDisplay user={selected} size="sm" />
                                  ) : (
                                    <span className="text-muted-foreground">Unassigned</span>
                                  );
                                })()}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={UNASSIGNED_VALUE}>Unassigned</SelectItem>
                              {assignableUsers.map((assignee) => (
                                <SelectItem
                                  key={assignee.id}
                                  value={assignee.id}
                                  textValue={assignee.name}
                                >
                                  <AssigneeDisplay user={assignee} size="sm" />
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <AssigneeDisplay user={report.assignee} showEmail />
                        )}
                      </div>
                    </>
                  )}
                  {canEdit && (
                    <CategoryActions key={report.id} report={report} users={assignableUsers} />
                  )}
                  <OwnerField report={report} canEdit={canEdit && (!feedback || hasRecipient)} />
                  <Separator />
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground flex-shrink-0">Source</span>
                      <SourceBadge source={report.source} />
                    </div>
                    {manualChannel && (
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-muted-foreground flex-shrink-0">Channel</span>
                        <ReportChannelLabel channel={manualChannel} projectId={reportProjectId} />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground flex-shrink-0">Created</span>
                      <span>{formatDateTime(report.createdAt)}</span>
                    </div>
                    {(report.reporterEmail || report.reporterName) && (
                      <div className="flex items-start justify-between gap-4">
                        <span className="text-muted-foreground flex-shrink-0">Reporter</span>
                        <div className="text-right min-w-0">
                          {report.reporterName && <p className="truncate">{report.reporterName}</p>}
                          {report.reporterEmail && (
                            <p className="text-muted-foreground truncate">{report.reporterEmail}</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>

          {/* Page Info */}
          {hasPageInfo && (
            <Collapsible open={pageInfoOpen} onOpenChange={setPageInfoOpen}>
              <Card>
                <CardHeader className="p-0">
                  <SectionTrigger title="Page Info" standalone />
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="space-y-3 text-sm pt-4">
                    <InfoRow label="URL" value={report.metadata?.url} isLink />
                    <InfoRow label="Page Title" value={report.metadata?.title} />
                    <InfoRow label="Referrer" value={report.metadata?.referrer} isLink />
                    <InfoRow
                      label="Load Time"
                      value={
                        report.metadata?.pageLoadTime
                          ? `${report.metadata.pageLoadTime}ms`
                          : undefined
                      }
                    />
                    <InfoRow label="Timezone" value={report.metadata?.timezone} />
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}

          {/* Environment */}
          {hasEnvironment && (
            <Collapsible open={environmentOpen} onOpenChange={setEnvironmentOpen}>
              <Card>
                <CardHeader className="p-0">
                  <SectionTrigger title="Environment" standalone />
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="space-y-3 text-sm pt-4">
                    <InfoRow
                      label="Browser"
                      value={formatEnvironmentValue(
                        report.metadata?.browser?.name,
                        report.metadata?.browser?.version
                      )}
                    />
                    <InfoRow
                      label="OS"
                      value={formatEnvironmentValue(
                        report.metadata?.device?.os,
                        report.metadata?.device?.osVersion
                      )}
                    />
                    <InfoRow label="Device" value={report.metadata?.device?.type} />
                    <InfoRow
                      label="Viewport"
                      value={
                        report.metadata?.viewport?.width && report.metadata?.viewport?.height
                          ? `${report.metadata.viewport.width}x${report.metadata.viewport.height}`
                          : undefined
                      }
                    />
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}

          {report.source === 'manual' && !hasPageInfo && !hasEnvironment && (
            <Card>
              <CardHeader>
                <CardTitle>Manual Report</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  This report was created manually in {appName} and does not include widget capture
                  data.
                </p>
                {manualChannel && (
                  <InfoRow
                    label="Channel"
                    value={channelById.get(manualChannel)?.label ?? manualChannel}
                  />
                )}
              </CardContent>
            </Card>
          )}

          {/* Forwarded To */}
          {report.forwardedTo && report.forwardedTo.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Forwarded To</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {report.forwardedTo.map((ref, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between p-2 bg-muted rounded-lg"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="capitalize">
                        {ref.type}
                      </Badge>
                      <span className="text-sm">#{ref.id}</span>
                    </div>
                    {ref.url && (
                      <a
                        href={ref.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline inline-flex items-center gap-1 text-sm"
                      >
                        View
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* GitHub Sync Status */}
          {(report.githubSyncStatus || report.githubIssueUrl) && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Github className="h-4 w-4" />
                  GitHub Sync
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {report.githubSyncStatus === 'synced' && report.githubIssueUrl && (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 text-success" />
                      <span className="text-sm">Issue #{report.githubIssueNumber}</span>
                    </div>
                    <a
                      href={report.githubIssueUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline inline-flex items-center gap-1 text-sm"
                    >
                      View
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
                {report.githubSyncStatus === 'pending' && (
                  <div className="flex items-center gap-2 text-warning">
                    <Spinner size="sm" />
                    <span className="text-sm">Sync pending...</span>
                  </div>
                )}
                {report.githubSyncStatus === 'error' && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-destructive">
                      <AlertCircle className="h-4 w-4" />
                      <span className="text-sm">Sync failed</span>
                    </div>
                    {report.githubSyncError && (
                      <p className="text-xs text-muted-foreground bg-muted p-2 rounded">
                        {report.githubSyncError}
                      </p>
                    )}
                    {canEdit && isAdmin && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => retrySyncMutation.mutate()}
                        disabled={retrySyncMutation.isPending}
                        className="w-full"
                      >
                        {retrySyncMutation.isPending ? (
                          <Spinner size="sm" className="mr-2" />
                        ) : (
                          <RefreshCw className="h-4 w-4 mr-2" />
                        )}
                        Retry Sync
                      </Button>
                    )}
                  </div>
                )}
                {report.githubSyncedAt && report.githubSyncStatus === 'synced' && (
                  <p className="text-xs text-muted-foreground">
                    Last synced: {formatDateTime(report.githubSyncedAt)}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Delete Confirmation */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Report</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{report.title}"? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="outline-destructive"
              onClick={() => deleteMutation.mutate()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function InfoRow({ label, value, isLink }: { label: string; value?: string; isLink?: boolean }) {
  if (!value) return null;

  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground flex-shrink-0">{label}</span>
      {isLink ? (
        <a
          href={value}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline break-all inline-flex items-center gap-1 text-right"
        >
          {value}
          <ExternalLink className="h-3 w-3 flex-shrink-0" />
        </a>
      ) : (
        <span className="text-right">{value}</span>
      )}
    </div>
  );
}

function SourceBadge({ source }: { source?: ReportSource }) {
  const resolvedSource = source ?? 'widget';

  return (
    <Badge variant="secondary" className="text-2xs uppercase tracking-wide">
      {resolvedSource}
    </Badge>
  );
}

function formatEnvironmentValue(...parts: Array<string | undefined>) {
  const value = parts.filter(Boolean).join(' ').trim();
  return value || undefined;
}

function AssigneeDisplay({
  user,
  showEmail = false,
  size = 'md',
}: {
  user?: Pick<User, 'name' | 'email' | 'avatarUrl'> & { id?: string };
  showEmail?: boolean;
  size?: 'sm' | 'md';
}) {
  if (!user) {
    return <p className="text-sm text-muted-foreground">Unassigned</p>;
  }

  const gapClass = size === 'sm' ? 'gap-2' : 'gap-3';

  return (
    <div className={cn('flex items-center', gapClass)}>
      <UserAvatar
        id={user.id}
        name={user.name}
        email={user.email}
        avatarUrl={user.avatarUrl}
        size={size === 'sm' ? 'xs' : 'md'}
      />
      <div className="min-w-0">
        <p className="text-sm">{user.name}</p>
        {showEmail && user.email ? (
          <p className="text-sm text-muted-foreground truncate">{user.email}</p>
        ) : null}
      </div>
    </div>
  );
}
