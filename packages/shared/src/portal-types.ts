import type {
  CategoryItem,
  FileType,
  Report,
  MessageAuthorKind,
  ReportStatus,
  StatusCategory,
  WorkflowColor,
  WorkflowStatusIcon,
} from './types';

/** A status as the report's own project workflow defines it */
export interface PortalStatusInfo {
  id: ReportStatus;
  label: string;
  category: StatusCategory;
  color: WorkflowColor;
  icon: WorkflowStatusIcon;
}

export type PortalEvent =
  | { type: 'report.updated' | 'message.created'; data: { reportId: string; projectId: string } }
  | { type: 'access.changed'; data: { revoked?: boolean } }
  | { type: 'workflow.updated'; data: Record<string, never> };

export interface PortalProject {
  categories?: CategoryItem[];
  priorities?: { id: string; label: string }[];
  id: string;
  name: string;
  allowNewReports: boolean;
  maxImageMb: number;
  maxVideoMb: number;
}

export const PORTAL_REPORT_SORTS = ['updated', 'newest', 'oldest'] as const;
export type PortalReportSort = (typeof PORTAL_REPORT_SORTS)[number];

export interface PortalLatestReply {
  authorKind: MessageAuthorKind;
  authorName: string;
  isOwn: boolean;
  isPreviousReporter: boolean;
  /** The first 160 characters of the message */
  body: string;
  fileCount: number;
  createdAt: string;
}

export interface PortalReportSummary {
  category?: Pick<CategoryItem, 'label'>;
  rating?: Report['rating'];
  id: string;
  title: string;
  status: ReportStatus;
  statusInfo: PortalStatusInfo;
  project: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  unread: boolean;
  replyCount: number;
  latestReply: PortalLatestReply | null;
}

export interface PortalReportPage {
  reports: PortalReportSummary[];
  nextCursor: string | null;
  total: number;
}

export type PortalReportList = PortalReportPage & {
  unreadCount: number;
  /** The statuses the portal shows as list tabs and board columns, in workflow order */
  statuses: PortalStatusInfo[];
  /** Reports per status for the current project and search filters, ignoring the status filter */
  statusCounts: Record<ReportStatus, number>;
};

export interface PortalReportBoard {
  /** The board's columns, in workflow order */
  statuses: PortalStatusInfo[];
  columns: Record<ReportStatus, PortalReportPage>;
  unreadCount: number;
}

export interface PortalFile {
  id: string;
  type: FileType;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  url: string;
}

export interface PortalMessage {
  id: string;
  authorKind: MessageAuthorKind;
  authorName: string;
  isOwn: boolean;
  isPreviousReporter: boolean;
  body: string;
  files: PortalFile[];
  createdAt: string;
}

/** The technical context the widget captured with a report, limited to what a reporter may see */
export interface PortalReportEnvironment {
  /** The page address without its query string and fragment */
  pageUrl: string | null;
  browser: string | null;
  os: string | null;
  viewport: { width: number; height: number } | null;
  timezone: string | null;
}

export interface PortalStatusEvent {
  id: string;
  from: PortalStatusInfo;
  to: PortalStatusInfo;
  /** Null when the staff member no longer exists */
  actorName: string | null;
  createdAt: string;
}

export interface PortalPageMarkNotes {
  fileId: string;
  marks: Array<{ number: number; note: string }>;
}

export interface PortalFeedback {
  id: string;
  projectName: string;
  createdAt: string;
  message: string | null;
  rating: number | null;
  promoted: boolean;
  unread: boolean;
}

export interface PortalFeedbackPage {
  items: PortalFeedback[];
  nextCursor: string | null;
}

export interface PortalReportDetail {
  category?: Pick<CategoryItem, 'label'>;
  rating?: Report['rating'];
  feedback?: boolean;
  id: string;
  title: string;
  description: string | null;
  status: ReportStatus;
  statusInfo: PortalStatusInfo;
  project: { id: string; name: string };
  assigneeName: string | null;
  createdAt: string;
  updatedAt: string;
  files: PortalFile[];
  pageMarkNotes: PortalPageMarkNotes[];
  messages: PortalMessage[];
  statusEvents: PortalStatusEvent[];
  /** Null for reports created in the portal, which capture no technical context */
  environment: PortalReportEnvironment | null;
  canReply: boolean;
  canSubmitNewReport: boolean;
}

export interface PortalMe {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  emailUpdates: boolean;
}

export interface PortalOperator {
  id: string;
  email: string;
  name: string;
}

export type PortalTeamLoginResult =
  | { status: 'signedIn'; operator: PortalOperator }
  | {
      status: 'twoFactorRequired';
      challengeToken: string;
      methods: { totp: boolean; recoveryCode: true };
    }
  | { status: 'verificationSent'; maskedEmail: string };
