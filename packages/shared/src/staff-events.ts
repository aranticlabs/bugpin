export const STAFF_EVENT_TYPES = [
  'report.updated',
  'message.created',
  'reporter_activity.changed',
  'workflow.updated',
  'priorities.updated',
  'channels.updated',
  'categories.updated',
] as const;

export type StaffEventType = (typeof STAFF_EVENT_TYPES)[number];

export interface StaffEventData {
  reportId?: string;
  projectId?: string;
  /** Only diagram positions changed, so report data is unaffected */
  layoutOnly?: boolean;
}
