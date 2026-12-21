import type { DashboardPeriod, ReportSource } from './types';

export type FeedbackStatus = 'all' | 'new' | 'reviewed';
export type FeedbackRatingFilter = '1' | '2' | '3' | '4' | '5' | 'none';

export interface FeedbackListFilters {
  status: FeedbackStatus;
  rating?: FeedbackRatingFilter;
  /** Current category; `uncategorized` matches submissions without one */
  categoryId?: string;
  source?: ReportSource;
  search?: string;
}

/** Counts per filter value, each computed with every other active filter applied */
export interface FeedbackFacets {
  status: Record<FeedbackStatus, number>;
  ratings: Record<FeedbackRatingFilter, number>;
  categories: { id: string; projectId: string; count: number }[];
  sources: { source: ReportSource; count: number }[];
}

export interface FeedbackFilters {
  projectId?: string;
  source?: ReportSource;
  categoryId?: string;
  invitation?: 'invited' | 'voluntary';
  invitationId?: string;
  invitationProjectId?: string;
}

export interface FeedbackEntry {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  source: ReportSource;
  message: string | null;
  rating: number | null;
  review: 'new' | 'reviewed' | 'promoted' | null;
  categoryId: string | null;
  originalCategoryId: string | null;
  originalCategoryLabel: string | null;
  invitationId: string | null;
  invitationQuestion: string | null;
}

export interface FeedbackCollection {
  hasProjects: boolean;
  feedbackProjectId?: string;
  ratingsProjectId?: string;
  routedToReports: boolean;
}

export interface FeedbackPage {
  collection?: FeedbackCollection;
  entries: FeedbackEntry[];
  total: number;
  pageSize: number;
  facets: FeedbackFacets;
}

export interface FeedbackMetrics {
  ratings: number;
  average: number | null;
  satisfaction: number | null;
  written: number;
  requests: number;
}

export interface FeedbackCategory {
  id: string;
  projectId?: string;
  projectName?: string;
  label: string;
}

export interface FeedbackOverview {
  collection?: FeedbackCollection;
  period: DashboardPeriod;
  current: FeedbackMetrics;
  previous: FeedbackMetrics | null;
  /** Number of ratings and their star total per period bucket */
  trend: FeedbackTrendPoint[];
  distribution: number[];
  categories: (FeedbackCategory & { count: number })[];
  categoryOptions: FeedbackCategory[];
  invitations: { projectId: string; projectName: string; id: string }[];
  sources: { source: ReportSource; count: number }[];
  outstanding: number;
  /** Newest one- and two-star ratings in the period */
  followUp: FeedbackEntry[];
  /** Newest five-star ratings with a written message in the period */
  praise: FeedbackEntry[];
  /** Ratings in the period, split by the inbox they arrived in */
  ratingOrigins: Record<'feedback' | 'reports', FeedbackRatingOrigin>;
  featureRequests: FeedbackRequests;
}

export interface FeedbackRatingOrigin {
  ratings: number;
  average: number | null;
}

export interface FeedbackRequests {
  /** Feature requests in the period, split by the inbox they arrived in */
  feedback: number;
  reports: number;
  /** Feature request category used to open the Reports and Feedback lists filtered */
  categoryId: string | null;
  latest: FeedbackEntry[];
}

export interface FeedbackTrendPoint {
  date: string;
  ratings: number;
  stars: number;
}
