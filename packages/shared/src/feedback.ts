import type { DashboardPeriod, ReportSource } from './types';

export type FeedbackTab = 'feedback' | 'ratings' | 'features';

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

export interface FeedbackPage {
  entries: FeedbackEntry[];
  total: number;
  pageSize: number;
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
  period: DashboardPeriod;
  current: FeedbackMetrics;
  previous: FeedbackMetrics | null;
  trend: { date: string; satisfaction: number | null }[];
  distribution: number[];
  categories: (FeedbackCategory & { count: number })[];
  categoryOptions: FeedbackCategory[];
  invitations: { projectId: string; projectName: string; id: string }[];
  needsReview: FeedbackEntry[];
  outstanding: number;
  recent: FeedbackEntry[];
}
